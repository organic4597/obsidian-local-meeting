import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm,rename,cp,realpath} from 'node:fs/promises';
import {join} from 'node:path';import {tmpdir} from 'node:os';
import {createMeetingNote,meetingDayFolder,meetingTimeFolder,meetingFolder,meetingNoteHeader,NotePreparation} from '../src/meeting-files';
import {SessionRegistry,atomicJson} from '../src/session-registry';
import {PostprocessLedger,resolveStageDisplay,stageKey,summarizeStageDisplays} from '../src/postprocess';
import {buildRestoredMeetingNote} from '../src/live-preview';
import {publishSummary} from '../src/summary-publish';
import type {Meeting} from '../src/model';
const id='dbd4fa44-ed21-487d-b0d3-68acf826b460';
async function temp(work:(root:string)=>Promise<void>){const root=await realpath(await mkdtemp(join(tmpdir(),'lm-storage-')));try{await work(root);}finally{await rm(root,{recursive:true,force:true});}}
class Vault {files=new Map<string,string>();folders=new Set<string>();kind=(p:string)=>this.files.has(p)?'file' as const:this.folders.has(p)?'folder' as const:undefined;mkdir=async(p:string)=>{this.folders.add(p);};create=async(p:string,t:string)=>{if(this.files.has(p))throw Error('exists');this.files.set(p,t);};exists=(p:string)=>this.files.has(p);read=async(p:string)=>this.files.get(p)!;}
function wav(value=0){const b=Buffer.alloc(46);b.write('RIFF');b.writeUInt32LE(38,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(2,40);b.writeInt16LE(value,44);return b;}
async function meeting(root:string){const directory=join(root,'audio',id);await mkdir(directory,{recursive:true});const m={id,directory,note:'회의/원문.md',started:'2026-11-03T15:00:00Z',segments:[],speakers:{},rendered:{},aiSummary:{note:'회의/정리.md'}} as unknown as Meeting;await atomicJson(join(directory,'meeting.json'),m);await writeFile(join(directory,'recording.wav'),wav());return m;}
test('new meetings use the Korean start date and unique notes; old text is untouched',async()=>{const v=new Vault();const i={started:'2026-11-03T15:00:00Z',folder:'직장/회의록'};assert.equal(meetingDayFolder(i.folder,i.started),'직장/회의록/2026-11-04');const first=await createMeetingNote(v,i,async()=>{});v.files.set(first,'직접 쓴 필기');const second=await createMeetingNote(v,{started:i.started,folder:i.folder},async()=>{});assert.equal(second,'직장/회의록/2026-11-04/11-04 2.md');assert.equal(v.files.get(first),'직접 쓴 필기');assert.equal(meetingDayFolder('회의록','2026-11-03T14:59:59Z'),'회의록/2026-11-03');for(const p of ['../a','/a','.obsidian/a','a/../b','a:bad'])assert.throws(()=>meetingFolder(p));});
test('a note create interrupted before receipt cannot silently adopt or duplicate it',async()=>{const v=new Vault(),i:NotePreparation={started:'2026-11-04T00:00Z',folder:'회의록'};await assert.rejects(()=>createMeetingNote(v,i,async()=>{if(i.created)throw Error('power loss');}));i.created=false;assert.equal(v.files.size,1);await assert.rejects(()=>createMeetingNote(v,i,async()=>{}),/준비 기록/);assert.equal(v.files.size,1);const conflict=new Vault();conflict.files.set('회의록','manual');await assert.rejects(()=>createMeetingNote(conflict,{started:i.started,folder:'회의록'},async()=>{}),/파일/);});
test('registry keeps moved source and summary aliases after restart and old-root scans',async()=>temp(async root=>{const m=await meeting(root),path=join(root,'local','registry.json');const r=new SessionRegistry(path);await r.register(m);await r.renameNote('회의','직장/회의록');const next=new SessionRegistry(path);await next.load();await next.importRoots([join(root,'new-empty'),join(root,'audio')]);assert.equal(next.resolveNote(id,m.note),'직장/회의록/원문.md');assert.equal(next.resolveNote(id,'회의/정리.md'),'직장/회의록/정리.md');assert.equal(await next.directory(id),m.directory);assert.equal(await next.recording(id),join(m.directory,'recording.wav'));assert.equal(JSON.parse(await readFile(join(m.directory,'meeting.json'),'utf8')).note,m.note); }));
test('relocation verifies metadata and actual WAV, rejects stale copies and wrong audio',async()=>temp(async root=>{const m=await meeting(root),r=new SessionRegistry(join(root,'registry.json'));await r.register(m);await r.recording(id);const copy=join(root,'copy',id);await cp(m.directory,copy,{recursive:true});await writeFile(join(copy,'recording.wav'),wav(1));await assert.rejects(()=>r.link(id,copy),/다른 녹음/);await writeFile(join(copy,'recording.wav'),wav());const json=await readFile(join(copy,'meeting.json'));await atomicJson(join(copy,'meeting.json'),{...m,segments:[{text:'old'}]});await assert.rejects(()=>r.link(id,copy),/메타데이터/);await writeFile(join(copy,'meeting.json'),json);await rename(m.directory,m.directory+'-old');await r.link(id,copy);assert.equal(await r.directory(id),copy);assert.equal(await r.recording(id),join(copy,'recording.wav'));}));
test('duplicate IDs are surfaced without changing an authoritative session or original files',async()=>temp(async root=>{const m=await meeting(root),r=new SessionRegistry(join(root,'registry.json'));const before=await readFile(join(m.directory,'meeting.json'));await r.importRoots([join(root,'audio')]);const copy=join(root,'other',id);await cp(m.directory,copy,{recursive:true});await r.importRoots([join(root,'other')]);assert.equal(r.entries()[id]!.conflicts[0],copy);assert.equal(await r.directory(id),m.directory);assert.deepEqual(await readFile(join(m.directory,'meeting.json')),before);await writeFile(join(m.directory,'recording.wav'),'not a WAV');await assert.rejects(()=>r.recording(id));}));
test('ledger serializes updates, recovers its backup and rejects concurrent publish work',async()=>temp(async root=>{const l=new PostprocessLedger(root);await Promise.all(['asr','ai','commit'].map(k=>l.mark(k,{inputKey:k,status:'succeeded'})));assert.equal(Object.keys((await l.read()).stages).length,3);await l.mark('publish',{inputKey:'x',status:'failed'});await writeFile(join(root,'postprocess-v1.json'),'broken');assert.equal(Object.keys((await l.read()).stages).length,3);await l.lock(async()=>{await assert.rejects(()=>new PostprocessLedger(root).lock(async()=>{}),/다른 문서/);});await atomicJson(join(root,'.postprocess-app.lock'),{pid:2147483647,token:'old'});assert.equal(await l.lock(async()=>42),42);}));
test('summary publication reuses the receipt after a crash and preserves edited summaries',async()=>temp(async root=>{const v=new Vault(),l=new PostprocessLedger(root),body='요약\n- [ ] 할 일',key='key';let count=0;const create=v.create;v.create=async(p,t)=>{await create(p,t);if(++count===1)throw Error('after create before receipt');};await assert.rejects(()=>publishSummary(v,l,key,'정리.md',body));assert.equal(v.files.size,1);assert.equal(await publishSummary(v,l,key,'정리 2.md',body),'정리.md');v.files.set('정리.md','사용자 고침\n- [x] 완료');await publishSummary(v,l,key,'정리 2.md',body);assert.equal(v.files.get('정리.md'),'사용자 고침\n- [x] 완료');assert.equal(v.files.size,1);await l.update(d=>{d.publish={key:'new',note:'다른.md',bodyHash:stageKey(body),created:false};});v.files.set('다른.md','남의 문서');await assert.rejects(()=>publishSummary(v,l,'new','다른.md',body),/기존 문서/);assert.equal(v.files.get('다른.md'),'남의 문서');}));

test('a successful note write with a failed acknowledgement preserves the pending path without another file',async()=>{const v=new Vault(),create=v.create;v.create=async(p,t)=>{await create(p,t);throw Error('acknowledgement lost');};const intent:NotePreparation={started:'2026-11-04T00:00Z',folder:'회의록'};await assert.rejects(()=>createMeetingNote(v,intent,async()=>{}),/완료 응답/);assert.equal(v.files.size,1);assert.equal(intent.path,'회의록/2026-11-04/11-04.md');assert.equal(intent.created,false);await assert.rejects(()=>createMeetingNote(v,intent,async()=>{}),/준비 기록/);assert.equal(v.files.size,1);});

test('unverifiable relocated audio cannot be adopted merely because metadata is identical',async()=>temp(async root=>{const m=await meeting(root),r=new SessionRegistry(join(root,'registry.json'));await r.register(m);const copy=join(root,'copy',id);await cp(m.directory,copy,{recursive:true});await writeFile(join(copy,'recording.wav'),wav(1));await rename(m.directory,m.directory+'-removed');await assert.rejects(()=>r.link(id,copy),/검증 해시/);assert.equal(r.entries()[id]!.directory,m.directory);}));
test('completed recordings are fingerprinted before first playback so a legitimate move can be verified',async()=>temp(async root=>{const m=await meeting(root),r=new SessionRegistry(join(root,'registry.json'));m.speakerPassId='a'.repeat(64);m.presentation='document';await atomicJson(join(m.directory,'meeting.json'),m);await r.register(m);assert.ok(r.entries()[id]!.recordingHash);const copy=join(root,'copy',id);await rename(m.directory,join(root,'saved'));await mkdir(join(root,'copy'));await rename(join(root,'saved'),copy);await r.link(id,copy);assert.equal(await r.directory(id),copy);}));

test('legacy hour paths remain intact while new meetings use the Korean calendar date',async()=>{assert.equal(meetingTimeFolder('회의록','2026-11-11T05:59:59Z'),'회의록/11-11-14');assert.equal(meetingTimeFolder('회의록','2026-11-10T15:00:00Z'),'회의록/11-11-00');const v=new Vault();v.folders.add('회의록');v.folders.add('회의록/11-11-14');v.files.set('회의록/11-11-14-2','manual');const p=await createMeetingNote(v,{folder:'회의록',started:'2026-11-11T05:59Z'},async()=>{});assert.equal(p,'회의록/2026-11-11/11-11.md');assert.equal(v.files.get('회의록/11-11-14-2'),'manual');});
test('an ambiguous folder creation stops and never adopts it or creates another meeting',async()=>{const v=new Vault(),mkdir=v.mkdir;v.folders.add('회의록');v.mkdir=async p=>{await mkdir(p);throw Error('folder acknowledgement lost');};const intent:NotePreparation={folder:'회의록',started:'2026-11-11T05:00Z'};await assert.rejects(()=>createMeetingNote(v,intent,async()=>{}),/생성 응답/);assert.equal(v.folders.size,2);assert.equal(v.files.size,0);await assert.rejects(()=>createMeetingNote(v,intent,async()=>{}),/폴더 준비/);assert.equal(v.folders.size,2);});

test('date notes include a readable Korean start time and actual meeting options without moving older documents',async()=>{const v=new Vault();v.folders.add('회의록');v.folders.add('회의록/2026-11-13');v.files.set('회의록/2026-11-13/11-13.md','사용자가 편집한 이전 회의');const intent:NotePreparation={folder:'회의록',started:'2026-11-12T15:01:02Z',metadata:{speakerCount:4,speakerCountMode:'maximum',audio:'system'}};const path=await createMeetingNote(v,intent,async()=>{});assert.equal(path,'회의록/2026-11-13/11-13 2.md');assert.equal(v.files.get('회의록/2026-11-13/11-13.md'),'사용자가 편집한 이전 회의');const text=v.files.get(path)!;assert.match(text,/2026-11-13 00:01:02/);assert.match(text,/Asia\/Seoul/);assert.match(text,/4명 \(최대\)/);assert.match(text,/마이크 \+ 시스템 오디오/);assert.match(text,/## 필기/);});

test('stage display distinguishes actively running, queued, and interrupted stages without ambiguity',async()=>temp(async root=>{
 const runningState={inputKey:'k',status:'running' as const,updated:'2026-12-09T00:00:00Z'};
 assert.deepEqual(resolveStageDisplay('diarization',runningState,{activeStages:new Set(['diarization']),queuedStages:new Set()}),{kind:'running',label:'실행 중',canContinue:false});
 assert.deepEqual(resolveStageDisplay('diarization',runningState,{activeStages:new Set(),queuedStages:new Set()}),{kind:'interrupted',label:'중단됨',canContinue:true});
 assert.deepEqual(resolveStageDisplay('diarization',runningState,{activeStages:new Set(),queuedStages:new Set(['diarization'])}),{kind:'queued',label:'대기 중 · 백그라운드 예약',canContinue:false});
 assert.deepEqual(resolveStageDisplay('diarization',{inputKey:'k',status:'succeeded',cached:true,updated:'2026-12-09T00:00:00Z'},{activeStages:new Set(),queuedStages:new Set(['diarization'])}),{kind:'succeeded',label:'완료 · 저장 결과 재사용',canContinue:false});
 assert.deepEqual(resolveStageDisplay('ai',{inputKey:'k',status:'failed',updated:'2026-12-09T00:00:00Z'},{activeStages:new Set(),queuedStages:new Set()}),{kind:'failed',label:'실패',canContinue:true});
 assert.deepEqual(resolveStageDisplay('ai',{inputKey:'k',status:'waiting_input',updated:'2026-12-09T00:00:00Z'},{activeStages:new Set(),queuedStages:new Set()}),{kind:'waiting_input',label:'확인 필요',canContinue:true});
 assert.deepEqual(resolveStageDisplay('ai',undefined,{activeStages:new Set(),queuedStages:new Set(),hasLegacyPass:true}),{kind:'legacy',label:'이전 기록',canContinue:false});
 assert.deepEqual(resolveStageDisplay('ai',undefined,{activeStages:new Set(),queuedStages:new Set(),hasLegacyPass:false}),{kind:'pending',label:'대기',canContinue:false});

 let changes=0;
 const ledger=new PostprocessLedger(root,()=>{changes++;});
 await ledger.track('ai',['hash','model'],async()=>{
  assert.deepEqual(ledger.activeStages(),['ai']);
  const during=(await ledger.read()).stages.ai;
  assert.equal(resolveStageDisplay('ai',during,{activeStages:new Set(ledger.activeStages()),queuedStages:new Set()}).label,'실행 중');
 });
 assert.deepEqual(ledger.activeStages(),[]);
 assert.ok(changes>=3);

 // Simulate a stale running state left on disk after an unexpected crash or restart.
 await ledger.mark('diarization',{inputKey:'crashed',status:'running'});
 const freshLedger=new PostprocessLedger(root);
 const stale=(await freshLedger.read()).stages.diarization;
 assert.deepEqual(resolveStageDisplay('diarization',stale,{activeStages:new Set(freshLedger.activeStages()),queuedStages:new Set()}),{kind:'interrupted',label:'중단됨',canContinue:true});

 // waiting_input (e.g. remaining rescan candidates) must not be reported as an interruption or failure.
 const waitingSummary=summarizeStageDisplays([
  {label:'전사 마감',display:{kind:'succeeded',label:'완료',canContinue:false}},
  {label:'재전사 후보',display:{kind:'waiting_input',label:'확인 필요',canContinue:true}},
  {label:'AI 정리',display:{kind:'succeeded',label:'완료',canContinue:false}},
 ]);
 assert.equal(waitingSummary.tone,'waiting_input');
 assert.match(waitingSummary.text,/재전사 후보/);
 assert.equal(summarizeStageDisplays([
  {label:'재전사 후보',display:{kind:'waiting_input',label:'확인 필요',canContinue:true}},
  {label:'화자 분석',display:{kind:'failed',label:'실패',canContinue:true}},
 ]).tone,'interrupted');
 assert.equal(summarizeStageDisplays([
  {label:'전사 마감',display:{kind:'succeeded',label:'완료',canContinue:false}},
 ]).tone,'idle');
}));

test('registry forgets an explicitly deleted session without changing other entries',async()=>temp(async root=>{
 const m=await meeting(root),r=new SessionRegistry(join(root,'registry.json'));
 await r.register(m);assert.ok(r.entries()[id]);
 await r.forget(id);assert.equal(r.entries()[id],undefined);
 const next=new SessionRegistry(join(root,'registry.json'));await next.load();assert.equal(next.entries()[id],undefined);
}));

test('SessionRegistry.findByNote resolves source, summary, and renamed note paths to the owning session',async()=>temp(async root=>{
 const m=await meeting(root),r=new SessionRegistry(join(root,'registry.json'));
 await r.register(m);
 assert.deepEqual(r.findByNote('회의/원문.md'),{id,role:'source',sourcePath:'회의/원문.md',directory:m.directory});
 assert.deepEqual(r.findByNote('회의/정리.md'),{id,role:'summary',sourcePath:'회의/원문.md',directory:m.directory});
 assert.equal(r.findByNote('다른/문서.md'),undefined);
 await r.renameNote('회의','아카이브/회의');
 assert.deepEqual(r.findByNote('아카이브/회의/원문.md'),{id,role:'source',sourcePath:'아카이브/회의/원문.md',directory:m.directory});
 assert.deepEqual(r.findByNote('아카이브/회의/정리.md'),{id,role:'summary',sourcePath:'아카이브/회의/원문.md',directory:m.directory});
 assert.equal(r.findByNote('회의/원문.md')?.id,id);
}));

test('buildRestoredMeetingNote recovers saved snapshot or reconstructs segments when deleted mid-transcription',()=>{
 const completed={id,directory:'/tmp/m',note:'회의/원문.md',started:'2026-12-10T01:00:00Z',speakers:{s1:'민수'},segments:[{id:'u1',start:0,end:2000,text:'안녕하세요',speaker:'s1'}],rendered:{u1:'민수: 안녕하세요'},anchors:{u1:{from:20,to:30}},noteSnapshot:'# 회의록\n\n직접 쓴 필기\n\n민수: 안녕하세요',presentation:'document'} as unknown as Meeting;
 const snapRestored=buildRestoredMeetingNote(completed,'# 헤더\n\n',false);
 assert.equal(snapRestored.fromSnapshot,true);
 assert.equal(snapRestored.text,completed.noteSnapshot);

 const midRecording={id,directory:'/tmp/m',note:'회의/원문.md',started:'2026-12-10T01:00:00Z',speakers:{s1:'민수'},segments:[{id:'u1',start:0,end:2000,text:'녹음 중 발언입니다',speaker:'s1'}],rendered:{},presentation:'ghost'} as unknown as Meeting;
 const rebuilt=buildRestoredMeetingNote(midRecording,'# 12-10 회의록\n\n## 필기\n\n',false);
 assert.equal(rebuilt.fromSnapshot,false);
 assert.match(rebuilt.text,/# 12-10 회의록/);
 assert.match(rebuilt.text,/녹음 중 발언입니다/);
 assert.ok(rebuilt.anchors.u1);
});
