import {t as i18nT} from './i18n';
import {Locale,getLocale,tLocale} from './i18n';
import {jsonObject,isObject} from './json-value';
import {accessSync,constants,readFileSync,statSync} from 'node:fs';
import {readFile,readdir,rename,unlink} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {dirname,isAbsolute,join,basename} from 'node:path';
import {atomicJson} from './session-registry';

export const RUNTIME_KEYS=['python','model','communityPython','communityModel','alignerModel'] as const;
export type RuntimeKey=typeof RUNTIME_KEYS[number];
export type LocalRuntime=Record<RuntimeKey,string>;
export function runtimeLabels(locale:Locale=getLocale()):Record<RuntimeKey,string>{return {python:tLocale(locale,'음성 인식 실행 환경'),model:tLocale(locale,'음성 인식 모델'),communityPython:tLocale(locale,'화자 분석 실행 환경'),communityModel:tLocale(locale,'화자 분석 모델'),alignerModel:tLocale(locale,'대사 시간 정렬 모델')};}
const SUPPORTED_ASR_TYPES=new Set(['cohere_asr_v2','qwen3_asr']);
const file=(path:string)=>{try{return statSync(path).isFile();}catch{return false;}};
function readModelType(path:unknown):string{
 if(typeof path!=='string'||!isAbsolute(path))return '';
 try{const config=jsonObject(readFileSync(join(path,'config.json'),'utf8'));return typeof config.model_type==='string'?config.model_type:'';}catch{return '';}
}
export function modelHasNativeAlignment(path:unknown):boolean{
 return validRuntimePath('model',path)&&readModelType(path)==='cohere_asr_v2';
}
export function validRuntimePath(key:RuntimeKey,path:unknown):path is string {
 if(typeof path!=='string'||!isAbsolute(path))return false;
 if(key==='python'||key==='communityPython')try{accessSync(path,constants.X_OK);return file(path);}catch{return false;}
 if(key==='communityModel')return ['config.yaml','segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz'].every(name=>file(join(path,name)));
 try{
  const config=jsonObject(readFileSync(join(path,'config.json'),'utf8'));
  if(key==='model'&&(typeof config.model_type!=='string'||!SUPPORTED_ASR_TYPES.has(config.model_type)))return false;
  if(!file(join(path,'tokenizer_config.json')))return false;
  if(file(join(path,'model.safetensors')))return true;
  const index=jsonObject(readFileSync(join(path,'model.safetensors.index.json'),'utf8'));
  const shards=Object.values(isObject(index.weight_map)?index.weight_map:{});
  return !!shards.length&&shards.every(name=>typeof name==='string'&&basename(name)===name&&file(join(path,name)));
 }catch{return false;}
}
export interface RuntimeRequirementOptions {diarizationEnabled?:boolean;}
export function requiredRuntimeKeys(runtime:Partial<LocalRuntime>,options?:RuntimeRequirementOptions):RuntimeKey[]{
 if(options?.diarizationEnabled===false)return ['python','model'];
 return modelHasNativeAlignment(runtime.model)?['python','model','communityPython','communityModel']:[...RUNTIME_KEYS];
}
export function missingRuntime(runtime:Partial<LocalRuntime>,options?:RuntimeRequirementOptions){return requiredRuntimeKeys(runtime,options).filter(key=>!validRuntimePath(key,runtime[key]));}
async function readConfig(path:string):Promise<Partial<LocalRuntime>>{try{const value=jsonObject(await readFile(path,'utf8'));return Object.fromEntries(RUNTIME_KEYS.filter(key=>typeof value[key]==='string').map(key=>[key,value[key]]));}catch{return {};}}

/** Local files only. Retain usable explicit paths; recover missing paths from installation manifests. */
export async function discoverRuntime(current:Partial<LocalRuntime>,pluginDirectory:string,home:string,options?:RuntimeRequirementOptions){
 const managed=join(home,'Library','Application Support','obsidian-local-meeting','runtime');
 const sharedFile=join(managed,'local-runtime.json');
 const sources=[current,await readConfig(join(pluginDirectory,'local-runtime.json')),await readConfig(sharedFile)];
 const bases=new Set([managed,pluginDirectory]);
 for(const source of sources){
  for(const key of ['python','communityPython'] as const){const path=source[key];if(typeof path==='string'&&isAbsolute(path)&&basename(dirname(path))==='bin')bases.add(dirname(dirname(dirname(path))));}
  for(const key of ['model','alignerModel'] as const){const path=source[key];if(typeof path==='string'&&isAbsolute(path)&&basename(dirname(path))==='models')bases.add(dirname(dirname(path)));}
 }
 for(const base of bases){
  sources.push({python:join(base,'.venv/bin/python'),communityPython:join(base,'.venv-community/bin/python'),model:join(base,'models/cohere-transcribe-2.0-8bit'),communityModel:join(base,'models/community-1'),alignerModel:join(base,'models/forced-aligner')});
  sources.push({model:join(base,'models/qwen3-asr-1.7b-ko-8bit')});
 }
 // The gate-protected Community model may already be in the standard HF cache.
 const cache=join(home,'.cache/huggingface/hub/models--pyannote--speaker-diarization-community-1');
 try{const revision=(await readFile(join(cache,'refs/main'),'utf8')).trim();if(/^[a-f0-9]{40}$/.test(revision))sources.push({communityModel:join(cache,'snapshots',revision)});}catch{/* Missing optional metadata is handled by the caller. */}
 try{for(const revision of (await readdir(join(cache,'snapshots'))).filter(name=>/^[a-f0-9]{40}$/.test(name)).sort())sources.push({communityModel:join(cache,'snapshots',revision)});}catch{/* Missing optional metadata is handled by the caller. */}
 const runtime:Partial<LocalRuntime>={};
 for(const key of RUNTIME_KEYS){const candidate=sources.map(source=>source[key]).find(path=>validRuntimePath(key,path));if(candidate)runtime[key]=candidate;}
 return {runtime,missing:missingRuntime(runtime,options),sharedFile,managed};
}
export async function rememberRuntime(path:string,runtime:Partial<LocalRuntime>,options?:RuntimeRequirementOptions){
 if(missingRuntime(runtime,options).length)throw new Error(i18nT('준비되지 않은 실행 환경은 저장하지 않습니다.'));
 const prior=await readConfig(path);
 const normalized:Record<string,string>=Object.fromEntries(RUNTIME_KEYS.map(key=>[key,validRuntimePath(key,runtime[key])?runtime[key]:'']));
 if(RUNTIME_KEYS.every(key=>(prior[key]??'')===normalized[key]))return;
 const staging=path+'.'+randomUUID();
 try{await atomicJson(staging,{schemaVersion:1,...normalized});await rename(staging,path);}finally{await unlink(staging).catch(()=>{});await unlink(staging+'.tmp').catch(()=>{});}
}
