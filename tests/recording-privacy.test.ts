import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,chmod,symlink,stat,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {migrateRecordingPrivacy} from '../src/recording-privacy';
import {normalizeRetentionDays,recordingAudioStats,removeRecordingAudio,removeRecordingDirectory,selectExpiredSessions} from '../src/recording-retention';

const day=24*60*60*1000;
test('recording privacy hardens only UUID session directories and skips symlinks',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-privacy-'));
 try{
  const id='11111111-1111-1111-1111-111111111111';
  const session=join(root,id),nested=join(session,'queue');
  await mkdir(nested,{recursive:true});await writeFile(join(session,'recording.wav'),'audio');await writeFile(join(nested,'chunk.pcm'),'chunk');
  await chmod(session,0o755);await chmod(join(session,'recording.wav'),0o644);await chmod(join(nested,'chunk.pcm'),0o644);
  const unrelated=join(root,'user-file.txt');await writeFile(unrelated,'keep');await chmod(unrelated,0o644);
  const link=join(session,'linked');await symlink(unrelated,link);
  assert.equal(await migrateRecordingPrivacy([root,root]),1);
  assert.equal((await stat(session)).mode&0o777,0o700);
  assert.equal((await stat(join(session,'recording.wav'))).mode&0o777,0o600);
  assert.equal((await stat(nested)).mode&0o777,0o700);
  assert.equal((await stat(join(nested,'chunk.pcm'))).mode&0o777,0o600);
  assert.equal((await stat(unrelated)).mode&0o777,0o644);
 }finally{await rm(root,{recursive:true,force:true});}
});
test('audio cleanup never follows a symlinked sources directory',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-audio-link-'));
 try{
  const id='11111111-1111-1111-1111-111111111111',dir=join(root,id),outside=join(root,'outside');
  await mkdir(dir);await mkdir(outside);await writeFile(join(outside,'microphone.wav'),'keep');await writeFile(join(dir,'sources.json'),'{}');await symlink(outside,join(dir,'sources'));
  assert.equal(await removeRecordingAudio(root,id),true);
  assert.equal(await readFile(join(outside,'microphone.wav'),'utf8'),'keep');
  await assert.rejects(()=>stat(join(dir,'sources.json')));
 }finally{await rm(root,{recursive:true,force:true});}
});
test('audio stats and trash callbacks cover only recording artifacts',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-audio-stats-'));
 try{
  const id='11111111-1111-1111-1111-111111111111',dir=join(root,id);
  await mkdir(join(dir,'sources'),{recursive:true});await mkdir(join(dir,'queue'));
  await writeFile(join(dir,'recording.wav'),'a');await writeFile(join(dir,'sources.json'),'{}');
  await writeFile(join(dir,'sources','microphone.wav'),'bb');await writeFile(join(dir,'sources','system.wav'),'ccc');
  await writeFile(join(dir,'queue','audio-000000000000-000000001000.pcm'),'dddd');
  await writeFile(join(dir,'meeting.json'),'{}');
  assert.deepEqual(await recordingAudioStats(root,id),{files:5,bytes:1+2+2+3+4});
  const trashed:string[]=[];
  assert.equal(await removeRecordingAudio(root,id,async path=>{trashed.push(path);}),true);
  assert.deepEqual(trashed.map(path=>path.slice(dir.length+1)).sort(),['queue/audio-000000000000-000000001000.pcm','recording.wav','sources.json','sources/microphone.wav','sources/system.wav'].sort());
  assert.equal(await readFile(join(dir,'meeting.json'),'utf8'),'{}');
 }finally{await rm(root,{recursive:true,force:true});}
});
test('retention selects only enabled expired sessions and delete rejects unsafe paths',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-retention-'));
 try{
  assert.equal(normalizeRetentionDays(0),0);assert.equal(normalizeRetentionDays('30'),30);assert.throws(()=>normalizeRetentionDays(1.5));assert.throws(()=>normalizeRetentionDays(-1));
  const now=100*day;
  const sessions=[{id:'a',directory:'/tmp/a',startedMs:now-31*day},{id:'b',directory:'/tmp/b',startedMs:now-29*day},{id:'c',directory:'/tmp/c'}];
  assert.deepEqual(selectExpiredSessions(sessions,now,30).map(s=>s.id),['a']);
  assert.deepEqual(selectExpiredSessions(sessions,now,0),[]);
  const id='11111111-1111-1111-1111-111111111111',dir=join(root,id);await mkdir(join(dir,'sources'),{recursive:true});await mkdir(join(dir,'queue'));
  await writeFile(join(dir,'recording.wav'),'x');await writeFile(join(dir,'meeting.json'),'{}');await writeFile(join(dir,'sources','microphone.wav'),'x');await writeFile(join(dir,'queue','audio-000000000000-000000001000.pcm'),'x');
  assert.equal(await removeRecordingAudio(root,id),true);
  await assert.rejects(()=>stat(join(dir,'recording.wav')));await assert.rejects(()=>stat(join(dir,'sources')));
  assert.equal(await readFile(join(dir,'meeting.json'),'utf8'),'{}');
  await assert.rejects(()=>removeRecordingDirectory(root,'other-id'));
  await removeRecordingDirectory(root,id);
  await assert.rejects(()=>stat(dir));
 }finally{await rm(root,{recursive:true,force:true});}
});
