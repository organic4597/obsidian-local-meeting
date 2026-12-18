import {warmAddress} from './warm-asr';
import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {ChildProcessWithoutNullStreams} from 'node:child_process';
import {createInterface} from 'node:readline';
import {parseEvent,WorkerEvent} from './model';
import {processSupervisor,terminateProcess} from './ipc/process-supervisor';
export class WorkerBridge {
  private child?:ChildProcessWithoutNullStreams;
  private aborted=false;
  constructor(private event:(event:WorkerEvent)=>void,private exit:(code?:number|null)=>void) {}
  start(python:string,script:string,model:string,directory:string,resume:boolean,device:string,inputWav?:string,legacyResume=false,refineOnly=false,community?:{python:string;model:string;aligner:string;count?:number;mode?:string},systemAudio?:{helper:string;pids?:number[];pid?:number;watchAppPid?:number},retryStage?:string,captureOnly=false,language='ko',localeDirs:string[]=[]) {
    if(this.child) throw new Error(i18nT('이미 실행 중입니다.'));
    this.aborted=false;
    const args=['-u',script,'--model',model,'--session',directory,'--language',language];
    for(const dir of localeDirs)args.push('--locale-dir',dir);
    if(resume) args.push('--resume');
    if(legacyResume)args.push('--legacy-resume');
    if(captureOnly)args.push('--capture-only');
    if(refineOnly)args.push('--refine-only');if(retryStage)args.push('--retry-stage',retryStage);
    if(community){args.push('--community-python',community.python,'--community-model',community.model);if(community.aligner)args.push('--aligner-model',community.aligner);if(community.count!==undefined)args.push('--speaker-count',String(community.count),'--speaker-count-mode',community.mode??'maximum');}
    if(inputWav) args.push('--input-wav',inputWav);
    if(systemAudio){
      args.push('--system-audio-helper',systemAudio.helper);
      if(systemAudio.pids?.length)args.push('--system-audio-pids',systemAudio.pids.join(','));
      else if(systemAudio.pid)args.push('--system-audio-pid',String(systemAudio.pid));
      if(systemAudio.watchAppPid)args.push('--system-audio-watch-app-pid',String(systemAudio.watchAppPid));
    }
    if(device.trim()) {
      if(!/^\d+$/.test(device)) throw new Error(i18nT('입력 장치 번호는 숫자여야 합니다.'));
      args.push('--device',device.trim());
    }
    const env:NodeJS.ProcessEnv={...process.env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1'};
    delete env.LOCAL_MEETING_WARM_ASR;
    if(captureOnly&&!inputWav){
      const address=warmAddress(python,script,model,env);
      if(address)env.LOCAL_MEETING_WARM_ASR=address;
    }
    const child=processSupervisor.spawn(python,args,env);
    this.child=child;
    let diagnostic='',lastError='';
    child.stderr.on('data',(data:Buffer)=>{diagnostic=(diagnostic+data.toString()).slice(-4000);});
    const reader=createInterface({input:child.stdout});
    reader.on('line',line=>{try {const event=parseEvent(line);if(event.type==='error')lastError=event.message;this.event(event);} catch {this.event({type:'error',message:i18nT('워커 출력 형식 오류: ')+line.slice(0,150)});}});
    child.on('error',error=>this.event({type:'error',message:error.message,fatal:true}));
    child.on('close',code=>{
      reader.close();this.child=undefined;
      if(code!==0&&!this.aborted) this.event({type:'error',message:i18nTf`워커 종료(${code}). ${lastError||diagnostic.slice(-1000)}`});
      this.exit(code);
    });
    child.stdin.on('error',error=>{if((error as NodeJS.ErrnoException).code!=='EPIPE')this.event({type:'error',message:error.message});});
  }
  stop(){const input=this.child?.stdin;if(input?.writable&&!input.destroyed&&!input.writableEnded)input.write(JSON.stringify({type:'stop'})+'\n');}
  retry(){const input=this.child?.stdin;if(input?.writable&&!input.destroyed&&!input.writableEnded)input.write(JSON.stringify({type:'retry'})+'\n');}
  command(command:Record<string,unknown>){const input=this.child?.stdin;if(input?.writable&&!input.destroyed&&!input.writableEnded)input.write(JSON.stringify(command)+'\n');}
  abort(graceMs=3000){this.aborted=true;this.stop();if(this.child)terminateProcess(this.child,graceMs);}
  dispose(graceMs=5000){this.stop();if(this.child)terminateProcess(this.child,graceMs);}
}
