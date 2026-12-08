import {processSupervisor} from './ipc/process-supervisor';
export interface Term {schemaVersion:1;id:string;canonical:string;pronunciations:string[];observedErrors:string[];contextTags:string[];category:string;scope:{kind:'meeting'|'project'|'vault'|'personal';id:string};recognitionHint:boolean;postprocess:'hint'|'normalize'|'suggest';confirmedByUser:boolean;enabled:boolean;revision:number;}
export interface DictionarySnapshot {schemaVersion:1;enabled:boolean;project:string;revision:string;terms:Term[];conflicts:{alias:string;terms:string[]}[];}
export interface DictionaryData {terms:Term[];projects:{id:string;name:string}[];snapshot:DictionarySnapshot;}
export class LocalDictionary {
 constructor(private python:string,private script:string,private root:string,readonly vaultId:string){}
 async request<T=DictionaryData>(request:Record<string,unknown>):Promise<T>{
  const res=await processSupervisor.run({
   command:this.python,
   args:[this.script,'--root',this.root,'--vault',this.vaultId],
   stdin:JSON.stringify(request),
   timeoutMs:15000,
   maxStdoutBytes:8_000_000,
   maxStderrBytes:2000,
   timeoutMessage:'사전 처리 시간이 초과됐습니다.',
   overflowMessage:'사전 응답이 너무 큽니다.'
  });
  if(res.code!==0)throw new Error(res.stderr||`사전 처리 실패 (${String(res.code)})`);
  try{return JSON.parse(res.stdout) as T;}catch{throw new Error('사전 응답을 읽을 수 없습니다.');}
 }
}
export function dictionaryCsv(terms:Term[]){const quote=(s:string)=>'"'+s.replace(/"/g,'""')+'"';return '\uFEFF'+[['표준 용어','발음과 별칭','확인된 오인식','종류','범위','정책'],...terms.map(t=>[t.canonical,t.pronunciations.join(' / '),t.observedErrors.join(' / '),t.category,t.scope.kind,t.postprocess])].map(row=>row.map(quote).join(',')).join('\r\n');}
