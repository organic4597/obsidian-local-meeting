import {t as i18nT} from './i18n';
import {readFile,mkdir,rename,realpath,readdir,stat,open} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {dirname,join,isAbsolute} from 'node:path';
import {Meeting} from './model';
import {validSession} from './summary-playback';
class RecordingContentMismatch extends Error {}
export async function fileHash(path:string){const h=createHash('sha256');for await(const chunk of createReadStream(path))h.update(chunk as Buffer);return h.digest('hex');}
export async function atomicJson(path:string,value:unknown){await mkdir(dirname(path),{recursive:true});const f=await open(path+'.tmp','w',0o600);try{await f.writeFile(JSON.stringify(value,null,2));await f.sync();}finally{await f.close();}await rename(path+'.tmp',path);}
interface Entry {directory:string;metadataHash:string;recordingHash?:string;notes:{path:string;role:'source'|'summary'}[];aliases:Record<string,string>;replicas:string[];conflicts:string[];}
interface Registry {schemaVersion:1;revision:number;roots:string[];sessions:Record<string,Entry>;}
const moved=(path:string,old:string,next:string)=>path===old?next:path.startsWith(old+'/')?next+path.slice(old.length):path;
/** Local index only: import and registration never rewrite a session or an audio file. */
export class SessionRegistry {
 private hashes=new Map<string,{size:number;mtime:number;hash:string}>();
 private data:Registry={schemaVersion:1,revision:0,roots:[],sessions:{}};private chain:Promise<unknown>=Promise.resolve();
 constructor(readonly file:string){}
 async load(){try{const d=JSON.parse(await readFile(this.file,'utf8')) as Registry;if(d.schemaVersion!==1||!d.sessions||!Array.isArray(d.roots))throw new Error(i18nT('회의 위치 인덱스 형식을 확인해 주세요.'));this.data=d;}catch(e){try{const d=JSON.parse(await readFile(this.file+'.bak','utf8')) as Registry;if(d.schemaVersion!==1||!d.sessions)throw e;this.data=d;}catch(backupError){if((e as NodeJS.ErrnoException).code==='ENOENT'&&(backupError as NodeJS.ErrnoException).code==='ENOENT')return;throw e;}}}
 private async update(fn:(d:Registry)=>Promise<void>|void){const work=this.chain.then(async()=>{const copy=structuredClone(this.data);await fn(copy);copy.revision++;if(this.data.revision)await atomicJson(this.file+'.bak',this.data);await atomicJson(this.file,copy);this.data=copy;});this.chain=work.catch(()=>{});await work;}
 private async metadata(directory:string,id?:string){if(!isAbsolute(directory))throw new Error(i18nT('회의 위치는 절대 경로여야 합니다.'));const path=await realpath(directory),raw=await readFile(join(path,'meeting.json'),'utf8'),m=JSON.parse(raw) as Meeting;if(!validSession(m.id)||id&&m.id!==id||!Array.isArray(m.segments)||typeof m.note!=='string')throw new Error(i18nT('선택한 폴더의 회의 ID가 다릅니다.'));return {path,m,hash:createHash('sha256').update(raw).digest('hex')};}
 async register(m:Meeting){if(!validSession(m.id))return;const verified=await this.metadata(m.directory,m.id);let completedHash:string|undefined;if(!this.data.sessions[m.id]?.recordingHash&&(m.speakerPassId||m.diarizationEnabled===false)&&(!m.presentation||m.presentation==='document'))try{completedHash=await recordingHash(join(verified.path,'recording.wav'));}catch{/* Missing optional metadata is handled by the caller. */}await this.update(d=>{const old=d.sessions[m.id];if(old&&old.directory!==verified.path)throw new Error(i18nT('같은 ID의 다른 회의 폴더입니다. 위치 연결에서 확인하세요.'));const notePath=(p:string)=>old?.aliases[p]??p;const notes=[{path:notePath(m.note),role:'source' as const},...(m.aiSummary?[{path:notePath(m.aiSummary.note),role:'summary' as const}]:[])];d.sessions[m.id]={directory:verified.path,metadataHash:verified.hash,recordingHash:old?.recordingHash??completedHash,notes:[...(old?.notes??[]).filter(n=>!notes.some(x=>x.path===n.path)),...notes],aliases:old?.aliases??{},replicas:old?.replicas??[],conflicts:old?.conflicts??[]};if(!d.roots.includes(dirname(verified.path)))d.roots.push(dirname(verified.path));});}
 async importRoots(roots:string[],indexes:Record<string,string>[]=[]){const reports:{path:string;error:string}[]=[];for(const root of [...new Set([...this.data.roots,...roots])]){if(!isAbsolute(root))continue;let names:string[];try{names=await readdir(root);}catch{continue;}for(const id of names.filter(validSession)){const directory=join(root,id);try{const v=await this.metadata(directory,id),existing=this.data.sessions[id];if(existing&&existing.directory!==v.path){await this.update(d=>{const e=d.sessions[id]!;if(!e.conflicts.includes(v.path)&&!e.replicas.includes(v.path))e.conflicts.push(v.path);});continue;}await this.register({...v.m,directory:v.path});}catch(e){reports.push({path:directory,error:String(e)});}}}await this.update(d=>{for(const index of indexes)for(const [path,id] of Object.entries(index)){const e=d.sessions[id];if(e&&path.endsWith('.md')&&!e.notes.some(n=>n.path===path))e.notes.push({path,role:'summary'});}});return reports;}
 entries(){return structuredClone(this.data.sessions);}
  async forget(id:string){await this.update(d=>{delete d.sessions[id];});}
 findByNote(path:string):{id:string;role:'source'|'summary';sourcePath?:string;directory:string}|undefined{
  let summaryMatch:{id:string;role:'source'|'summary';sourcePath?:string;directory:string}|undefined;
  for(const [id,e] of Object.entries(this.data.sessions)){
   const sourcePath=e.notes.find(n=>n.role==='source')?.path;
   const exactSource=e.notes.find(n=>n.role==='source'&&n.path===path);
   if(exactSource)return {id,role:'source',sourcePath,directory:e.directory};
   const exactSummary=e.notes.find(n=>n.role==='summary'&&n.path===path);
   if(exactSummary&&!summaryMatch)summaryMatch={id,role:'summary',sourcePath,directory:e.directory};
   if(!summaryMatch&&Object.entries(e.aliases).some(([oldPath,mapped])=>oldPath===path||mapped===path)){
    const role=e.notes.some(n=>n.role==='source'&&(n.path===path||e.aliases[path]===n.path))?'source':'summary';
    summaryMatch={id,role,sourcePath,directory:e.directory};
   }
  }
  return summaryMatch;
 }
 summaryNotes(){return Object.entries(this.data.sessions).flatMap(([id,e])=>e.notes.filter(n=>n.role==='summary').map(n=>({path:n.path,session:id})));}
 async directory(id:string){await this.chain;const e=this.data.sessions[id];if(!e)throw new Error(i18nT('회의 저장 위치 연결이 필요합니다.'));const v=await this.metadata(e.directory,id);return v.path;}
 async recording(id:string){await this.chain;const e=this.data.sessions[id];if(!e)throw new Error(i18nT('회의 저장 위치 연결이 필요합니다.'));for(const directory of [e.directory,...e.replicas]){const path=join(directory,'recording.wav');try{const info=await stat(path),cached=this.hashes.get(path);const hash=cached&&cached.size===info.size&&cached.mtime===info.mtimeMs?cached.hash:await recordingHash(path);this.hashes.set(path,{size:info.size,mtime:info.mtimeMs,hash});if(e.recordingHash&&hash!==e.recordingHash)throw new RecordingContentMismatch(i18nT('녹음 내용이 기존 연결과 다릅니다.'));if(!e.recordingHash){if(directory!==e.directory)continue;await this.metadata(directory,id);await this.update(d=>{d.sessions[id]!.recordingHash=hash;});}return path;}catch(error){if(directory===e.directory&&error instanceof RecordingContentMismatch)throw error;}}throw new Error(i18nT('기존 녹음 위치를 찾을 수 없습니다. 저장 위치 연결에서 폴더를 지정하세요.'));}
 async link(id:string,directory:string){const v=await this.metadata(directory,id),old=this.data.sessions[id];if(!old){await this.register({...v.m,directory:v.path});return;}const hash=await recordingHash(join(v.path,'recording.wav'));let expected=old.recordingHash;if(!expected){try{expected=await recordingHash(join(old.directory,'recording.wav'));}catch{throw new Error(i18nT('원래 녹음의 검증 해시가 없습니다. 녹음 동일성을 확인할 수 없어 기존 연결을 유지했습니다.'));}}if(expected&&expected!==hash)throw new Error(i18nT('다른 녹음입니다. 기존 연결은 유지했습니다.'));if(v.hash!==old.metadataHash)throw new Error(i18nT('교정 메타데이터가 다릅니다. 오래된 복사본으로 바꾸지 않았습니다.'));await this.update(d=>{const e=d.sessions[id]!;e.directory=v.path;e.recordingHash=hash;e.conflicts=e.conflicts.filter(x=>x!==v.path);if(!d.roots.includes(dirname(v.path)))d.roots.push(dirname(v.path));});}
 async renameNote(old:string,next:string){await this.update(d=>{for(const e of Object.values(d.sessions))for(const n of e.notes){const p=moved(n.path,old,next);if(p!==n.path){e.aliases[n.path]=p;for(const alias of Object.keys(e.aliases))if(e.aliases[alias]===n.path)e.aliases[alias]=p;n.path=p;}}});}
 resolveNote(id:string,path:string){const e=this.data.sessions[id];if(!e)return path;return e.notes.find(n=>n.path===path)?.path??e.aliases[path]??path;}
}

/** Validate the canonical meeting WAV before hashing. Whole-file equality is deliberately strict. */
export async function recordingHash(path:string){const f=await open(path,'r');try{const header=Buffer.alloc(44);const {bytesRead}=await f.read(header,0,44,0),size=(await f.stat()).size;if(bytesRead!==44||header.toString('ascii',0,4)!=='RIFF'||header.toString('ascii',8,16)!=='WAVEfmt '||header.readUInt32LE(16)!==16||header.readUInt16LE(20)!==1||header.readUInt16LE(22)!==1||header.readUInt32LE(24)!==16000||header.readUInt16LE(34)!==16||header.toString('ascii',36,40)!=='data'||header.readUInt32LE(40)!==size-44)throw new Error(i18nT('완료된 PCM16 16kHz 단일 WAV 녹음을 확인해 주세요.'));}finally{await f.close();}return fileHash(path);}
