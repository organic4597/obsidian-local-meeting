import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {Meeting,Retranscription,patchSegment,rebaseAnchors} from '../src/model';
import {applyMissedSegment,isReplaceableEmptySegment} from '../src/missed-candidates';
import {transcriptChanges} from '../src/editor-changes';
import {SummaryResult,summaryInput,summaryMarkdown} from '../src/ai-summary';
import {playbackRanges} from '../src/summary-playback';
import {PostprocessLedger,stageKey} from '../src/postprocess';
import {SummaryVault,publishSummary} from '../src/summary-publish';
import {SummaryReviewStore} from '../src/summary-review';
import {redactLogText} from '../src/error-log';

function baseMeeting():Meeting{
  return {
    id:'m-b5',
    note:'meetings/m-b5.md',
    directory:'/tmp/m-b5',
    started:'2026-12-18T02:00:00Z',
    speakers:{spk_1:'민수',spk_2:'지영'},
    speakerClusters:{community_1:'spk_1',community_2:'spk_2'},
    segments:[
      {id:'u_000000000000',start:0,end:10000,text:'오늘 일정을 공유하겠습니다.',speaker:'spk_1',textState:'stable'},
      {id:'u_000000030000',start:30000,end:42000,text:'다음 주 화요일에 배포합니다.',speaker:'spk_2',textState:'stable'},
    ],
    rendered:{},
  };
}

test('B5: approving missed candidate, renaming speaker, and editing notes invalidate summary sourceHash while preserving playback ranges',()=>{
  const m=baseMeeting();
  let note=patchSegment('',m,m.segments[0]!);
  note=patchSegment(note,m,m.segments[1]!);
  const inputBefore=summaryInput(m,note);

  const summary:SummaryResult={
    sourceHash:inputBefore.sourceHash,
    model:'gpt-test',
    created:'2026-12-18T02:10:00Z',
    value:{
      summary:'배포 일정을 확정했습니다.',
      decisions:[{description:'화요일 배포',evidence:['u_000000030000']}],
      tasks:[],
      events:[],
      openQuestions:[],
      terms:[],
    },
  };
  const freshMd=summaryMarkdown(summary,inputBefore,m.note,false);
  assert.match(freshMd,/local-meeting:\/\/audio\?ranges=00%3A30%E2%80%9300%3A42/);
  const ranges=playbackRanges(decodeURIComponent(freshMd));
  assert.ok(ranges.some(r=>r.start===30000&&r.end===42000),'playback link preserves 00:30-00:42 range');

  // 1) Approve missed candidate in the middle.
  const cand:Retranscription={
    id:'gap_000000015000_000000022000',
    kind:'gap',
    start:15000,
    end:22000,
    text:'네, 동의합니다.',
    sourceText:'',
    reason:'gap',
    state:'candidate',
    speaker:'community_2',
  };
  m.missedCandidates=[cand];
  const inserted=applyMissedSegment(m,cand);
  note=transcriptChanges(note,m,[inserted.id]).text;
  assert.deepEqual(m.segments.map(s=>s.id),['u_000000000000',cand.id,'u_000000030000']);
  assert.ok(note.indexOf('오늘 일정을')<note.indexOf('네, 동의합니다.'));
  assert.ok(note.indexOf('네, 동의합니다.')<note.indexOf('다음 주 화요일'));

  const inputAfterApprove=summaryInput(m,note);
  assert.notEqual(inputAfterApprove.sourceHash,summary.sourceHash,'approving missed candidate marks AI summary stale');
  const staleMd=summaryMarkdown(summary,inputBefore,m.note,true);
  assert.notEqual(staleMd,freshMd);
  // Existing playback ranges remain parseable even in stale markdown.
  assert.ok(playbackRanges(decodeURIComponent(staleMd)).some(r=>r.start===30000&&r.end===42000));

  // Duplicate approval must be rejected.
  assert.throws(()=>applyMissedSegment(m,cand),/이미 회의록에 반영/);

  // 2) Rename speaker and patch note -> sourceHash changes again.
  m.speakers.spk_2='서연';
  note=patchSegment(note,m,inserted,false,'speaker');
  const inputAfterSpeaker=summaryInput(m,note);
  assert.notEqual(inputAfterSpeaker.sourceHash,inputAfterApprove.sourceHash);

  // 3) User edits manual note outside anchors -> rebase preserves anchors & sourceHash changes.
  const beforeEdit=note;
  note='내 메모: 발표 자료 첨부\n\n'+note;
  rebaseAnchors(m,beforeEdit,note);
  const inputAfterNote=summaryInput(m,note);
  assert.notEqual(inputAfterNote.sourceHash,inputAfterSpeaker.sourceHash);
  for(const seg of m.segments){
    const anchor=m.anchors?.[seg.id];
    assert.ok(anchor&&!anchor.deleted);
    assert.equal(note.slice(anchor.from,anchor.to),m.rendered[seg.id]);
  }
});

test('B5: locked or edited empty segments are protected while untouched auto-empty records are replaceable',()=>{
  const m=baseMeeting();
  m.segments.splice(1,0,{id:'u_000000015000',start:15000,end:20000,text:'',speaker:'unknown',textState:'stable'});
  assert.equal(isReplaceableEmptySegment(m,m.segments[1]!),true);

  const locked={...m.segments[1]!,id:'u_000000021000',start:21000,end:25000,textLocked:true};
  m.segments.splice(2,0,locked);
  assert.equal(isReplaceableEmptySegment(m,locked),false);
});

test('B5: publishSummary and SummaryReviewStore prevent duplicates across network-recovery retries',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'lm-b5-'));
  try{
    const files=new Map<string,string>();
    let createCalls=0;
    const vault:SummaryVault={
      exists:p=>files.has(p),
      read:async p=>files.get(p)??'',
      create:async(p,text)=>{createCalls+=1;files.set(p,text);},
    };
    const ledger=new PostprocessLedger(dir);
    const body='# 정리\n내용';
    const key='hash-1:gpt-test';

    // Simulate ambiguous crash where file was created and intent saved, but receipt 'created' stayed false.
    await ledger.update(d=>{d.publish={key,note:'summary.md',bodyHash:stageKey(body),created:false};});
    files.set('summary.md',body);

    const out=await publishSummary(vault,ledger,key,'summary.md',body);
    assert.equal(out,'summary.md');
    assert.equal(createCalls,0,'must not recreate an already-written identical summary');

    // Different foreign content at the target path must fail instead of overwriting.
    const ledger2=new PostprocessLedger(join(dir,'l2'));
    files.set('other.md','사용자가 직접 쓴 내용');
    await assert.rejects(()=>publishSummary(vault,ledger2,'hash-2','other.md',body),/다른 내용/);
    assert.equal(files.get('other.md'),'사용자가 직접 쓴 내용');

    // SummaryReviewStore retry deduplication + similarSaved flag.
    const store=new SummaryReviewStore(dir);
    const res:SummaryResult={
      sourceHash:'h1',
      model:'gpt-test',
      created:'2026-12-18T02:10:00Z',
      value:{
        summary:'요약',
        decisions:[],
        tasks:[{title:'문서 작성',assignee:null,due:null,evidence:['u1']}],
        events:[{title:'배포 리뷰',start:null,end:null,whenText:'내일',evidence:['u1']}],
        openQuestions:[],
        terms:[{canonicalCandidate:'Cohere',observedForms:['코히어'],category:'product',evidence:['u1']}],
      },
    };
    const first=await store.ensure(res);
    const second=await store.ensure(res);
    assert.equal(first.length,3);
    assert.equal(second.length,3);
    assert.deepEqual(first.map(i=>i.id),second.map(i=>i.id));

    // Mark event as saved to calendar; a regenerated summary with a new hash flags similarSaved.
    const ev=first.find(i=>i.kind==='event')!;
    await store.update(ev.id,item=>{item.status='accepted';item.calendar={state:'saved',uid:'uid-1'};});
    const regen=await store.list({...res,sourceHash:'h2'});
    const regenEv=regen.find(i=>i.kind==='event')!;
    assert.equal(regenEv.similarSaved,true);
  }finally{
    await rm(dir,{recursive:true,force:true});
  }
});

test('B5: redactLogText masks Hugging Face, Bearer, and OpenAI tokens',()=>{
  const raw='err Bearer abcdefgh12345 sk-secretkey123456 hf_abcdef1234567890 authorization="tok"';
  const cleaned=redactLogText(raw);
  assert.ok(!cleaned.includes('abcdefgh12345'));
  assert.ok(!cleaned.includes('sk-secretkey123456'));
  assert.ok(!cleaned.includes('hf_abcdef1234567890'));
  assert.ok(cleaned.includes('hf_[REDACTED]'));
});
