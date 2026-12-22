import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {runInNewContext} from 'node:vm';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {mkdtemp,rm,mkdir,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';

const req=createRequire(join(process.cwd(),'package.json'));
const code=buildSync({entryPoints:['src/main.ts'],bundle:true,write:false,loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'},platform:'node',format:'cjs',external:['obsidian','electron','@codemirror/state','@codemirror/view']}).outputFiles![0]!.text;
class Base {static acceptFolder:string|undefined;app:unknown;manifest={version:'0.23.0',dir:'plugin'};constructor(app:unknown){this.app=app;}open(){const self=this as any;self.onClose?.();}}
class File {extension='md';constructor(public path:string){}}
class Folder {constructor(public path:string){}}
function plugin(app:unknown){const module:{exports:any}={exports:{}};runInNewContext(code,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{AbstractInputSuggest:Base,Plugin:Base,PluginSettingTab:Base,ItemView:Base,Modal:Base,Notice:Base,TFile:File,TFolder:Folder,normalizePath:(s:string)=>s}:id==='electron'?{shell:{openExternal:async()=>{},showItemInFolder:()=>{}}}:req(id),structuredClone,Buffer,TextEncoder,TextDecoder,URL,process,setTimeout,clearTimeout,window:{setTimeout,clearTimeout}});const p:any=new module.exports.default(app);p.refresh=()=>{};p.showError=()=>{};return p;}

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
