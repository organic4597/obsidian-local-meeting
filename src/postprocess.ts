import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {jsonObject} from './json-value';
import {readFile,open,unlink,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {atomicJson} from './session-registry';
export type StageStatus='running'|'succeeded'|'failed'|'waiting_input';
export type StageDisplayKind='running'|'queued'|'interrupted'|'succeeded'|'failed'|'waiting_input'|'legacy'|'pending';
export interface StageState {inputKey:string;status:StageStatus;message?:string;artifact?:string;updated:string;cached?:boolean;}
export interface StageDisplay {kind:StageDisplayKind;label:string;canContinue:boolean;}
export interface StageRuntimeContext {activeStages:ReadonlySet<string>;queuedStages:ReadonlySet<string>;hasLegacyPass?:boolean;}
export interface StageSummary {tone:'running'|'queued'|'interrupted'|'waiting_input'|'idle';text:string;}
export function summarizeStageDisplays(rows:ReadonlyArray<{label:string;display:StageDisplay}>):StageSummary{
 const running=rows.filter(r=>r.display.kind==='running').map(r=>r.label);
 if(running.length)return {tone:'running',text:i18nTf`현재 실행 중: ${running.join(' · ')}`};
 if(rows.some(r=>r.display.kind==='queued'))return {tone:'queued',text:i18nT('백그라운드 처리가 예약돼 있습니다. 현재 녹음이 끝나면 자동으로 이어집니다.')};
 if(rows.some(r=>r.display.kind==='interrupted'||r.display.kind==='failed'))return {tone:'interrupted',text:i18nT('처리가 중단되었거나 실패했습니다. 아래 단계부터 이어서 처리할 수 있습니다.')};
 const waiting=rows.filter(r=>r.display.kind==='waiting_input').map(r=>r.label);
 if(waiting.length)return {tone:'waiting_input',text:i18nTf`확인이 필요하거나 남은 단계가 있습니다: ${waiting.join(' · ')}. 아래 단계에서 이어서 처리할 수 있습니다.`};
 return {tone:'idle',text:i18nT('중단되거나 실패한 단계부터 계속할 수 있습니다. 완료된 결과는 확인 후 재사용합니다.')};
}
export function resolveStageDisplay(stageId:string,state:StageState|undefined,context:StageRuntimeContext):StageDisplay{
 if(context.activeStages.has(stageId))return {kind:'running',label:i18nT('실행 중'),canContinue:false};
 if(context.queuedStages.has(stageId)&&state?.status!=='succeeded')return {kind:'queued',label:i18nT('대기 중 · 백그라운드 예약'),canContinue:false};
 if(state){
  if(state.status==='running')return {kind:'interrupted',label:i18nT('중단됨'),canContinue:true};
  if(state.status==='succeeded')return {kind:'succeeded',label:state.cached?i18nT('완료 · 저장 결과 재사용'):i18nT('완료'),canContinue:false};
  if(state.status==='failed')return {kind:'failed',label:i18nT('실패'),canContinue:true};
  if(state.status==='waiting_input')return {kind:'waiting_input',label:i18nT('확인 필요'),canContinue:true};
 }
 if(context.hasLegacyPass)return {kind:'legacy',label:i18nT('이전 기록'),canContinue:false};
 return {kind:'pending',label:i18nT('대기'),canContinue:false};
}
export class PostprocessLedger {
 private chain:Promise<unknown>=Promise.resolve();
 private active=new Set<string>();
 constructor(private directory:string,private onChange?:()=>void){}
 activeStages():string[]{return [...this.active];}
 async read():Promise<{schemaVersion:1;stages:Record<string,StageState>;publish?:{key:string;note:string;bodyHash:string;created:boolean}}>{
  let failure:unknown;for(const name of ['postprocess-v1.json','postprocess-v1.json.bak'])try{const d=JSON.parse(await readFile(join(this.directory,name),'utf8')) as Awaited<ReturnType<PostprocessLedger['read']>>;if(d.schemaVersion!==1||!d.stages||typeof d.stages!=='object')throw new Error(i18nT('후처리 상태 형식이 다릅니다.'));return d;}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')failure??=e;}
  if(failure)throw failure instanceof Error?failure:new Error(typeof failure==='string'?failure:i18nT('후처리 상태를 읽을 수 없습니다.'));return {schemaVersion:1,stages:{}};
 }
 async update(fn:(d:Awaited<ReturnType<PostprocessLedger['read']>>)=>void){const work=this.chain.then(async()=>{const d=await this.read();fn(d);d.schemaVersion=1;await atomicJson(join(this.directory,'postprocess-v1.json.bak'),await this.read());await atomicJson(join(this.directory,'postprocess-v1.json'),d);});this.chain=work.catch(()=>{});await work;}
 async mark(stage:string,state:Omit<StageState,'updated'>){await this.update(d=>{d.stages[stage]={...state,updated:new Date().toISOString()};});this.onChange?.();}
 async track<T>(stage:string,input:unknown,work:()=>Promise<T>){const inputKey=stageKey(input);this.active.add(stage);this.onChange?.();try{await this.mark(stage,{inputKey,status:'running'});const result=await work();await this.mark(stage,{inputKey,status:'succeeded'});return result;}catch(e){await this.mark(stage,{inputKey,status:'failed',message:String(e)});throw e;}finally{this.active.delete(stage);this.onChange?.();}}
 async lock<T>(work:()=>Promise<T>){await mkdir(this.directory,{recursive:true});const path=join(this.directory,'.postprocess-app.lock'),token=randomUUID();let acquired=false;for(let i=0;i<2;i++){try{const f=await open(path,'wx',0o600);await f.writeFile(JSON.stringify({pid:process.pid,token}));await f.close();acquired=true;break;}catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;const old=JSON.parse(await readFile(path,'utf8')) as {pid:number;token:string};try{process.kill(old.pid,0);throw new Error(i18nT('이 회의의 다른 문서 반영 작업이 실행 중입니다.'));}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH'){await unlink(path);continue;}throw error;}}}if(!acquired)throw new Error(i18nT('후처리 잠금을 확인해 주세요.'));try{return await work();}finally{try{if(jsonObject(await readFile(path,'utf8')).token===token)await unlink(path);}catch{/* Missing optional metadata is handled by the caller. */}}}
}
export const stageKey=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
