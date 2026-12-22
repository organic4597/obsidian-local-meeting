import {lstat,readdir,rm,rmdir} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {t as i18nT} from './i18n';
import {validSession} from './summary-playback';

export interface RetentionSession {id:string;directory:string;startedMs?:number;}
export interface AudioStats {files:number;bytes:number;}
export type TrashFile=(path:string)=>Promise<void>;
const DAY=24*60*60*1000;
const AUDIO_FILE=/^(?:recording\.wav(?:\.(?:part|pre-recovery\.bak))?|audio-[^/]+\.(?:wav|pcm)|sources\.json)$/;
const SOURCE_FILE=/^(?:microphone|system)\.wav$/;
const QUEUE_FILE=/^audio-[^/]+\.pcm$/;

export function normalizeRetentionDays(value:unknown):number{
 if(value===0||value==='0')return 0;
 const days=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;
 if(!Number.isInteger(days)||days<0||days>3650)throw new Error(i18nT('녹음 자동 삭제 기간은 0~3650일 사이 정수여야 합니다.'));
 return days;
}

export function selectExpiredSessions(sessions:readonly RetentionSession[],nowMs:number,days:number):RetentionSession[]{
 if(!Number.isFinite(nowMs)||!Number.isInteger(days)||days<=0)return [];
 return sessions.filter(session=>Number.isFinite(session.startedMs)&&nowMs-(session.startedMs as number)>=days*DAY)
  .sort((a,b)=>(a.startedMs as number)-(b.startedMs as number));
}

export async function recordingSessionDirectory(root:string,id:string):Promise<string>{
 if(!isAbsolute(root)||!validSession(id))throw new Error(i18nT('삭제할 회의 녹음 경로가 올바르지 않습니다.'));
 const base=resolve(root),directory=join(base,id);
 if(basename(directory)!==id||dirname(directory)!==base)throw new Error(i18nT('삭제할 회의 녹음 경로가 올바르지 않습니다.'));
 const info=await lstat(directory);
 if(!info.isDirectory()||info.isSymbolicLink())throw new Error(i18nT('회의 녹음 폴더가 아니거나 심볼릭 링크입니다.'));
 return directory;
}

async function audioArtifacts(directory:string):Promise<{files:string[];directories:string[]}>{
 const files:string[]=[],directories:string[]=[];
 let names:string[]=[];
 try{names=await readdir(directory);}catch{return {files,directories};}
 for(const name of names){
  if(!AUDIO_FILE.test(name))continue;
  const path=join(directory,name);
  try{const info=await lstat(path);if(info.isFile()||info.isSymbolicLink())files.push(path);}catch{/* A concurrent cleanup may already have removed it. */}
 }
 for(const [name,pattern] of [['sources',SOURCE_FILE],['queue',QUEUE_FILE]] as const){
  const child=join(directory,name);
  try{
   const info=await lstat(child);
   if(!info.isDirectory()||info.isSymbolicLink())continue;
   directories.push(child);
   for(const entry of await readdir(child)){
    if(!pattern.test(entry))continue;
    const path=join(child,entry);
    try{const info=await lstat(path);if(info.isFile()||info.isSymbolicLink())files.push(path);}catch{/* A concurrent cleanup may already have removed it. */}
   }
  }catch{/* Missing optional directory. */}
 }
 return {files,directories};
}

/** Count only audio artifacts, never meeting metadata or user notes. */
export async function recordingAudioStats(root:string,id:string):Promise<AudioStats>{
 const directory=await recordingSessionDirectory(root,id);
 const {files}=await audioArtifacts(directory);
 let bytes=0;
 for(const path of files){
  try{bytes+=(await lstat(path)).size;}catch{/* A concurrent cleanup may already have removed it. */}
 }
 return {files:files.length,bytes};
}

/**
 * Delete only audio artifacts, preserving meeting.json, transcripts, notes and AI results.
 * Symlinked subdirectories are never traversed. A supplied trash callback receives
 * each file instead of permanently unlinking it.
 */
export async function removeRecordingAudio(root:string,id:string,trash?:TrashFile):Promise<boolean>{
 const directory=await recordingSessionDirectory(root,id);
 const {files,directories}=await audioArtifacts(directory);
 let removed=false;
 for(const path of files){
  try{
   if(trash)await trash(path);
   else await rm(path,{force:false});
   removed=true;
  }catch(error){
   if(trash)throw error;
   // A concurrent cleanup may already have removed it.
  }
 }
 for(const path of directories)await rmdir(path).catch(()=>{});
 return removed;
}

/** Delete a complete UUID-named session directory, never its parent or a symlink. */
export async function removeRecordingDirectory(root:string,id:string):Promise<void>{
 await rm(await recordingSessionDirectory(root,id),{recursive:true,force:false});
}