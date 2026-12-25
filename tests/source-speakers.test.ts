import {test} from 'node:test';
import assert from 'node:assert/strict';
import {speakerName,segmentText,Meeting,SpeakerRefinement,parseEvent} from '../src/model';
import {refineSpeakers} from '../src/speaker-refinement';
import {splitAlignedSpeakers} from '../src/aligned-speakers';

function meeting():Meeting{
  return {id:'m',note:'n',directory:'d',started:'',speakers:{},segments:[{id:'s1',start:0,end:1000,text:'로컬',speaker:'unknown'},{id:'s2',start:1000,end:2000,text:'온라인',speaker:'unknown'}],rendered:{},paragraphPauseMs:2500,pipelineVersion:3,transcriptMode:'text-only',presentation:'ghost'} as unknown as Meeting;
}

test('source speaker names are distinct',()=>{
  assert.equal(speakerName({speaker:'local_1'} as any,{}),'로컬 1');
  assert.equal(speakerName({speaker:'remote_1'} as any,{}),'온라인 1');
  assert.equal(speakerName({speaker:'auto_local_42'} as any,{}),'로컬 42');
  assert.equal(speakerName({speaker:'auto_remote_42'} as any,{}),'온라인 42');
});

test('same cluster number from different sources never shares a speaker',()=>{
  const m=meeting();
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[{start:0,end:1000,speaker:'local_SPEAKER_00',source:'microphone'},{start:1000,end:2000,speaker:'remote_SPEAKER_00',source:'system'}],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0,speakerCount:1,speakerCountMode:'exact'} as SpeakerRefinement;
  refineSpeakers(m,pass,1);
  assert.equal(m.segments[0]!.speaker,'auto_local_SPEAKER_00');
  assert.equal(m.segments[1]!.speaker,'auto_remote_SPEAKER_00');
  assert.notEqual(m.segments[0]!.speaker,m.segments[1]!.speaker);
  assert.equal(m.speakers[m.segments[0]!.speaker],'로컬 1');
  assert.equal(m.speakers[m.segments[1]!.speaker],'온라인 1');
  assert.equal(m.speakerRefinement?.detected,1);
  assert.equal(m.speakerRefinement?.remoteDetected,1);
});

test('unprefixed cluster labels with source fields are isolated by source',()=>{
  const m=meeting();
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[{start:0,end:1000,speaker:'SPEAKER_00',source:'microphone'},{start:1000,end:2000,speaker:'SPEAKER_00',source:'system'}],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0} as SpeakerRefinement;
  refineSpeakers(m,pass,1);
  assert.equal(m.segments[0]!.speaker,'auto_local_SPEAKER_00');
  assert.equal(m.segments[1]!.speaker,'auto_remote_SPEAKER_00');
  assert.notEqual(m.segments[0]!.speaker,m.segments[1]!.speaker);
});

test('overlapping local and remote turns follow the existing overlap rule',()=>{
  const m=meeting();
  m.segments=[{id:'both',start:0,end:2000,text:'겹침',speaker:'unknown'}];
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[{start:0,end:2000,speaker:'local_SPEAKER_00',source:'microphone'},{start:0,end:2000,speaker:'remote_SPEAKER_00',source:'system'}],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0} as SpeakerRefinement;
  refineSpeakers(m,pass,1);
  assert.equal(m.segments[0]!.speaker,'overlap');
  assert.match(m.segments[0]!.reviewReasons!.join(' '),/동시 발언/);
});

test('auto-prefixed source clusters keep source default names',()=>{
  const m=meeting();
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[{start:0,end:1000,speaker:'auto_local_SPEAKER_00'},{start:1000,end:2000,speaker:'auto_remote_SPEAKER_00'}],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0,speakerCount:1,speakerCountMode:'exact'} as SpeakerRefinement;
  refineSpeakers(m,pass,1);
  assert.equal(m.speakers[m.segments[0]!.speaker],'로컬 1');
  assert.equal(m.speakers[m.segments[1]!.speaker],'온라인 1');
});

test('pass speakerCount takes priority and source fallback uses expected zero',()=>{
  const sourcePass={type:'speaker_refinement',session:'m',passId:'a'.repeat(64),preset:'community-1-mps',turns:[{start:0,end:1000,speaker:'local_SPEAKER_00',source:'microphone'},{start:1000,end:2000,speaker:'remote_SPEAKER_00',source:'system'}],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0,speakerCount:1,speakerCountMode:'exact'} as SpeakerRefinement;
  const first=meeting();
  refineSpeakers(first,sourcePass,3);
  assert.equal(first.speakerRefinement?.expected,1);
  assert.equal(first.speakerRefinement?.warning,'');
  const warned=meeting();
  refineSpeakers(warned,{...sourcePass,passId:'b'.repeat(64),speakerCount:2},5);
  assert.equal(warned.speakerRefinement?.expected,2);
  assert.match(warned.speakerRefinement?.warning??'',/예상 2명 중 1개/);
  const fallback=meeting();
  const fallbackPass={type:'speaker_refinement',session:'m',passId:'c'.repeat(64),preset:'community-1-mps',turns:[{start:0,end:1000,speaker:'community_00'},{start:1000,end:2000,speaker:'community_01'}],detectedSpeakers:2,processingSeconds:0,speakerCount:0,speakerCountMode:'maximum',sourceFallback:'mixed-auto'} as SpeakerRefinement;
  refineSpeakers(fallback,fallbackPass,4);
  assert.equal(fallback.speakerRefinement?.expected,0);
  assert.equal(fallback.speakerRefinement?.warning,'');
});

test('source refinement parser allows up to 64 combined speakers but caps each source at 32',()=>{
  const event=(localCount:number,remoteCount:number)=>({
    type:'speaker_refinement',session:'m',passId:'a'.repeat(64),preset:'community-1-mps',
    turns:[
      ...Array.from({length:localCount},(_,i)=>({start:i*10,end:i*10+5,speaker:`local_SPEAKER_${String(i).padStart(2,'0')}`,source:'microphone'})),
      ...Array.from({length:remoteCount},(_,i)=>({start:i*10+5,end:i*10+10,speaker:`remote_SPEAKER_${String(i).padStart(2,'0')}`,source:'system'})),
    ],
    detectedSpeakers:localCount+remoteCount,detectedLocalSpeakers:localCount,detectedRemoteSpeakers:remoteCount,processingSeconds:0,
    speakerCount:localCount,speakerCountMode:'maximum',remoteSpeakerCount:remoteCount,remoteSpeakerCountMode:'maximum',
  });
  assert.equal(parseEvent(JSON.stringify(event(32,1))).type,'speaker_refinement');
  assert.equal(parseEvent(JSON.stringify(event(32,32))).type,'speaker_refinement');
  assert.throws(()=>parseEvent(JSON.stringify(event(32,33))));
  assert.throws(()=>parseEvent(JSON.stringify(event(33,0))));
});

test('mixed and source fallback events keep the 32 detected speaker limit',()=>{
  const turns=Array.from({length:33},(_,i)=>({start:i*10,end:i*10+5,speaker:`community_${i}`}));
  const mixed={type:'speaker_refinement',session:'m',passId:'a'.repeat(64),preset:'community-1-mps',turns,detectedSpeakers:33,processingSeconds:0};
  assert.throws(()=>parseEvent(JSON.stringify(mixed)));
  assert.throws(()=>parseEvent(JSON.stringify({...mixed,detectedLocalSpeakers:32,detectedRemoteSpeakers:1,sourceFallback:'mixed-auto'})));
  const sourceTurns=[
    ...Array.from({length:32},(_,i)=>({start:i*10,end:i*10+5,speaker:`local_SPEAKER_${String(i).padStart(2,'0')}`,source:'microphone'})),
    {start:325,end:330,speaker:'remote_SPEAKER_00',source:'system'},
  ];
  assert.equal(parseEvent(JSON.stringify({...mixed,turns:sourceTurns,detectedSpeakers:33,detectedRemoteSpeakers:1})).type,'speaker_refinement');
});

test('worker source refinement events pass strict event parsing',()=>{
  const pass={type:'speaker_refinement',session:'m',passId:'a'.repeat(64),preset:'community-1-mps',turns:[{start:0,end:1000,speaker:'local_SPEAKER_00',source:'microphone'},{start:1000,end:2000,speaker:'remote_SPEAKER_00',source:'system'}],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0,speakerCount:1,speakerCountMode:'exact',remoteSpeakerCount:0,remoteSpeakerCountMode:'maximum'};
  assert.equal(parseEvent(JSON.stringify(pass)).type,'speaker_refinement');
  assert.throws(()=>parseEvent(JSON.stringify({...pass,turns:[{start:0,end:1000,speaker:'local_SPEAKER_00',source:'unknown'}]})));
  assert.equal(parseEvent(JSON.stringify({...pass,sourceFallback:'mixed-auto'})).type,'speaker_refinement');
});

test('English speaker fallback names and segment text',()=>{
  assert.equal(speakerName({speaker:'local_1'} as any,{},'en'),'Local 1');
  assert.equal(speakerName({speaker:'remote_2'} as any,{},'en'),'Online 2');
  assert.equal(speakerName({speaker:'unknown'} as any,{},'en'),'Unconfirmed speaker');
  assert.equal(speakerName({speaker:'overlap'} as any,{},'en'),'Overlapping speech');
  assert.equal(speakerName({speaker:'pending'} as any,{},'en'),'Pending speaker');
  assert.equal(segmentText({id:'s',start:0,end:1,text:'Hello',speaker:'local_1'},{},false,true,'en'),'Local 1: Hello');
});

test('microphone rescue segment stays local when online audio overlaps',()=>{
  const m=meeting();
  m.segments=[
    {id:'remote',start:0,end:2000,text:'온라인 발화',speaker:'unknown'},
    {id:'local',start:0,end:1000,text:'로컬 발화',speaker:'unknown',source:'microphone'},
  ];
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[
    {start:0,end:1000,speaker:'local_SPEAKER_00',source:'microphone'},
    {start:0,end:2000,speaker:'remote_SPEAKER_00',source:'system'},
  ],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0} as SpeakerRefinement;
  refineSpeakers(m,pass,1);
  assert.equal(m.segments[0]!.speaker,'auto_remote_SPEAKER_00');
  assert.equal(m.segments[1]!.speaker,'auto_local_SPEAKER_00');
  assert.equal(m.speakers[m.segments[0]!.speaker],'온라인 1');
  assert.equal(m.speakers[m.segments[1]!.speaker],'로컬 1');
});

test('source-tagged microphone segments ignore overlapping online turns',()=>{
  const m=meeting();
  m.segments=[{id:'both',start:0,end:2000,text:'로컬 발화',speaker:'unknown',source:'microphone'}];
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[
    {start:0,end:2000,speaker:'local_SPEAKER_00',source:'microphone'},
    {start:0,end:2000,speaker:'remote_SPEAKER_00',source:'system'},
  ],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0} as SpeakerRefinement;
  refineSpeakers(m,pass,1);
  assert.equal(m.segments[0]!.speaker,'auto_local_SPEAKER_00');
});

test('word alignment splits mixed text by source for online and local turns',()=>{
  const m=meeting();
  m.segments=[{id:'s1',start:0,end:2000,text:'온라인 발화',speaker:'pending'}];
  m.rendered={s1:'온라인 발화'};
  const doc='온라인 발화';
  m.anchors={s1:{from:0,to:doc.length}};
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[
    {start:1000,end:2000,speaker:'local_SPEAKER_00',source:'microphone'},
    {start:0,end:1000,speaker:'remote_SPEAKER_00',source:'system'},
  ],alignments:{s1:{text:'온라인 발화',words:[{from:0,to:3,start:0,end:900},{from:4,to:6,start:1000,end:1900}]}},detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0} as SpeakerRefinement;
  splitAlignedSpeakers(m,pass,doc);
  assert.equal(m.segments.length,2);
  refineSpeakers(m,pass,1);
  assert.equal(m.segments[0]!.speaker,'auto_remote_SPEAKER_00');
  assert.equal(m.segments[1]!.speaker,'auto_local_SPEAKER_00');
});

test('word alignment keeps online attribution while a local interjection overlaps',()=>{
  const m=meeting();
  m.segments=[{id:'s1',start:0,end:2000,text:'온라인 발화',speaker:'pending'}];
  m.rendered={s1:'온라인 발화'};
  const doc='온라인 발화';
  m.anchors={s1:{from:0,to:doc.length}};
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[
    {start:300,end:700,speaker:'local_SPEAKER_00',source:'microphone'},
    {start:0,end:2000,speaker:'remote_SPEAKER_00',source:'system'},
  ],alignments:{s1:{text:'온라인 발화',words:[{from:0,to:3,start:0,end:900},{from:4,to:6,start:1000,end:1900}]}},detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0} as SpeakerRefinement;
  splitAlignedSpeakers(m,pass,doc);
  refineSpeakers(m,pass,1);
  assert.equal(m.segments[0]!.speaker,'auto_remote_SPEAKER_00');
});

test('segment source is validated by the event parser',()=>{
  const base={id:'m_000000016000',start:1000,end:2000,text:'로컬',speaker:'pending',source:'microphone'};
  assert.equal(parseEvent(JSON.stringify({type:'segment',segment:base})).type,'segment');
  assert.throws(()=>parseEvent(JSON.stringify({type:'segment',segment:{...base,source:'other'}})));
});
