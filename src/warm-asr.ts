import {existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {totalmem} from 'node:os';
import {processSupervisor} from './ipc/process-supervisor';

let active: {key:string; address:string} | undefined;

// The socket directory is private and unique to this plugin instance. No
// persistent helper, network port or installation outside the support bundle.
export function warmAddress(python:string,script:string,model:string,env:NodeJS.ProcessEnv):string|undefined {
  if (totalmem()<24*1024**3) return;
  const helper=join(dirname(script),'warm_asr.py');
  if(!existsSync(helper)) return;
  const key=JSON.stringify([python,helper,model]);
  if(active) return active.key===key?active.address:undefined;
  let directory='';
  const cleanup=()=>{
    if(!directory)return;
    const address=join(directory,'asr');
    if(active?.address===address)active=undefined;
    try{unlinkSync(address);}catch{/* Already released. */}
    try{rmdirSync(directory);}catch{/* Never remove unrelated files. */}
    directory='';
  };
  try {
    const config=JSON.parse(readFileSync(join(model,'config.json'),'utf8')) as {model_type?:unknown};
    if(config.model_type!=='cohere_asr_v2')return;
    directory=mkdtempSync('/tmp/local-meeting-');
    const address=join(directory,'asr');
    const child=processSupervisor.spawn(python,['-u',helper,address,model],env);
    child.stdout.resume();
    child.stderr.resume();
    child.once('close',cleanup);
    child.once('error',cleanup);
    active={key,address};
    return address;
  } catch {cleanup();return;}
}
