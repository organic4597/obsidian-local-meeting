import {tf as i18nTf} from '../i18n';
import {t as i18nT} from '../i18n';
import {ChildProcess,ChildProcessWithoutNullStreams,spawn} from 'node:child_process';
import {setTimeout,clearTimeout} from 'node:timers';

export interface RunProcessOptions {
  command:string;
  args:string[];
  env?:NodeJS.ProcessEnv;
  stdin?:string;
  timeoutMs:number;
  maxStdoutBytes?:number;
  maxStderrBytes?:number;
  killGraceMs?:number;
  timeoutMessage?:string;
  overflowMessage?:string;
}

export interface RunProcessResult {
  code:number|null;
  signal:NodeJS.Signals|null;
  stdout:string;
  stderr:string;
}

export function terminateProcess(child:ChildProcess,graceMs=3000):void {
  if(child.exitCode!==null||child.signalCode!==null)return;
  try{child.stdin?.end();}catch{/* Pipe may already be closed. */}
  try{child.kill('SIGTERM');}catch{/* Process may have already exited. */}
  const timer=setTimeout(()=>{
    if(child.exitCode===null&&child.signalCode===null){
      try{child.kill('SIGKILL');}catch{/* Process exited during grace period. */}
    }
  },graceMs);
  timer.unref();
  child.once('close',()=>clearTimeout(timer));
}

export class ProcessSupervisor {
  private active=new Set<ChildProcess>();

  get activeCount(){return this.active.size;}

  track<T extends ChildProcess>(child:T):T{
    this.active.add(child);
    const release=()=>{this.active.delete(child);};
    child.once('close',release);
    child.once('error',release);
    return child;
  }

  spawn(command:string,args:string[],env?:NodeJS.ProcessEnv):ChildProcessWithoutNullStreams{
    const child=spawn(command,args,{shell:false,stdio:'pipe',...(env?{env}:{})});
    return this.track(child);
  }

  run(options:RunProcessOptions):Promise<RunProcessResult>{
    const maxStdout=options.maxStdoutBytes??8_000_000;
    const maxStderr=options.maxStderrBytes??4_000;
    const graceMs=options.killGraceMs??3000;
    return new Promise<RunProcessResult>((resolve,reject)=>{
      const child=this.spawn(options.command,options.args,options.env);
      let stdout='',stdoutBytes=0,settled=false;
      let diagnostics=Buffer.alloc(0);
      const finish=(error?:Error,result?:RunProcessResult)=>{
        if(settled)return;
        settled=true;
        clearTimeout(timer);
        if(error)reject(error);
        else resolve(result!);
      };
      const timer=setTimeout(()=>{
        terminateProcess(child,graceMs);
        finish(new Error(options.timeoutMessage??i18nTf`하위 프로세스 시간이 초과됐습니다 (${options.timeoutMs}ms).`));
      },options.timeoutMs);
      timer.unref();

      child.on('error',error=>finish(error));
      child.stdin.on('error',error=>{
        if((error as NodeJS.ErrnoException).code!=='EPIPE')finish(error);
      });
      child.stdout.setEncoding('utf8');
      child.stdout.on('data',(chunk:string)=>{
        if(settled)return;
        stdoutBytes+=Buffer.byteLength(chunk);
        if(stdoutBytes>maxStdout){
          terminateProcess(child,graceMs);
          finish(new Error(options.overflowMessage??i18nT('하위 프로세스 출력이 너무 큽니다.')));
          return;
        }
        stdout+=chunk;
      });
      child.stderr.on('data',(chunk:Buffer)=>{
        if(settled||maxStderr<=0)return;
        // Keep the raw tail until close so a character can span multiple writes.
        diagnostics=Buffer.concat([diagnostics,chunk.subarray(-maxStderr)]).subarray(-maxStderr);
      });
      child.on('close',(code,signal)=>{
        // The byte limit may have cut through the first character in the tail.
        let start=0;
        while(start<diagnostics.length&&(diagnostics[start]!&0xc0)===0x80)start++;
        const stderr=diagnostics.toString('utf8',start);
        finish(undefined,{code,signal,stdout,stderr});
      });

      if(options.stdin!==undefined)child.stdin.end(options.stdin);
      else child.stdin.end();
    });
  }

  disposeAll(graceMs=2000):void {
    for(const child of [...this.active])terminateProcess(child,graceMs);
  }
}

export const processSupervisor=new ProcessSupervisor();
