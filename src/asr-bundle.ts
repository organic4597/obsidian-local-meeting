import {t} from './i18n';
import {clearTimeout,setTimeout} from 'node:timers';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {SupportStatus} from './support-files';

export const BUNDLE_MANIFEST_URL='https://github.com/organic4597/obsidian-local-meeting/releases/latest/download/asr-diarization-bundle.json';
export const BUNDLE_RELEASES_URL='https://github.com/organic4597/obsidian-local-meeting/releases/latest';
export const BUNDLE_COMMUNITY_MODEL_URL='https://huggingface.co/pyannote/speaker-diarization-community-1';
export const BUNDLE_HF_TOKENS_URL='https://huggingface.co/settings/tokens';
export const BUNDLE_INSTALL_LOCATION='~/Library/Application Support/obsidian-local-meeting/runtime';
const SEMVER=/^(\d+)\.(\d+)\.(\d+)$/;
const SHA256=/^[a-f0-9]{64}$/;
const ASSET_HOSTS=new Set(['github.com','objects.githubusercontent.com','release-assets.githubusercontent.com']);

export interface BundleAsset {name:string;size:number;sha256:string;url:string;}
export interface BundleModel {repo:string;revision:string;}
export interface BundleManifest {
  schemaVersion:1;
  id:'asr-diarization';
  version:string;
  pluginVersion:string;
  recipeId:string;
  asset:BundleAsset;
  updateAsset?:BundleAsset;
  diskImage?:BundleAsset;
  updateDiskImage?:BundleAsset;
  installLocation:string;
  models:{asr:BundleModel;diarization:BundleModel};
}
export type InstalledBundleMode='asr-only'|'full';
export interface InstalledBundle {version:string;pluginVersion?:string;recipeId?:string;mode?:InstalledBundleMode;}
export type BundleState='missing'|'outdated'|'incompatible'|'installed'|'unknown';
export interface BundleStatus {state:BundleState;required:string;installed?:string;manifest?:BundleManifest;}
export type BundleTransport=(url:string)=>Promise<{status:number;text:string}>;

function isObject(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function text(value:unknown):string{return typeof value==='string'?value.trim():'';}
function compareSemver(a:string,b:string){
  const ma=SEMVER.exec(a),mb=SEMVER.exec(b);
  if(!ma||!mb)return a.localeCompare(b);
  for(let i=1;i<=3;i++){const diff=Number(ma[i])-Number(mb[i]);if(diff!==0)return diff;}
  return 0;
}
function validAssetUrl(value:unknown):value is string{
  if(typeof value!=='string')return false;
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&ASSET_HOSTS.has(url.hostname)&&!url.port&&!url.username&&!url.password;
  }catch{return false;}
}
function model(value:unknown):BundleModel|null{
  if(!isObject(value))return null;
  const repo=text(value.repo),revision=text(value.revision);
  return repo&&revision?{repo,revision}:null;
}

/** Validate the release metadata before it can influence UI or links. */
export function parseBundleManifest(value:unknown):BundleManifest|null{
  if(!isObject(value)||value.schemaVersion!==1||value.id!=='asr-diarization')return null;
  const version=text(value.version),pluginVersion=text(value.pluginVersion),recipeId=text(value.recipeId);
  if(!SEMVER.test(version)||!SEMVER.test(pluginVersion)||!recipeId)return null;
  const asset=isObject(value.asset)?value.asset:{};
  const name=text(asset.name),sha256=text(asset.sha256),url=asset.url;
  if(!name||name.includes('/')||name.includes('\\')||!name.endsWith('.zip'))return null;
  if(typeof asset.size!=='number'||!Number.isSafeInteger(asset.size)||asset.size<=0)return null;
  if(!SHA256.test(sha256)||!validAssetUrl(url))return null;
  const installLocation=text(value.installLocation);
  if(!installLocation||[...installLocation].some(char=>char.charCodeAt(0)<32))return null;
  const models=isObject(value.models)?value.models:{};
  const asr=model(models.asr),diarization=model(models.diarization);
  if(!asr||!diarization)return null;
  const update=value.updateAsset;
  const updateName=`local-meeting-update-${pluginVersion}-macos-arm64.zip`;
  const updateUrl=`https://github.com/organic4597/obsidian-local-meeting/releases/download/${pluginVersion}/${updateName}`;
  const updateAsset=isObject(update)&&update.name===updateName&&update.url===updateUrl&&
    typeof update.size==='number'&&Number.isSafeInteger(update.size)&&update.size>0&&
    typeof update.sha256==='string'&&SHA256.test(update.sha256)
    ?{name:updateName,url:updateUrl,size:update.size,sha256:update.sha256}:null;
  const diskImage=(item:unknown,kind:'support'|'update'):BundleAsset|undefined=>{
    const file='local-meeting-'+kind+'-'+pluginVersion+'-macos-arm64.dmg';
    const link='https://github.com/organic4597/obsidian-local-meeting/releases/download/'+pluginVersion+'/'+file;
    if(isObject(item)&&item.name===file&&item.url===link&&typeof item.sha256==='string'&&SHA256.test(item.sha256)
      &&typeof item.size==='number'&&Number.isSafeInteger(item.size)&&item.size>0)
      return {name:file,url:link,size:item.size,sha256:item.sha256};
    return undefined;
  };
  const fullImage=diskImage(value.diskImage,'support'),updateImage=diskImage(value.updateDiskImage,'update');
  return {schemaVersion:1,id:'asr-diarization',version,pluginVersion,recipeId,...(fullImage?{diskImage:fullImage}:{}),...(updateImage?{updateDiskImage:updateImage}:{}),...(updateAsset?{updateAsset}:{}),asset:{name,size:asset.size,sha256,url},installLocation,models:{asr,diarization}};
}

/** Read the receipt written only after a complete, healthy installer run. */
export function readInstalledBundle(home:string):InstalledBundle|null{
  try{
    const raw:unknown=JSON.parse(readFileSync(join(home,'Library','Application Support','obsidian-local-meeting','runtime','installation.json'),'utf8'));
    if(!isObject(raw))return null;
    const recipe=isObject(raw.recipe)?raw.recipe:{};
    const version=text(raw.bundleVersion)||text(recipe.bundleVersion);
    const pluginVersion=text(raw.version),recipeId=text(recipe.id);
    const rawMode=text(raw.mode);
    const runtime=isObject(raw.runtime)?raw.runtime:{};
    const mode:InstalledBundleMode|undefined=rawMode==='asr-only'||rawMode==='full'
      ?rawMode
      :(text(runtime.communityPython)?'full':(text(runtime.python)?'asr-only':undefined));
    if(!version&&!pluginVersion&&!recipeId&&!mode)return null;
    return {version,...(pluginVersion?{pluginVersion}:{}),...(recipeId?{recipeId}:{}),...(mode?{mode}:{})};
  }catch{return null;}
}

export interface BundleStatusInput {
  pluginVersion:string;
  support:SupportStatus;
  runtimeMissing:readonly string[];
  installed:InstalledBundle|null;
  latest:BundleManifest|null;
}

/** Local support/runtime state always wins; release metadata only adds update information. */
export function resolveBundleStatus(input:BundleStatusInput):BundleStatus{
  const required=input.latest?.version??input.pluginVersion;
  const installed=input.support.installed??input.installed?.version??undefined;
  const manifest=input.latest??undefined;
  if(input.support.state==='missing'||input.runtimeMissing.length)return {state:'missing',required,...(installed?{installed}:{}),...(manifest?{manifest}:{})};
  if(input.support.state==='outdated')return {state:'outdated',required,...(installed?{installed}:{}),...(manifest?{manifest}:{})};
  if(input.support.state==='incompatible')return {state:'incompatible',required,...(installed?{installed}:{}),...(manifest?{manifest}:{})};
  if(input.latest&&input.installed){
    const current=input.installed;
    if(current.version){
      const comparison=compareSemver(current.version,input.latest.version);
      if(comparison!==0)return {state:comparison<0?'outdated':'incompatible',required,installed:current.version,manifest:input.latest};
      if(current.recipeId&&current.recipeId!==input.latest.recipeId)return {state:'outdated',required,installed:current.version,manifest:input.latest};
      return {state:'installed',required,installed:current.version,manifest:input.latest};
    }
    // Legacy receipts have no bundleVersion. Their recipe id still identifies
    // whether the ASR/diarization contents are current.
    if(current.recipeId&&current.recipeId!==input.latest.recipeId)return {state:'outdated',required,installed:current.recipeId,manifest:input.latest};
  }
  // A healthy install without release metadata must not be reported as missing.
  const state:BundleState=input.installed?.version&&!input.latest?'unknown':'installed';
  return {state,required,...(installed?{installed}:{}),...(manifest?{manifest}:{})};
}

export function bundleMessage(status:BundleStatus):string{
  if(status.state==='missing')return t('ASR·화자 분석 번들이 설치되지 않았거나 완료되지 않았습니다. GitHub Releases에서 번들을 내려받아 설치한 뒤 다시 연결하세요. 플러그인이 자동으로 설치하지는 않습니다.');
  if(status.state==='outdated')return t('ASR·화자 분석 번들 업데이트가 필요합니다 (현재 {installed}). 새 버전 {required}을 GitHub Releases에서 내려받아 설치하세요. 플러그인이 자동으로 설치하지는 않습니다.',{installed:status.installed??'',required:status.required});
  if(status.state==='incompatible')return t('설치된 ASR·화자 분석 번들({installed})이 현재 플러그인과 호환되지 않습니다. GitHub Releases에서 번들 {required}을 다시 설치하세요. 플러그인이 자동으로 설치하지는 않습니다.',{installed:status.installed??'',required:status.required});
  return '';
}

/** Network access is injected so tests and the plugin share one failure-safe path. */
export async function fetchBundleManifest(transport:BundleTransport,url:string=BUNDLE_MANIFEST_URL,timeoutMs=5000):Promise<BundleManifest|null>{
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{
    const timeout=new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('bundle manifest timeout')),timeoutMs);});
    const response=await Promise.race([transport(url),timeout]);
    if(response.status<200||response.status>=300)return null;
    return parseBundleManifest(JSON.parse(response.text));
  }catch{return null;}finally{if(timer)clearTimeout(timer);}
}

export function formatBytes(bytes:number):string{
  if(!Number.isFinite(bytes)||bytes<0)return '';
  if(bytes<1024)return `${bytes} B`;
  const units=['KB','MB','GB'];
  let value=bytes/1024,index=0;
  while(value>=1024&&index<units.length-1){value/=1024;index++;}
  return `${value>=10?Math.round(value):value.toFixed(1)} ${units[index]}`;
}

export type BundleInstallMode='transcription-only'|'with-speakers';
export function bundleChoiceGuidance(mode:BundleInstallMode){
  return mode==='transcription-only'
    ?t('전사 전용으로 설치: 화자 분석 없이 전사만 설치합니다. 설치 도구에서 전사 전용을 선택하세요.')
    :t('화자 포함으로 설치: 전사와 Community-1 화자 분석을 함께 설치합니다. 설치 도구에서 전사 + 화자를 선택하세요.');
}
export function bundleVersionSummary(status:BundleStatus){
  return t('설치된 번들: {installed} · 필요한 버전: {required}',{installed:status.installed||'—',required:status.required});
}
export function suggestedAsset(status:BundleStatus, installed:InstalledBundle|null){
  const release=status.manifest;
  if(status.state==='outdated' && installed?.recipeId && installed.recipeId===release?.recipeId && release.updateAsset)
    return release.updateAsset;
  return release?.asset;
}
