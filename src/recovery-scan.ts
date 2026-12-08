import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {Meeting} from './model';
import type {StageState} from './postprocess';

export interface RegistrySessionRef {
  directory:string;
  notes:{path:string;role:'source'|'summary'}[];
}

export interface IncompleteSession {
  sessionId:string;
  directory:string;
  notePath:string;
  started:string;
  reason:'interrupted-asr'|'interrupted-postprocess'|'uncommitted-preview';
}

type JsonReader=(path:string)=>Promise<unknown>;

async function defaultReadJson(path:string):Promise<unknown>{
  return JSON.parse(await readFile(path,'utf8')) as unknown;
}

async function readOptionalJson(reader:JsonReader,paths:string[]):Promise<Record<string,unknown>|null>{
  for(const path of paths){
    try{
      const value=await reader(path);
      if(value&&typeof value==='object'&&!Array.isArray(value))return value as Record<string,unknown>;
    }catch{/* Missing or unreadable optional metadata is skipped safely. */}
  }
  return null;
}

/** Read-only startup check for sessions whose ASR, diarization, or note commit did not finish. */
export async function scanIncompleteSessions(
  entries:Record<string,RegistrySessionRef>,
  readJson:JsonReader=defaultReadJson
):Promise<IncompleteSession[]>{
  const incomplete:IncompleteSession[]=[];
  for(const [sessionId,entry] of Object.entries(entries)){
    const rawMeeting=await readOptionalJson(readJson,[join(entry.directory,'meeting.json')]);
    if(!rawMeeting)continue;
    const meeting=rawMeeting as Partial<Meeting>;
    if(meeting.id!==sessionId||typeof meeting.note!=='string')continue;
    const ledger=await readOptionalJson(readJson,[
      join(entry.directory,'postprocess-v1.json'),
      join(entry.directory,'postprocess-v1.json.bak')
    ]);
    const stages=(ledger?.stages&&typeof ledger.stages==='object'&&!Array.isArray(ledger.stages)
      ?ledger.stages
      :{}) as Record<string,Partial<StageState>|undefined>;

    let reason:IncompleteSession['reason']|undefined;
    if(stages.asr?.status==='running'||stages.asr?.status==='failed'){
      reason='interrupted-asr';
    }else if(['diarization','alignment','commit'].some(k=>stages[k]?.status==='running'||stages[k]?.status==='failed')){
      reason='interrupted-postprocess';
    }else if(meeting.presentation&&meeting.presentation!=='document'){
      reason=(meeting.speakerPassId||meeting.diarizationEnabled===false)?'uncommitted-preview':'interrupted-postprocess';
    }else if(meeting.pipelineVersion===3&&!meeting.speakerPassId&&meeting.diarizationEnabled!==false){
      reason='interrupted-postprocess';
    }

    if(!reason)continue;
    const notePath=entry.notes.find(n=>n.role==='source')?.path??meeting.note;
    incomplete.push({
      sessionId,
      directory:entry.directory,
      notePath,
      started:typeof meeting.started==='string'?meeting.started:'',
      reason
    });
  }
  incomplete.sort((a,b)=>b.started.localeCompare(a.started));
  return incomplete;
}
