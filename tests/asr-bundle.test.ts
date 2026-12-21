import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {SupportStatus} from '../src/support-files';
import {BundleManifest,bundleMessage,fetchBundleManifest,formatBytes,parseBundleManifest,readInstalledBundle,resolveBundleStatus,suggestedAsset} from '../src/asr-bundle';

const manifest:BundleManifest={
  schemaVersion:1,
  id:'asr-diarization',
  version:'1.0.0',
  pluginVersion:'0.22.0',
  recipeId:'macos-arm64-py311-transcribe2-community1-r1',
  asset:{
    name:'local-meeting-support-0.22.0-macos-arm64.zip',
    size:12345,
    sha256:'a'.repeat(64),
    url:'https://github.com/organic4597/obsidian-local-meeting/releases/download/0.22.0/local-meeting-support-0.22.0-macos-arm64.zip',
  },
  installLocation:'~/Library/Application Support/obsidian-local-meeting/runtime',
  models:{
    asr:{repo:'mlx-community/cohere-transcribe-2.0-8bit',revision:'a'.repeat(40)},
    diarization:{repo:'pyannote/speaker-diarization-community-1',revision:'b'.repeat(40)},
  },
};
const ok:SupportStatus={state:'ok',required:'0.22.0'};
const base={pluginVersion:'0.22.0',support:ok,runtimeMissing:[] as string[],installed:null,latest:null};

test('manifest validation accepts the published shape and rejects unsafe or malformed values',()=>{
  assert.deepEqual(parseBundleManifest(manifest),manifest);
  for(const mutate of [
    (value:any)=>value.schemaVersion=2,
    (value:any)=>value.id='other',
    (value:any)=>value.version='1.0',
    (value:any)=>delete value.recipeId,
    (value:any)=>value.asset.size=0,
    (value:any)=>value.asset.sha256='A'.repeat(64),
    (value:any)=>value.asset.name='../bundle.zip',
    (value:any)=>value.asset.url='http://github.com/organic4597/obsidian-local-meeting/releases/download/0.22.0/bundle.zip',
    (value:any)=>value.asset.url='https://evil.example/bundle.zip',
    (value:any)=>value.installLocation='',
    (value:any)=>delete value.models.diarization.revision,
  ]){
    const value=JSON.parse(JSON.stringify(manifest));
    mutate(value);
    assert.equal(parseBundleManifest(value),null);
  }
});

test('installed bundle receipt is read without trusting malformed or missing files',async()=>{
  const root=await mkdtemp(join(tmpdir(),'lm-bundle-'));
  try{
    assert.equal(readInstalledBundle(root),null);
    const runtime=join(root,'Library/Application Support/obsidian-local-meeting/runtime');
    await mkdir(runtime,{recursive:true});
    const file=join(runtime,'installation.json');
    await writeFile(file,'not json');
    assert.equal(readInstalledBundle(root),null);
    await writeFile(file,JSON.stringify({schemaVersion:1,version:'0.21.1',recipe:{id:'legacy'}}));
    assert.deepEqual(readInstalledBundle(root),{version:'',pluginVersion:'0.21.1',recipeId:'legacy'});
    await writeFile(file,JSON.stringify({schemaVersion:1,version:'0.22.0',recipe:{bundleVersion:'1.0.0'}}));
    assert.deepEqual(readInstalledBundle(root),{version:'1.0.0',pluginVersion:'0.22.0'});
    await writeFile(file,JSON.stringify({schemaVersion:1,version:'0.22.0',bundleVersion:'1.1.0',recipe:{bundleVersion:'1.0.0'}}));
    assert.deepEqual(readInstalledBundle(root),{version:'1.1.0',pluginVersion:'0.22.0'});
  }finally{await rm(root,{recursive:true,force:true});}
});

test('bundle state distinguishes missing, outdated, incompatible, installed, and unreachable release',()=>{
  assert.equal(resolveBundleStatus({...base,support:{state:'missing',required:'0.22.0'}}).state,'missing');
  assert.equal(resolveBundleStatus({...base,runtimeMissing:['model']}).state,'missing');
  assert.deepEqual(resolveBundleStatus({...base,support:{state:'outdated',required:'0.22.0',installed:'0.20.1'}}),{state:'outdated',required:'0.22.0',installed:'0.20.1'});
  assert.equal(resolveBundleStatus({...base,support:{state:'incompatible',required:'0.22.0',installed:'0.23.0'}}).state,'incompatible');
  assert.equal(resolveBundleStatus({...base,latest:manifest}).state,'installed','a healthy legacy install must not be forced to reinstall');
  assert.equal(resolveBundleStatus({...base,installed:{version:'',pluginVersion:'0.21.1',recipeId:manifest.recipeId},latest:manifest}).state,'installed');
  assert.equal(resolveBundleStatus({...base,installed:{version:'',pluginVersion:'0.21.1',recipeId:'old-recipe'},latest:manifest}).state,'outdated');
  assert.equal(resolveBundleStatus({...base,installed:{version:'1.0.0',pluginVersion:'0.22.0'},latest:{...manifest,version:'1.1.0'}}).state,'outdated');
  assert.equal(resolveBundleStatus({...base,installed:{version:'2.0.0',pluginVersion:'0.22.0'},latest:manifest}).state,'incompatible');
  assert.equal(resolveBundleStatus({...base,installed:{version:'1.0.0',pluginVersion:'0.22.0'},latest:manifest}).state,'installed');
  assert.equal(resolveBundleStatus({...base,installed:{version:'1.0.0',pluginVersion:'0.22.0'},latest:null}).state,'unknown','a healthy install with an unreachable release is not a missing install');
  assert.equal(resolveBundleStatus({...base,installed:null,latest:null}).state,'installed');
});

test('bundle messages explain manual installation and updates',()=>{
  for(const state of ['missing','outdated','incompatible'] as const){
    const message=bundleMessage({state,required:'1.0.0',installed:'0.9.0'});
    assert.match(message,/GitHub/);
    assert.match(message,/자동으로 설치하지는 않습니다/);
  }
  assert.equal(bundleMessage({state:'installed',required:'1.0.0'}),'');
  assert.equal(bundleMessage({state:'unknown',required:'1.0.0'}),'');
});

test('release manifest fetch handles success, HTTP errors, invalid payloads, rejection, and timeout',async()=>{
  assert.deepEqual(await fetchBundleManifest(async()=>({status:200,text:JSON.stringify(manifest)})),manifest);
  assert.equal(await fetchBundleManifest(async()=>({status:404,text:'missing'})),null);
  assert.equal(await fetchBundleManifest(async()=>({status:200,text:'not json'})),null);
  assert.equal(await fetchBundleManifest(async()=>{throw new Error('offline');}),null);
  const started=Date.now();
  assert.equal(await fetchBundleManifest(()=>new Promise(()=>{}),undefined,5),null);
  assert.ok(Date.now()-started<1000);
});

test('bundle size formatting is compact and safe',()=>{
  assert.equal(formatBytes(12345),'12 KB');
  assert.equal(formatBytes(5*1024*1024),'5.0 MB');
  assert.equal(formatBytes(-1),'');
});
test('recommend the small patch only for compatible existing environments',()=>{
  const asset={...manifest.asset,name:manifest.asset.name.replace('support','update'),url:manifest.asset.url.replace('support','update')};
  const release=parseBundleManifest({...manifest,updateAsset:asset});
  assert.ok(release);
  const existing={recipeId:manifest.recipeId,version:'0.9.0'};
  const status={required:manifest.version,manifest:release,state:'outdated'} as const;
  assert.deepEqual(suggestedAsset(status,existing),asset);
  assert.deepEqual(suggestedAsset(status,null),manifest.asset);
  assert.deepEqual(suggestedAsset({...status,state:'missing'},existing),manifest.asset);
  assert.deepEqual(suggestedAsset(status,{...existing,recipeId:'other'}),manifest.asset);
  assert.equal(parseBundleManifest({...manifest,updateAsset:{...asset,url:'https://example.org/update'}})?.updateAsset,undefined);
});

test('bundle install guidance explains transcription-only vs speaker choice and current versions',async()=>{
 const {bundleChoiceGuidance,bundleVersionSummary}=await import('../src/asr-bundle');
 assert.match(bundleChoiceGuidance('transcription-only'),/화자 분석 없이/);
 assert.match(bundleChoiceGuidance('with-speakers'),/Community-1/);
 assert.match(bundleVersionSummary({state:'outdated',required:'1.1.0',installed:'1.0.0'}),/1\.0\.0.*1\.1\.0/);
 assert.match(bundleVersionSummary({state:'missing',required:'1.1.0'}),/1\.1\.0/);
});

test('readInstalledBundle reads explicit mode and infers legacy mode from runtime',async()=>{
 const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const home=mkdtempSync(join(tmpdir(),'lm-receipt-'));
 try{
  const dir=join(home,'Library','Application Support','obsidian-local-meeting','runtime');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'installation.json'),JSON.stringify({version:'0.23.0',mode:'asr-only',recipe:{bundleVersion:'1.1.0',id:'r1'},runtime:{python:'/p'}}));
  assert.equal(readInstalledBundle(home)?.mode,'asr-only');
  writeFileSync(join(dir,'installation.json'),JSON.stringify({version:'0.23.0',recipe:{bundleVersion:'1.1.0',id:'r1'},runtime:{python:'/p',communityPython:'/c'}}));
  assert.equal(readInstalledBundle(home)?.mode,'full');
  writeFileSync(join(dir,'installation.json'),JSON.stringify({version:'0.23.0',recipe:{bundleVersion:'1.1.0',id:'r1'},runtime:{python:'/p',communityPython:''}}));
  assert.equal(readInstalledBundle(home)?.mode,'asr-only');
 }finally{rmSync(home,{recursive:true,force:true});}
});

test('disk images are version-pinned optional assets and invalid ones leave the ZIP usable',()=>{
 const diskImage={...manifest.asset,name:manifest.asset.name.replace('.zip','.dmg'),url:manifest.asset.url.replace('.zip','.dmg')};
 assert.deepEqual(parseBundleManifest({...manifest,diskImage})?.diskImage,diskImage);
 assert.equal(parseBundleManifest({...manifest,diskImage:{...diskImage,url:'https://example.org/a.dmg'}})?.diskImage,undefined);
 assert.deepEqual(parseBundleManifest({...manifest,diskImage:{...diskImage,sha256:'bad'}})?.asset,manifest.asset);
});
