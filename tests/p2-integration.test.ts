import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {mkdtemp,rm,mkdir,readFile,writeFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';

const req=createRequire(join(process.cwd(),'package.json'));
const code=buildSync({entryPoints:['src/main.ts'],bundle:true,write:false,loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'},platform:'node',format:'cjs',external:['obsidian','electron','@codemirror/state','@codemirror/view']}).outputFiles![0]!.text;
class Base {static acceptFolder:string|undefined;app:unknown;manifest={version:'0.23.0',dir:'plugin'};constructor(app:unknown){this.app=app;}open(){const self=this as any;self.onClose?.();}}
class File {extension='md';constructor(public path:string){}}
class Folder {constructor(public path:string){}}
let trashItemImpl:((path:string)=>Promise<void>)|undefined;
function plugin(app:unknown){const module:{exports:any}={exports:{}};runInNewContext(code,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{AbstractInputSuggest:Base,Plugin:Base,PluginSettingTab:Base,ItemView:Base,Modal:Base,Notice:Base,TFile:File,TFolder:Folder,normalizePath:(s:string)=>s}:id==='electron'?{shell:{openExternal:async()=>{},showItemInFolder:()=>{},trashItem:(path:string)=>trashItemImpl?trashItemImpl(path):Promise.resolve()}}:req(id),structuredClone,Buffer,TextEncoder,TextDecoder,URL,process,setTimeout,clearTimeout,window:{setTimeout,clearTimeout}});const p:any=new module.exports.default(app);p.refresh=()=>{};p.showError=()=>{};return p;}

const candidate={id:'gap_000000001500_000000002500',kind:'gap',start:1500,end:2500,text:'누락된 응답',sourceText:'',reason:'누락 의심 구간',state:'candidate',speaker:'community_1',contextText:'문맥 누락된 응답 문맥'};

test('input warning ranges are persisted into the note once',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-input-warning-'));
 try{
  const note=join(root,'note.md');await writeFile(note,'# 회의록\n\n## 필기\n');
  const file=new File('note.md');
  const p=plugin({vault:{getAbstractFileByPath:(path:string)=>path==='note.md'?file:null,process:async(_file:unknown,update:(text:string)=>string)=>{const next=update(await readFile(note,'utf8'));await writeFile(note,next);return next;}}});
  p.logError=()=>{};p.refresh=()=>{};
  p.editors={ready:async()=>true,find:()=>undefined};
  p.meeting={id:'m',note:'note.md',directory:root,started:'',speakers:{},segments:[],rendered:{},inputErrorRanges:[{startMs:1000,endMs:1500,status:'overflow'}]};
  await p.markInputWarnings(p.meeting);
  const once=await readFile(note,'utf8');
  assert.match(once,/확인 필요/);
  assert.match(once,/00:00:01–00:00:01/);
  await p.markInputWarnings(p.meeting);
  assert.equal(await readFile(note,'utf8'),once);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('completed recording auto-delete removes only audio after processing',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-auto-delete-'));
 try{
  const id='11111111-1111-1111-1111-111111111111',directory=join(root,id);
  await mkdir(join(directory,'sources'),{recursive:true});
  await writeFile(join(directory,'recording.wav'),'audio');await writeFile(join(directory,'sources','microphone.wav'),'audio');await writeFile(join(directory,'meeting.json'),'{}');
  const p=plugin({vault:{getAbstractFileByPath:()=>null}});
  p.logError=()=>{};p.refresh=()=>{};
  p.settings={deleteRecordingAfterProcessing:true,aiAutoSummary:false};
  p.meeting={id,note:'note.md',directory,started:'',speakers:{},segments:[],rendered:{},diarizationEnabled:false,presentation:'document'};
  assert.equal(await p.cleanupRecordingAfterProcessing(p.meeting),true);
  await assert.rejects(()=>readFile(join(directory,'recording.wav')));
  await assert.rejects(()=>readFile(join(directory,'sources','microphone.wav')));
  assert.equal(await readFile(join(directory,'meeting.json'),'utf8'),'{}');
  p.settings.aiAutoSummary=true;
  assert.equal(await p.cleanupRecordingAfterProcessing(p.meeting),false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('processing cleanup is held for input warnings and unreviewed candidates',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-cleanup-hold-'));
 try{
  const id='11111111-1111-1111-1111-111111111111',directory=join(root,id);
  await mkdir(directory,{recursive:true});
  await writeFile(join(directory,'recording.wav'),'audio');await writeFile(join(directory,'meeting.json'),'{}');
  const p=plugin({vault:{getAbstractFileByPath:()=>null}});
  p.logError=()=>{};p.refresh=()=>{};
  p.settings={deleteRecordingAfterProcessing:true,aiAutoSummary:false};
  p.meeting={id,note:'note.md',directory,started:'',speakers:{},segments:[],rendered:{},diarizationEnabled:false,presentation:'document'};
  p.meeting.inputErrorRanges=[{startMs:0,endMs:10}];
  assert.equal(await p.cleanupRecordingAfterProcessing(p.meeting),false);
  await stat(join(directory,'recording.wav'));
  delete p.meeting.inputErrorRanges;
  p.meeting.missedCandidates=[{id:'gap',state:'candidate'}];
  assert.equal(await p.cleanupRecordingAfterProcessing(p.meeting),false);
  p.meeting.missedCandidates=[];
  p.meeting.segments=[{id:'s',retranscription:{state:'candidate'}}];
  assert.equal(await p.cleanupRecordingAfterProcessing(p.meeting),false);
  p.meeting.segments=[];
  p.meeting.retranscriptionFiles=['postprocess/artifacts/rescan/x/retranscription.json'];
  delete p.meeting.missedCandidates;
  assert.equal(await p.cleanupRecordingAfterProcessing(p.meeting),false);
  p.meeting.missedCandidates=[];
  assert.equal(await p.cleanupRecordingAfterProcessing(p.meeting),true);
  await assert.rejects(()=>stat(join(directory,'recording.wav')));
 }finally{await rm(root,{recursive:true,force:true});}
});

test('meeting and recording deletion waits for the recording trash before deleting the note',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-delete-order-'));
 try{
  const id='11111111-1111-1111-1111-111111111111',directory=join(root,id);
  await mkdir(directory,{recursive:true});
  const calls:string[]=[];let recordingDone=false;
  trashItemImpl=async()=>{await new Promise(resolve=>setTimeout(resolve,10));recordingDone=true;calls.push('recording');};
  const file=new File('note.md');
  const p=plugin({vault:{getAbstractFileByPath:()=>file},fileManager:{trashFile:async()=>{calls.push('note');assert.equal(recordingDone,true);}}});
  p.settings={lastSession:''};p.saveData=async()=>{};
  p.meeting={id,note:'note.md',directory,started:'',speakers:{},segments:[],rendered:{}};
  await p.deleteMeetingAndRecording();
  assert.deepEqual(calls,['recording','note']);
  assert.equal(p.meeting,undefined);
 }finally{trashItemImpl=undefined;await rm(root,{recursive:true,force:true});}
});

test('retention previews expired audio and waits for confirmation before trashing',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-retention-confirm-'));
 try{
  const id='11111111-1111-1111-1111-111111111111',directory=join(root,id);
  await mkdir(directory,{recursive:true});
  const started=new Date(Date.now()-40*24*60*60*1000).toISOString();
  await writeFile(join(directory,'meeting.json'),JSON.stringify({id,started,presentation:'document',diarizationEnabled:false}));
  await writeFile(join(directory,'recording.wav'),'audio');
  const p=plugin({vault:{getAbstractFileByPath:()=>null}});
  p.logError=()=>{};p.settings={recordingRetentionDays:30,recordingRetentionConfirmedDays:0};
  p.registry={entries:()=>({[id]:{directory}})};
  const preview=await p.previewRecordingRetention(30);
  assert.equal(preview.count,1);assert.equal(preview.bytes,5);
  await p.applyRecordingRetention();
  await stat(join(directory,'recording.wav'));
  p.settings.recordingRetentionConfirmedDays=30;
  trashItemImpl=async path=>{await rm(path,{recursive:true,force:true});};
  await p.applyRecordingRetention();
  await assert.rejects(()=>stat(join(directory,'recording.wav')));
 }finally{trashItemImpl=undefined;await rm(root,{recursive:true,force:true});}
});

test('retention period changes require confirmation when expired recordings exist',async()=>{
 const p=plugin({vault:{getAbstractFileByPath:()=>null}});
 let saves=0;
 p.settings={recordingRetentionDays:0,recordingRetentionConfirmedDays:0};
 p.saveData=async()=>{saves++;};
 p.previewRecordingRetention=async()=>({count:2,bytes:10});
 p.confirmRecordingRetention=async()=>false;
 assert.equal(await p.setRecordingRetentionDays(30),false);
 assert.equal(p.settings.recordingRetentionDays,0);
 assert.equal(p.settings.recordingRetentionConfirmedDays,0);
 assert.equal(saves,0);
 p.confirmRecordingRetention=async()=>true;
 assert.equal(await p.setRecordingRetentionDays(30),true);
 assert.equal(p.settings.recordingRetentionDays,30);
 assert.equal(p.settings.recordingRetentionConfirmedDays,30);
 assert.equal(saves,1);
});

test('missed candidate approval rolls back on persistence failure and never duplicates on retry or reload',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-missed-apply-'));
 try{
  const p=plugin({vault:{getAbstractFileByPath:()=>null}});
  p.meeting={id:'m',note:'meeting.md',directory:root,started:'',speakers:{community_1:'민수'},speakerClusters:{community_1:'community_1'},segments:[{id:'s1',speaker:'community_1',start:0,end:1000,text:'기존 말'}],rendered:{},missedCandidates:[{...candidate}]};
  const original=structuredClone(p.meeting);
  p.renderSegments=async()=>{throw Error('disk full');};
  await assert.rejects(()=>p.applyMissedCandidate(candidate.id),/disk full/);
  assert.deepEqual(p.meeting,original);
  const rendered:string[]=[];
  p.renderSegments=async(ids:string[])=>{rendered.push(...ids);};
  await p.applyMissedCandidate(candidate.id);
  assert.deepEqual(rendered,[candidate.id]);
  assert.equal(p.meeting.segments.length,2);
  assert.equal(p.meeting.segments[1].id,candidate.id);
  assert.equal(p.meeting.segments[1].speaker,'community_1');
  assert.equal(p.meeting.retranscriptionDecisions[candidate.id],'applied');
  assert.equal(p.meeting.missedCandidates.length,0);
  await assert.rejects(()=>p.applyMissedCandidate(candidate.id),/찾을 수 없습니다/);
  await mkdir(join(root,'postprocess','artifacts','rescan','x'),{recursive:true});
  await writeFile(join(root,'postprocess','artifacts','rescan','x','retranscription.json'),JSON.stringify({schemaVersion:1,items:{[candidate.id]:candidate},pending:[]}));
  p.meeting.retranscriptionFiles=['postprocess/artifacts/rescan/x/retranscription.json'];
  await p.loadRetranscriptions();
  assert.equal(p.meeting.missedCandidates.length,0);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('dismissed missed candidate stays hidden after reload and cannot be approved later',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-missed-dismiss-'));
 try{
  const p=plugin({vault:{getAbstractFileByPath:()=>null}});
  await mkdir(join(root,'postprocess','artifacts','rescan','x'),{recursive:true});
  await writeFile(join(root,'postprocess','artifacts','rescan','x','retranscription.json'),JSON.stringify({schemaVersion:1,items:{[candidate.id]:{...candidate}},pending:[]}));
  p.meeting={id:'m',note:'meeting.md',directory:root,started:'',speakers:{},segments:[],rendered:{},retranscriptionFiles:['postprocess/artifacts/rescan/x/retranscription.json']};
  p.saveMeeting=async()=>{};
  await p.loadRetranscriptions();
  assert.equal(p.meeting.missedCandidates.length,1);
  await p.dismissMissedCandidate(candidate.id);
  assert.equal(p.meeting.missedCandidates[0].state,'dismissed');
  assert.equal(p.meeting.retranscriptionDecisions[candidate.id],'dismissed');
  await p.loadRetranscriptions();
  assert.equal(p.meeting.missedCandidates[0].state,'dismissed');
  p.renderSegments=async()=>{};
  await assert.rejects(()=>p.applyMissedCandidate(candidate.id),/찾을 수 없습니다/);
  assert.equal(p.meeting.segments.length,0);
 }finally{await rm(root,{recursive:true,force:true});}
});
