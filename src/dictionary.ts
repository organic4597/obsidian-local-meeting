import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {processSupervisor} from './ipc/process-supervisor';
export interface Term {schemaVersion:1;id:string;canonical:string;pronunciations:string[];observedErrors:string[];contextTags:string[];category:string;scope:{kind:'meeting'|'project'|'vault'|'personal';id:string};recognitionHint:boolean;postprocess:'hint'|'normalize'|'suggest';confirmedByUser:boolean;enabled:boolean;revision:number;}
export interface DictionarySnapshot {schemaVersion:1;enabled:boolean;project:string;revision:string;terms:Term[];conflicts:{alias:string;terms:string[]}[];}
export interface DictionaryData {terms:Term[];projects:{id:string;name:string}[];snapshot:DictionarySnapshot;}
export class LocalDictionary {
 constructor(private python:string,private script:string,private root:string,readonly vaultId:string,private language='ko',private localeDirs:string[]=[]){}
 async request<T=DictionaryData>(request:Record<string,unknown>):Promise<T>{
  const res=await processSupervisor.run({
   command:this.python,
   args:[this.script,'--root',this.root,'--vault',this.vaultId,'--language',this.language,...this.localeDirs.flatMap(dir=>['--locale-dir',dir])],
   stdin:JSON.stringify(request),
   timeoutMs:15000,
   maxStdoutBytes:8_000_000,
   maxStderrBytes:2000,
   timeoutMessage:i18nT('사전 처리 시간이 초과됐습니다.'),
   overflowMessage:i18nT('사전 응답이 너무 큽니다.')
  });
  if(res.code!==0)throw new Error(res.stderr||i18nTf`사전 처리 실패 (${String(res.code)})`);
  try{return JSON.parse(res.stdout) as T;}catch{throw new Error(i18nT('사전 응답을 읽을 수 없습니다.'));}
 }
}
export function dictionaryCsv(terms:Term[]){const quote=(s:string)=>'"'+s.replace(/"/g,'""')+'"';return '\uFEFF'+[[i18nT('표준 용어'),i18nT('발음과 별칭'),i18nT('확인된 오인식'),i18nT('종류'),i18nT('범위'),i18nT('정책')],...terms.map(t=>[t.canonical,t.pronunciations.join(' / '),t.observedErrors.join(' / '),t.category,t.scope.kind,t.postprocess])].map(row=>row.map(quote).join(',')).join('\r\n');}
