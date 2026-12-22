import {lstat,readdir,rm,rmdir} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {t as i18nT} from './i18n';
import {validSession} from './summary-playback';

export interface RetentionSession {id:string;directory:string;startedMs?:number;}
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

async function removeMatchedFiles(directory:string,pattern:RegExp):Promise<boolean>{
 let names:string[];
 try{names=await readdir(directory);}catch{return false;}
 let removed=false;
 for(const name of names){
  if(!pattern.test(name))continue;
  const path=join(directory,name);
  try{const info=await lstat(path);if(info.isDirectory()&&!info.isSymbolicLink())continue;await rm(path,{force:false});removed=true;}catch{/* A concurrent cleanup may already have removed it. */}
 }
 return removed;
}

/**
 * Delete only audio artifacts, preserving meeting.json, transcripts, notes and AI results.
 * Symlinked subdirectories are never traversed.
 */
export async function removeRecordingAudio(root:string,id:string):Promise<boolean>{
 const directory=await recordingSessionDirectory(root,id);
 let removed=await removeMatchedFiles(directory,AUDIO_FILE);
 const sources=join(directory,'sources');
 try{
  const info=await lstat(sources);
  if(info.isDirectory()&&!info.isSymbolicLink()){
   if(await removeMatchedFiles(sources,SOURCE_FILE))removed=true;
   await rmdir(sources).catch(()=>{});
  }
 }catch{/* Missing optional source audio. */}
 const queue=join(directory,'queue');
 try{
  const info=await lstat(queue);
  if(info.isDirectory()&&!info.isSymbolicLink()){
   if(await removeMatchedFiles(queue,QUEUE_FILE))removed=true;
   await rmdir(queue).catch(()=>{});
  }
 }catch{/* Missing optional queue audio. */}
 return removed;
}

/** Delete a complete UUID-named session directory, never its parent or a symlink. */
export async function removeRecordingDirectory(root:string,id:string):Promise<void>{
 await rm(await recordingSessionDirectory(root,id),{recursive:true,force:false});
}