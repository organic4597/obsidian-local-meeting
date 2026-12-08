import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {PostProcessQueue,PostprocessJob,resolvePostprocessPolicy} from '../src/orchestrator/postprocess-queue';

function job(id:string,overrides:Partial<PostprocessJob>={}):PostprocessJob{
  return {
    sessionId:id,
    directory:`/tmp/sessions/${id}`,
    notePath:`Meetings/${id}.md`,
    speakerCount:0,
    speakerCountMode:'maximum',
    runRescan:true,
    runSummary:true,
    ...overrides
  };
}

function deferred(){
  let resolve!:()=>void;
  let reject!:(error:unknown)=>void;
  const promise=new Promise<void>((res,rej)=>{resolve=res;reject=rej;});
  return {promise,resolve,reject};
}

describe('resolvePostprocessPolicy',()=>{
  it('auto selects concurrent on 24GB+ Macs and defer on 16GB Macs',()=>{
    assert.equal(resolvePostprocessPolicy('auto',24*1024**3),'concurrent');
    assert.equal(resolvePostprocessPolicy('auto',32*1024**3),'concurrent');
    assert.equal(resolvePostprocessPolicy('auto',16*1024**3),'defer');
    assert.equal(resolvePostprocessPolicy('concurrent',16*1024**3),'concurrent');
    assert.equal(resolvePostprocessPolicy('defer',32*1024**3),'defer');
  });
});

describe('PostProcessQueue',()=>{
  it('runs Meeting A diarization concurrently while Meeting B captures on 24GB+ Macs and defers rescan until idle',async()=>{
    const events:string[]=[];
    const gateA=deferred();
    const queue=new PostProcessQueue({
      policy:()=>'concurrent',
      runRefine:async(j)=>{
        events.push(`refine:start:${j.sessionId}`);
        if(j.sessionId==='A')await gateA.promise;
        events.push(`refine:end:${j.sessionId}`);
      },
      runRescan:async(j)=>{
        events.push(`rescan:${j.sessionId}`);
      }
    });

    queue.enqueue(job('A'));
    await Promise.resolve();
    assert.deepEqual(events,['refine:start:A']);

    // Meeting B starts recording immediately while Meeting A is still diarizing.
    queue.setCaptureActive(true);
    assert.equal(queue.snapshot().active?.job.sessionId,'A');
    assert.equal(queue.snapshot().active?.kind,'refine');

    // Meeting A finishes diarization while Meeting B is still recording -> rescan must wait!
    gateA.resolve();
    await queue.waitForIdle();
    assert.deepEqual(events,['refine:start:A','refine:end:A']);
    assert.equal(queue.snapshot().pendingRescans.length,1);
    assert.equal(queue.snapshot().pendingRescans[0]!.sessionId,'A');

    // Meeting B stops recording and enters the queue -> B refines, then idle rescans run FIFO.
    queue.enqueue(job('B'));
    queue.setCaptureActive(false);
    await queue.waitForIdle();
    assert.deepEqual(events,[
      'refine:start:A',
      'refine:end:A',
      'refine:start:B',
      'refine:end:B',
      'rescan:A',
      'rescan:B'
    ]);
  });

  it('preempts and re-queues Meeting A at the front in defer mode (16GB protection) when Meeting B starts',async()=>{
    const events:string[]=[];
    let attemptsA=0;
    const gateA=deferred();
    const errors:string[]=[];
    const queue=new PostProcessQueue({
      policy:()=>'defer',
      runRefine:async(j,signal)=>{
        events.push(`refine:start:${j.sessionId}`);
        if(j.sessionId==='A'&&++attemptsA===1){
          await new Promise<void>((resolve)=>{
            signal.addEventListener('abort',()=>{events.push('refine:aborted:A');resolve();},{once:true});
            void gateA.promise.then(resolve);
          });
          return;
        }
        events.push(`refine:end:${j.sessionId}`);
      },
      runRescan:async(j)=>{events.push(`rescan:${j.sessionId}`);},
      onError:(j,kind,e)=>{errors.push(`${j.sessionId}:${kind}:${String(e)}`);}
    });

    queue.enqueue(job('A',{runRescan:false}));
    await Promise.resolve();
    assert.deepEqual(events,['refine:start:A']);

    // Meeting B starts -> Meeting A is aborted cleanly and re-queued at front without error.
    queue.setCaptureActive(true);
    await queue.waitForIdle();
    assert.deepEqual(errors,[]);
    assert.deepEqual(queue.snapshot().pending.map(j=>j.sessionId),['A']);

    // Meeting B finishes -> A resumes BEFORE B (FIFO preserved).
    queue.enqueue(job('B',{runRescan:false}));
    queue.setCaptureActive(false);
    await queue.waitForIdle();
    assert.deepEqual(events,[
      'refine:start:A',
      'refine:aborted:A',
      'refine:start:A',
      'refine:end:A',
      'refine:start:B',
      'refine:end:B'
    ]);
  });

  it('always preempts running rescan when a new recording starts even in concurrent mode',async()=>{
    const events:string[]=[];
    let rescanAttempts=0;
    const queue=new PostProcessQueue({
      policy:()=>'concurrent',
      runRefine:async(j)=>{events.push(`refine:${j.sessionId}`);},
      runRescan:async(j,signal)=>{
        events.push(`rescan:start:${j.sessionId}`);
        if(++rescanAttempts===1){
          await new Promise<void>(resolve=>{
            signal.addEventListener('abort',()=>{events.push('rescan:aborted:A');resolve();},{once:true});
          });
          return;
        }
        events.push(`rescan:end:${j.sessionId}`);
      }
    });

    queue.enqueue(job('A'));
    // Wait until refine finishes and rescan starts.
    await new Promise(resolve=>setTimeout(resolve,10));
    assert.deepEqual(events,['refine:A','rescan:start:A']);

    // New capture starts -> rescan must abort immediately to avoid 2x 2.5GB ASR load.
    queue.setCaptureActive(true);
    await queue.waitForIdle();
    assert.deepEqual(queue.snapshot().pendingRescans.map(j=>j.sessionId),['A']);

    // Capture finishes -> rescan resumes.
    queue.setCaptureActive(false);
    await queue.waitForIdle();
    assert.deepEqual(events,['refine:A','rescan:start:A','rescan:aborted:A','rescan:start:A','rescan:end:A']);
  });

  it('isolates errors so a failing session never blocks subsequent queued sessions',async()=>{
    const completed:string[]=[];
    const errors:string[]=[];
    const queue=new PostProcessQueue({
      policy:()=>'concurrent',
      runRefine:async(j)=>{
        if(j.sessionId==='A')throw new Error('diarization failed');
        completed.push(j.sessionId);
      },
      runRescan:async()=>{},
      onError:(j,kind,err)=>{errors.push(`${j.sessionId}:${kind}:${err instanceof Error?err.message:String(err)}`);}
    });

    queue.enqueue(job('A',{runRescan:false}));
    queue.enqueue(job('B',{runRescan:false}));
    await queue.waitForIdle();
    assert.deepEqual(errors,['A:refine:diarization failed']);
    assert.deepEqual(completed,['B']);
  });

  it('updates queued and active note paths when a Vault note is renamed',async()=>{
    const seenPaths:string[]=[];
    const gateA=deferred();
    const queue=new PostProcessQueue({
      policy:()=>'concurrent',
      runRefine:async(j)=>{
        if(j.sessionId==='A')await gateA.promise;
        seenPaths.push(`${j.sessionId}:${j.notePath}`);
      },
      runRescan:async()=>{}
    });

    queue.enqueue(job('A',{notePath:'Meetings/2026-12-08/A.md',runRescan:false}));
    queue.enqueue(job('B',{notePath:'Meetings/2026-12-08/B.md',runRescan:false}));
    await Promise.resolve();
    queue.renameNote('Meetings/2026-12-08','Archive/2026-12-08');
    gateA.resolve();
    await queue.waitForIdle();
    assert.deepEqual(seenPaths,['A:Archive/2026-12-08/A.md','B:Archive/2026-12-08/B.md']);
  });
});
