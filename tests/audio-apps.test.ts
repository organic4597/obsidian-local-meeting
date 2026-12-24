import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAudioOptions} from '../src/audio-apps';

test('normalizes app groups and removes duplicate or invalid pids',()=>{
  const result=normalizeAudioOptions([
    {id:'chrome',name:'Google Chrome',bundleId:'com.google.Chrome',appPid:100,pids:[101,101,102],windows:[{title:'Meet'}]},
    {name:'Discord',pids:[202],windows:[]},
    {name:'bad',pids:[0,-1,'3']},
    null,
  ]);
  assert.deepEqual(result.map(o=>({id:o.id,name:o.name,pids:o.pids,windows:o.windows.map(w=>w.title)})),[
    {id:'chrome',name:'Google Chrome',pids:[101,102],windows:['Meet']},
    {id:'app:202',name:'Discord',pids:[202],windows:[]},
  ]);
  assert.equal(result[0]!.bundleId,'com.google.Chrome');
  assert.equal(result[0]!.appPid,100);
});

test('caps app, window and path sizes and tolerates missing optional fields',()=>{
  const result=normalizeAudioOptions(Array.from({length:150},(_,i)=>({name:`App ${i}`,pids:[i+1],windows:Array.from({length:20},(_,j)=>({title:`W${j}`}))})));
  assert.equal(result.length,100);
  assert.equal(result[0]!.windows.length,8);
});

test('uses bundle id fallback and ignores non-object or oversized fields',()=>{
  const long='x'.repeat(5000);
  const result=normalizeAudioOptions([
    'not-an-object',
    {name:'Browser',bundleId:'com.example.Browser',iconPath:'/tmp/'+long,pids:[1,2,3],appPid:-5,windows:[{title:long,thumbnailPath:'/tmp/'+long},{title:''},null]},
    {name:'No Pids',pids:[]},
    {name:'Huge Pids',pids:Array.from({length:80},(_,i)=>i+1)},
  ]);
  assert.equal(result.length,2);
  assert.equal(result[0]!.id,'app:com.example.Browser');
  assert.equal(result[0]!.name,'Browser');
  assert.equal(result[0]!.iconPath!.length,2000);
  assert.equal(result[0]!.appPid,undefined);
  assert.equal(result[0]!.windows.length,1);
  assert.equal(result[0]!.windows[0]!.title.length,300);
  assert.equal(result[0]!.windows[0]!.thumbnailPath!.length,2000);
  assert.equal(result[1]!.pids.length,64);
  assert.equal(result[1]!.id,`app:${Array.from({length:64},(_,i)=>i+1).join('.')}`);
});

test('normalizes audio list objects with permission flags and keeps legacy arrays',async()=>{
  const {normalizeAudioList}=await import('../src/audio-apps');
  const current=normalizeAudioList({
    apps:[{name:'Google Chrome',bundleId:'com.google.Chrome',pids:[10]}],
    screenCaptureAllowed:false,
    audioCaptureAllowed:true,
    microphoneAllowed:true,
  });
  assert.equal(current.apps[0]!.name,'Google Chrome');
  assert.deepEqual(current.permissions,{screenCaptureAllowed:false,audioCaptureAllowed:true,microphoneAllowed:true});
  const legacy=normalizeAudioList([{name:'Discord',pids:[20]}]);
  assert.equal(legacy.apps[0]!.name,'Discord');
  assert.equal(legacy.permissions,null);
  assert.deepEqual(normalizeAudioList('bad'),{apps:[],permissions:null});
});
