import {describe,it} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {WorkerBridge} from '../src/bridge';
import {PostProcessQueue} from '../src/orchestrator/postprocess-queue';
import {SpeakerRefinement,WorkerEvent} from '../src/model';

const PASS_A='a'.repeat(64);
const PASS_B='b'.repeat(64);
const KEY_A='1'.repeat(64);
const KEY_B='2'.repeat(64);

const MOCK_WORKER=`
import argparse, json, sys, time
from pathlib import Path

p = argparse.ArgumentParser()
p.add_argument('--model')
p.add_argument('--session', required=True)
p.add_argument('--resume', action='store_true')
p.add_argument('--capture-only', action='store_true')
p.add_argument('--refine-only', action='store_true')
p.add_argument('--retry-stage')
p.add_argument('--community-python')
p.add_argument('--community-model')
p.add_argument('--aligner-model')
p.add_argument('--speaker-count', type=int)
p.add_argument('--speaker-count-mode')
args, _ = p.parse_known_args()

sid = Path(args.session).name
def emit(ev):
    print(json.dumps(ev, ensure_ascii=False), flush=True)

emit({'type':'hello','session':sid,'protocol':2,'features':['revisions','postprocess']})

if args.retry_stage == 'rescan':
    emit({'type':'postprocess_stage','session':sid,'stage':'rescan','inputKey':'${KEY_A}','status':'succeeded'})
    emit({'type':'stopped','session':sid})
    sys.exit(0)

if args.refine_only:
    # Simulate slow Community-1 diarization so Meeting B captures concurrently.
    time.sleep(0.18 if sid == 'session-a' else 0.05)
    pass_id = '${PASS_A}' if sid == 'session-a' else '${PASS_B}'
    emit({
        'type':'speaker_refinement',
        'session':sid,
        'passId':pass_id,
        'preset':'community-1-mps',
        'detectedSpeakers':1,
        'processingSeconds':0.1,
        'turns':[{'start':0,'end':1000,'speaker':'community_0'}]
    })
    emit({'type':'stopped','session':sid})
    sys.exit(0)

assert args.capture_only, 'expected --capture-only for live capture'
emit({'type':'ready','session':sid})
emit({'type':'segment','session':sid,'segment':{'id':'u_0001','start':0,'end':1000,'text':f'발언 from {sid}','speaker':'pending','revision':1,'textState':'stable'}})
for line in sys.stdin:
    if json.loads(line).get('type') == 'stop':
        break
emit({'type':'postprocess_stage','session':sid,'stage':'asr','inputKey':'${KEY_A}' if sid=='session-a' else '${KEY_B}','status':'succeeded'})
emit({'type':'stopped','session':sid})
`;

function runCapture(script:string,sessionDir:string):Promise<WorkerEvent[]>{
  return new Promise((resolve,reject)=>{
    const events:WorkerEvent[]=[];
    let stopSent=false;
    const bridge=new WorkerBridge(ev=>{
      events.push(ev);
      if(ev.type==='segment'&&!stopSent){
        stopSent=true;
        bridge.stop();
      }
      if(ev.type==='error')reject(new Error(ev.message));
    },code=>{
      if(code!==0)reject(new Error(`capture exited ${String(code)}`));
      else resolve(events);
    });
    bridge.start('python3',script,'/tmp/model',sessionDir,false,'',undefined,false,false,{python:'python3',model:'/tmp/community',aligner:''},undefined,undefined,true);
  });
}

describe('Continuous recording with detached PostProcessQueue (mock worker)',()=>{
  it('allows Meeting B capture while Meeting A refines concurrently and keeps results isolated',async()=>{
    const root=await mkdtemp(join(tmpdir(),'lm-cont-'));
    try{
      const script=join(root,'mock_worker.py');
      await writeFile(script,MOCK_WORKER,'utf8');
      const dirA=join(root,'session-a');
      const dirB=join(root,'session-b');

      const timeline:string[]=[];
      const refinements=new Map<string,SpeakerRefinement>();

      const queue=new PostProcessQueue({
        policy:()=>'concurrent',
        runRefine:async(job,signal)=>{
          timeline.push(`refine:start:${job.sessionId}`);
          await new Promise<void>((resolve,reject)=>{
            const bg=new WorkerBridge(ev=>{
              if(ev.type==='speaker_refinement')refinements.set(job.sessionId,ev);
              if(ev.type==='error')reject(new Error(ev.message));
            },code=>{
              signal.removeEventListener('abort',onAbort);
              if(signal.aborted){resolve();return;}
              if(code!==0)reject(new Error(`refine exited ${String(code)}`));
              else resolve();
            });
            const onAbort=()=>bg.abort();
            signal.addEventListener('abort',onAbort,{once:true});
            bg.start('python3',script,'/tmp/model',job.directory,true,'',undefined,false,true,{python:'python3',model:'/tmp/community',aligner:''},undefined,undefined,false);
          });
          timeline.push(`refine:end:${job.sessionId}`);
        },
        runRescan:async(job,signal)=>{
          timeline.push(`rescan:start:${job.sessionId}`);
          await new Promise<void>((resolve,reject)=>{
            const bg=new WorkerBridge(ev=>{
              if(ev.type==='error')reject(new Error(ev.message));
            },code=>{
              signal.removeEventListener('abort',onAbort);
              if(signal.aborted){resolve();return;}
              if(code!==0)reject(new Error(`rescan exited ${String(code)}`));
              else resolve();
            });
            const onAbort=()=>bg.abort();
            signal.addEventListener('abort',onAbort,{once:true});
            bg.start('python3',script,'/tmp/model',job.directory,true,'',undefined,false,false,{python:'python3',model:'/tmp/community',aligner:''},undefined,'rescan',false);
          });
          timeline.push(`rescan:end:${job.sessionId}`);
        }
      });

      // 1. Capture Meeting A (--capture-only) and hand off to PostProcessQueue.
      queue.setCaptureActive(true);
      const eventsA=await runCapture(script,dirA);
      queue.setCaptureActive(false);
      assert.ok(eventsA.some(e=>e.type==='postprocess_stage'&&e.stage==='asr'&&e.status==='succeeded'));
      assert.ok(!eventsA.some(e=>e.type==='speaker_refinement'));

      queue.enqueue({sessionId:'session-a',directory:dirA,notePath:'Meetings/A.md',runRescan:true,runSummary:false});
      await new Promise(r=>setTimeout(r,20));
      assert.equal(queue.snapshot().active?.job.sessionId,'session-a');

      // 2. Immediately start Meeting B capture while Meeting A refine is STILL running!
      queue.setCaptureActive(true);
      timeline.push('capture:start:session-b');
      const eventsB=await runCapture(script,dirB);
      timeline.push('capture:end:session-b');
      queue.setCaptureActive(false);
      assert.ok(eventsB.some(e=>e.type==='segment'&&e.segment.text.includes('session-b')));

      // 3. Enqueue Meeting B and wait for all background jobs to finish.
      queue.enqueue({sessionId:'session-b',directory:dirB,notePath:'Meetings/B.md',runRescan:true,runSummary:false});
      await queue.waitForIdle();

      // Verify Meeting B capture started BEFORE Meeting A refine ended (true concurrent capture + refine).
      assert.ok(timeline.indexOf('capture:start:session-b')>timeline.indexOf('refine:start:session-a'));
      assert.ok(timeline.indexOf('capture:start:session-b')<timeline.indexOf('refine:end:session-a'));

      // Verify rescans ran ONLY after capture B ended.
      assert.ok(timeline.indexOf('rescan:start:session-a')>timeline.indexOf('capture:end:session-b'));

      // Verify zero session cross-contamination.
      assert.equal(refinements.get('session-a')?.session,'session-a');
      assert.equal(refinements.get('session-a')?.passId,PASS_A);
      assert.equal(refinements.get('session-b')?.session,'session-b');
      assert.equal(refinements.get('session-b')?.passId,PASS_B);
    }finally{
      await rm(root,{recursive:true,force:true});
    }
  });
});
