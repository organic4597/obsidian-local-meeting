import {chmod,lstat,readdir} from 'node:fs/promises';
import {basename,join,resolve} from 'node:path';
import {validSession} from './summary-playback';

const DIR_MODE=0o700,FILE_MODE=0o600;

async function secureTree(directory:string):Promise<boolean>{
 let info;try{info=await lstat(directory);}catch{return false;}
 if(!info.isDirectory()||info.isSymbolicLink())return false;
 await chmod(directory,DIR_MODE).catch(()=>{});
 let entries;try{entries=await readdir(directory,{withFileTypes:true});}catch{return true;}
 for(const entry of entries){
  const path=join(directory,entry.name);
  try{
   const child=await lstat(path);
   if(child.isSymbolicLink())continue;
   if(child.isDirectory())await secureTree(path);
   else if(child.isFile())await chmod(path,FILE_MODE).catch(()=>{});
  }catch{/* A file may disappear while privacy hardening runs. */}
 }
 return true;
}

async function isSessionDirectory(directory:string):Promise<boolean>{
 for(const marker of ['meeting.json','recording.wav','pipeline.json','note-preparation.json']){
  try{const info=await lstat(join(directory,marker));if(info.isFile()&&!info.isSymbolicLink())return true;}catch{/* Keep checking the other markers. */}
 }
 return false;
}

/** Harden only UUID-named recording sessions, never unrelated files in a user-selected folder. */
export async function migrateRecordingPrivacy(roots:readonly string[]):Promise<number>{
 let count=0;const seen=new Set<string>();
 for(const rawRoot of roots){
  if(!rawRoot)continue;
  const root=resolve(rawRoot);
  if(seen.has(root))continue;seen.add(root);
  let info;try{info=await lstat(root);}catch{continue;}
  if(!info.isDirectory()||info.isSymbolicLink())continue;
  if(validSession(basename(root))){if(await isSessionDirectory(root)&&await secureTree(root))count++;continue;}
  let entries;try{entries=await readdir(root,{withFileTypes:true});}catch{continue;}
  for(const entry of entries){
   if(!entry.isDirectory()||entry.isSymbolicLink()||!validSession(entry.name))continue;
   const directory=join(root,entry.name);
   if(await isSessionDirectory(directory)&&await secureTree(directory))count++;
  }
 }
 return count;
}
