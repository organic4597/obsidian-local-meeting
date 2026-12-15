import {tf as i18nTf} from '../i18n';
import {t as i18nT} from '../i18n';
import type {PostprocessConcurrencyMode} from '../views/meeting-settings';

export type EffectivePostprocessPolicy='concurrent'|'defer';

export const CONCURRENT_MEMORY_THRESHOLD_BYTES=24*1024*1024*1024;

export function resolvePostprocessPolicy(mode:PostprocessConcurrencyMode,totalMemoryBytes:number):EffectivePostprocessPolicy{
  if(mode==='concurrent'||mode==='defer')return mode;
  return totalMemoryBytes>=CONCURRENT_MEMORY_THRESHOLD_BYTES?'concurrent':'defer';
}

export interface PostprocessJob {
  sessionId:string;
  directory:string;
  notePath:string;
  speakerCount?:number;
  speakerCountMode?:'maximum'|'exact';
  runRescan:boolean;
  runSummary:boolean;
}

export interface QueueSnapshot {
  active?:{job:PostprocessJob;kind:'refine'|'rescan'};
  pending:PostprocessJob[];
  pendingRescans:PostprocessJob[];
  total:number;
  label:string;
}

interface QueueHooks {
  runRefine:(job:PostprocessJob,signal:AbortSignal)=>Promise<void>;
  runRescan:(job:PostprocessJob,signal:AbortSignal)=>Promise<void>;
  policy:()=>EffectivePostprocessPolicy;
  onChange?:(snapshot:QueueSnapshot)=>void;
  onError?:(job:PostprocessJob,kind:'refine'|'rescan',error:unknown)=>void;
}

interface RunningTask {
  job:PostprocessJob;
  kind:'refine'|'rescan';
  controller:AbortController;
  preempted:boolean;
}

function movedPath(path:string,oldPath:string,newPath:string){
  if(path===oldPath)return newPath;
  if(path.startsWith(oldPath+'/'))return newPath+path.slice(oldPath.length);
  return path;
}

export class PostProcessQueue {
  private captureActive=false;
  private refineQueue:PostprocessJob[]=[];
  private rescanQueue:PostprocessJob[]=[];
  private running?:RunningTask;
  private disposed=false;
  private idleWaiters:(()=>void)[]=[];

  constructor(private hooks:QueueHooks){}

  enqueue(job:PostprocessJob){
    if(this.disposed)return;
    const copy:PostprocessJob={...job};
    if(this.running?.kind==='refine'&&this.running.job.sessionId===copy.sessionId){
      this.running.job.notePath=copy.notePath;
      this.notify();
      return;
    }
    const existing=this.refineQueue.find(item=>item.sessionId===copy.sessionId);
    if(existing){
      Object.assign(existing,copy);
      this.notify();
      return;
    }
    this.refineQueue.push(copy);
    this.notify();
    this.pump();
  }

  setCaptureActive(active:boolean){
    if(this.disposed||this.captureActive===active)return;
    this.captureActive=active;
    if(active&&this.running){
      // Always preempt idle-only rescan to prevent double 2.5GB ASR loading.
      // Preempt diarization only in memory-protective defer mode (<24GB default).
      if(this.running.kind==='rescan'||this.hooks.policy()==='defer'){
        this.running.preempted=true;
        this.running.controller.abort();
      }
    }
    this.notify();
    if(!active)this.pump();
    else this.resolveIdleIfSettled();
  }

  renameNote(oldPath:string,newPath:string){
    let changed=false;
    const update=(job:PostprocessJob)=>{
      const next=movedPath(job.notePath,oldPath,newPath);
      if(next!==job.notePath){job.notePath=next;changed=true;}
    };
    if(this.running)update(this.running.job);
    for(const job of this.refineQueue)update(job);
    for(const job of this.rescanQueue)update(job);
    if(changed)this.notify();
  }

  isSessionQueued(sessionId:string){
    return this.running?.job.sessionId===sessionId
      ||this.refineQueue.some(j=>j.sessionId===sessionId)
      ||this.rescanQueue.some(j=>j.sessionId===sessionId);
  }

  hasPendingWork(){
    return !!this.running||this.refineQueue.length>0||this.rescanQueue.length>0;
  }

  snapshot():QueueSnapshot{
    const pending=this.refineQueue.map(j=>({...j}));
    const pendingRescans=this.rescanQueue.map(j=>({...j}));
    const active=this.running?{job:{...this.running.job},kind:this.running.kind}:undefined;
    const refineTotal=pending.length+(active?.kind==='refine'?1:0);
    const rescanTotal=pendingRescans.length+(active?.kind==='rescan'?1:0);
    const total=refineTotal+rescanTotal;
    let label='';
    if(active?.kind==='refine'){
      label=pending.length>0?i18nTf`이전 회의 화자 분석 중 · 대기 ${pending.length}건`:i18nT('이전 회의 화자 분석 중');
    }else if(active?.kind==='rescan'){
      label=i18nT('이전 회의 재전사 후보 정리 중');
    }else if(refineTotal>0){
      label=i18nTf`후처리 대기 ${refineTotal}건 · 녹음 종료 후 자동 실행`;
    }else if(rescanTotal>0){
      label=i18nTf`재전사 후보 대기 ${rescanTotal}건 · 유휴 시 자동 실행`;
    }
    return {active,pending,pendingRescans,total,label};
  }

  waitForIdle():Promise<void>{
    if(this.isSettled())return Promise.resolve();
    return new Promise<void>(resolve=>{this.idleWaiters.push(resolve);});
  }

  dispose(){
    this.disposed=true;
    this.refineQueue=[];
    this.rescanQueue=[];
    if(this.running){
      this.running.preempted=false;
      this.running.controller.abort();
    }
    this.resolveIdleWaiters();
  }

  private canStartRefine(){
    return this.refineQueue.length>0&&(!this.captureActive||this.hooks.policy()==='concurrent');
  }

  private canStartRescan(){
    return !this.captureActive&&this.refineQueue.length===0&&this.rescanQueue.length>0;
  }

  private isSettled(){
    return !this.running&&!this.canStartRefine()&&!this.canStartRescan();
  }

  private pump(){
    if(this.disposed||this.running)return;
    if(this.canStartRefine()){
      const job=this.refineQueue.shift()!;
      this.startTask(job,'refine');
      return;
    }
    if(this.canStartRescan()){
      const job=this.rescanQueue.shift()!;
      this.startTask(job,'rescan');
      return;
    }
    this.resolveIdleIfSettled();
  }

  private startTask(job:PostprocessJob,kind:'refine'|'rescan'){
    const task:RunningTask={job,kind,controller:new AbortController(),preempted:false};
    this.running=task;
    this.notify();
    const runner=kind==='refine'?this.hooks.runRefine:this.hooks.runRescan;
    void Promise.resolve().then(()=>runner(job,task.controller.signal)).then(()=>{
      if(this.disposed)return;
      if(task.preempted){
        this.requeueFront(job,kind);
        return;
      }
      if(kind==='refine'&&job.runRescan&&!this.rescanQueue.some(item=>item.sessionId===job.sessionId)){
        this.rescanQueue.push({...job});
      }
    },error=>{
      if(this.disposed)return;
      if(task.preempted){
        this.requeueFront(job,kind);
        return;
      }
      this.hooks.onError?.(job,kind,error);
    }).finally(()=>{
      if(this.running===task)this.running=undefined;
      if(!this.disposed){
        this.notify();
        this.pump();
      }else{
        this.resolveIdleWaiters();
      }
    });
  }

  private requeueFront(job:PostprocessJob,kind:'refine'|'rescan'){
    const target=kind==='refine'?this.refineQueue:this.rescanQueue;
    if(!target.some(item=>item.sessionId===job.sessionId)){
      target.unshift({...job});
    }
  }

  private notify(){
    this.hooks.onChange?.(this.snapshot());
  }

  private resolveIdleIfSettled(){
    if(this.isSettled())this.resolveIdleWaiters();
  }

  private resolveIdleWaiters(){
    const waiters=this.idleWaiters;
    this.idleWaiters=[];
    for(const resolve of waiters)resolve();
  }
}
