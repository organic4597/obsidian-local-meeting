import {setTimeout,clearTimeout} from 'node:timers';
import {request as httpRequest} from 'node:http';
import {request as httpsRequest} from 'node:https';
import {isObject,jsonObject} from './json-value';
import {OpenAITransport} from './openai-http';
import {Locale,getLocale,t} from './i18n';
import {ModelChoice} from './openai-auth';
import {dateContext,normalizeEvents,validDay} from './meeting-dates';
import {
  EvidencePoint,
  MeetingEvent,
  MeetingSummary,
  MeetingTask,
  MeetingTerm,
  SpeakerSummary,
  SummaryInput,
  SummaryResult,
  buildSummaryInstructions,
  validateSpeakerEvidence,
  validateSummary
} from './ai-summary';
import {
  PresetCatalogEntry,
  PresetSelectionMeta,
  RouteDecision,
  SummaryPreset,
  applyPresetIncludeFilters,
  buildRoutingExcerpt,
  normalizeSummarySections,
  parseRouteDecision,
  presetContentHash,
  routingInstructions
} from './ai-presets';

export type AIProvider='openai'|'local';
export const DEFAULT_LOCAL_LLM_URL='http://127.0.0.1:11434/v1';
export const LOCAL_LLM_PRESETS=[
  {label:'Ollama (:11434)',url:'http://127.0.0.1:11434/v1'},
  {label:'MLX-LM (:8080)',url:'http://127.0.0.1:8080/v1'}
] as const;

const ALLOWED_LOCAL_HOSTS=new Set(['localhost','127.0.0.1','[::1]','::1']);
const TERM_CATEGORIES=new Set<MeetingTerm['category']>(['technical','organization','product','person','abbreviation','other']);
const ISO_OFFSET=/(Z|[+-]\d\d:\d\d)$/;

export function localModelCacheKey(model:string):string{
  const trimmed=model.trim();
  return trimmed.startsWith('local:')?trimmed:`local:${trimmed}`;
}

export function stripLocalModelPrefix(model:string):string{
  return model.startsWith('local:')?model.slice(6):model;
}

function parseLocalTarget(raw:string):URL{
  const trimmed=raw.trim();
  if(!trimmed)throw new Error(t('로컬 LLM 서버 주소를 입력하세요. 예: http://127.0.0.1:11434/v1'));
  let target:URL;
  try{target=new URL(trimmed);}catch{throw new Error(t('올바른 로컬 LLM 주소 형식이 아닙니다. 예: http://127.0.0.1:11434/v1'));}
  if(target.protocol!=='http:'&&target.protocol!=='https:')throw new Error(t('로컬 LLM 주소는 http:// 또는 https://만 허용합니다.'));
  if(!ALLOWED_LOCAL_HOSTS.has(target.hostname.toLowerCase()))throw new Error(t('보안을 위해 로컬 LLM은 localhost, 127.0.0.1, [::1] 주소만 연결할 수 있습니다.'));
  if(target.username||target.password||target.search||target.hash)throw new Error(t('로컬 LLM 주소에 인증 정보나 쿼리를 포함할 수 없습니다.'));
  return target;
}

export function normalizeLocalLlmUrl(raw:string):string{
  const target=parseLocalTarget(raw);
  const cleanedPath=target.pathname.replace(/\/+$/,'');
  return target.origin+(cleanedPath||'/v1');
}

export const localLlmRequest:OpenAITransport=(url,method,headers,body)=>new Promise((resolve,reject)=>{
  let target:URL;
  try{target=parseLocalTarget(url);}catch(error){reject(error instanceof Error?error:new Error(String(error)));return;}
  const safeHeaders:Record<string,string>={};
  for(const [k,v] of Object.entries(headers)){
    if(k.toLowerCase()==='authorization')continue;
    safeHeaders[k]=v;
  }
  const transport=target.protocol==='https:'?httpsRequest:httpRequest;
  const timeoutMs=target.pathname.endsWith('/models')?15000:300000;
  let abortError:Error|undefined;
  const fail=(message:string)=>{const err=new Error(message);abortError??=err;req.destroy(err);};
  const req=transport(target,{method,headers:safeHeaders,timeout:timeoutMs},res=>{
    let text='',bytes=0;
    res.setEncoding('utf8');
    res.on('data',(chunk:string)=>{
      bytes+=Buffer.byteLength(chunk);
      if(bytes>8_000_000){fail(t('로컬 LLM 응답이 너무 큽니다.'));return;}
      text+=chunk;
    });
    res.on('end',()=>resolve({
      status:res.statusCode??0,
      headers:Object.fromEntries(Object.entries(res.headers).map(([k,v])=>[k,Array.isArray(v)?v.join(','):v])),
      text
    }));
    res.on('aborted',()=>reject(abortError??new Error(t('로컬 LLM 응답 연결이 중단됐습니다.'))));
    res.on('error',()=>reject(abortError??new Error(t('로컬 LLM 응답 연결이 중단됐습니다.'))));
  });
  const deadline=setTimeout(()=>fail(t('로컬 LLM 응답 시간이 초과됐습니다.')),timeoutMs);
  req.once('close',()=>clearTimeout(deadline));
  req.on('timeout',()=>fail(t('로컬 LLM 응답 시간이 초과됐습니다.')));
  req.on('error',()=>reject(abortError??new Error(t('로컬 LLM 서버에 연결하지 못했습니다. Ollama 또는 MLX-LM 서버가 실행 중인지 확인하세요.'))));
  if(body)req.write(body);
  req.end();
});

function requireLocalSuccess(status:number,text:string){
  if(status>=200&&status<300)return;
  let detail='';
  try{
    const parsed=jsonObject(text);
    const err=parsed.error;
    if(typeof err==='string')detail=err.slice(0,160);
    else if(isObject(err)&&typeof err.message==='string')detail=err.message.slice(0,160);
  }catch{/* Ignore non-JSON error bodies. */}
  throw new Error(t('로컬 LLM 요청 실패 ({status}{detail}). 서버와 모델 이름을 확인해 주세요.',{status,detail:detail?' · '+detail:''}));
}

export async function fetchLocalLlmModels(baseUrl:string,http:OpenAITransport=localLlmRequest):Promise<ModelChoice[]>{
  const endpoint=normalizeLocalLlmUrl(baseUrl)+'/models';
  const r=await http(endpoint,'GET',{accept:'application/json'});
  requireLocalSuccess(r.status,r.text);
  let parsed:Record<string,unknown>;
  try{parsed=jsonObject(r.text);}catch{throw new Error(t('로컬 LLM 모델 목록 JSON을 읽지 못했습니다.'));}
  const seen=new Set<string>(),choices:ModelChoice[]=[];
  const add=(id:unknown)=>{
    if(typeof id!=='string')return;
    const trimmed=id.trim();
    if(!trimmed||seen.has(trimmed))return;
    seen.add(trimmed);
    choices.push({id:trimmed,name:trimmed});
  };
  if(Array.isArray(parsed.data)){
    for(const item of parsed.data)if(isObject(item))add(item.id);
  }
  if(!choices.length&&Array.isArray(parsed.models)){
    for(const item of parsed.models)if(isObject(item))add(item.name??item.id);
  }
  return choices;
}

export function extractJsonObject(text:string):unknown{
  const withoutThink=text.replace(/<think>[\s\S]*?<\/think>/gi,'').trim();
  const fenced=withoutThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate=(fenced?.[1]??withoutThink).trim();
  try{
    const parsed:unknown=JSON.parse(candidate);
    if(isObject(parsed))return parsed;
  }catch{/* Fall through to balanced-brace extraction. */}
  let start=-1,depth=0,inString=false,escaped=false;
  for(let i=0;i<candidate.length;i++){
    const ch=candidate[i]!;
    if(inString){
      if(escaped)escaped=false;
      else if(ch==='\\')escaped=true;
      else if(ch==='"')inString=false;
      continue;
    }
    if(ch==='"'){inString=true;continue;}
    if(ch==='{'){if(depth===0)start=i;depth++;}
    else if(ch==='}'){
      if(depth>0)depth--;
      if(depth===0&&start>=0){
        try{
          const parsed:unknown=JSON.parse(candidate.slice(start,i+1));
          if(isObject(parsed))return parsed;
        }catch{/* Keep scanning in case earlier braces were prose. */}
        start=-1;
      }
    }
  }
  throw new Error(t('로컬 LLM 응답에서 유효한 JSON 객체를 읽지 못했습니다.'));
}

function cleanText(value:unknown,max:number):string|null{
  if(typeof value!=='string')return null;
  const trimmed=value.trim();
  if(!trimmed)return null;
  return trimmed.length<=max?trimmed:trimmed.slice(0,max);
}

function cleanEvidence(raw:unknown,ids:Set<string>):string[]{
  const out:string[]=[];
  if(Array.isArray(raw)){
    for(const item of raw){
      if(typeof item!=='string')continue;
      const id=item.trim();
      if((id==='note'||ids.has(id))&&!out.includes(id))out.push(id);
      if(out.length>=30)break;
    }
  }
  return out.length?out:['note'];
}

function cleanPoints(raw:unknown,ids:Set<string>):EvidencePoint[]{
  if(!Array.isArray(raw))return [];
  const out:EvidencePoint[]=[];
  for(const item of raw){
    if(!isObject(item))continue;
    const description=cleanText(item.description,10000);
    if(!description)continue;
    out.push({description,evidence:cleanEvidence(item.evidence,ids)});
    if(out.length>=100)break;
  }
  return out;
}

function cleanTasks(raw:unknown,ids:Set<string>):MeetingTask[]{
  if(!Array.isArray(raw))return [];
  const out:MeetingTask[]=[];
  for(const item of raw){
    if(!isObject(item))continue;
    const title=cleanText(item.title,10000);
    if(!title)continue;
    out.push({
      title,
      assignee:cleanText(item.assignee,200),
      due:cleanText(item.due,100),
      evidence:cleanEvidence(item.evidence,ids)
    });
    if(out.length>=200)break;
  }
  return out;
}

function cleanEvents(raw:unknown,ids:Set<string>):MeetingEvent[]{
  if(!Array.isArray(raw))return [];
  const out:MeetingEvent[]=[];
  for(const item of raw){
    if(!isObject(item))continue;
    const title=cleanText(item.title,10000);
    if(!title)continue;
    const whenText=typeof item.whenText==='string'?item.whenText.trim().slice(0,10000):'';
    const rawStart=cleanText(item.start,100),rawEnd=cleanText(item.end,100);
    const validTimes=!!(rawStart&&rawEnd&&ISO_OFFSET.test(rawStart)&&ISO_OFFSET.test(rawEnd)&&Number.isFinite(Date.parse(rawStart))&&Number.isFinite(Date.parse(rawEnd))&&Date.parse(rawEnd)>Date.parse(rawStart));
    const rawDate=cleanText(item.date,20),rawEndDate=cleanText(item.endDate,20);
    const date=rawDate&&validDay(rawDate)?rawDate:null;
    const endDate=date&&rawEndDate&&validDay(rawEndDate)&&rawEndDate>=date?rawEndDate:null;
    out.push({
      title,
      start:validTimes?rawStart:null,
      end:validTimes?rawEnd:null,
      whenText,
      date,
      endDate,
      evidence:cleanEvidence(item.evidence,ids)
    });
    if(out.length>=100)break;
  }
  return out;
}

function cleanTerms(raw:unknown,ids:Set<string>):MeetingTerm[]{
  if(!Array.isArray(raw))return [];
  const out:MeetingTerm[]=[];
  for(const item of raw){
    if(!isObject(item))continue;
    const canonicalCandidate=cleanText(item.canonicalCandidate,80);
    if(!canonicalCandidate)continue;
    const observedForms:string[]=[];
    if(Array.isArray(item.observedForms)){
      for(const form of item.observedForms){
        const clean=cleanText(form,80);
        if(clean&&!observedForms.includes(clean))observedForms.push(clean);
        if(observedForms.length>=10)break;
      }
    }
    const category=typeof item.category==='string'&&TERM_CATEGORIES.has(item.category as MeetingTerm['category'])
      ?item.category as MeetingTerm['category']
      :'other';
    out.push({canonicalCandidate,observedForms,category,evidence:cleanEvidence(item.evidence,ids)});
    if(out.length>=100)break;
  }
  return out;
}

function cleanSpeakerSummaries(raw:unknown,input:SummaryInput):SpeakerSummary[]{
  if(!Array.isArray(raw))return [];
  const speakerSegments=new Map<string,Set<string>>();
  for(const s of input.sources){
    const sid=s.speakerId??s.speaker;
    if(/^(pending|unknown|overlap|unconfirmed)$/.test(sid))continue;
    const set=speakerSegments.get(sid)??new Set<string>();
    set.add(s.id);
    speakerSegments.set(sid,set);
  }
  const seen=new Set<string>(),out:SpeakerSummary[]=[];
  for(const group of raw){
    if(!isObject(group))continue;
    const speakerId=cleanText(group.speakerId,200);
    if(!speakerId||seen.has(speakerId))continue;
    const allowed=speakerSegments.get(speakerId);
    if(!allowed||!Array.isArray(group.points))continue;
    const points:EvidencePoint[]=[];
    for(const p of group.points){
      if(!isObject(p))continue;
      const description=cleanText(p.description,10000);
      if(!description||!Array.isArray(p.evidence))continue;
      const ev:string[]=[];
      for(const id of p.evidence){
        if(typeof id==='string'&&allowed.has(id)&&!ev.includes(id))ev.push(id);
        if(ev.length>=30)break;
      }
      if(ev.length)points.push({description,evidence:ev});
      if(points.length>=100)break;
    }
    if(points.length){
      seen.add(speakerId);
      out.push({speakerId,points});
      if(out.length>=64)break;
    }
  }
  return out;
}

export function coerceLocalSummary(raw:unknown,input:SummaryInput,preset?:SummaryPreset):MeetingSummary{
  if(!isObject(raw))throw new Error(t('로컬 LLM 정리 형식을 확인하지 못했습니다.'));
  const summary=cleanText(raw.summary,30000);
  if(!summary)throw new Error(t('로컬 LLM 응답에 summary 항목이 비어 있습니다.'));
  const ids=new Set(input.sources.map(s=>s.id));
  const candidate:MeetingSummary={
    ...(preset?{sections:normalizeSummarySections(raw.sections,preset,ids,true)}:{}),
    summary,
    decisions:cleanPoints(raw.decisions,ids),
    tasks:cleanTasks(raw.tasks,ids),
    events:cleanEvents(raw.events,ids),
    openQuestions:cleanPoints(raw.openQuestions,ids),
    terms:cleanTerms(raw.terms,ids),
    speakerSummaries:cleanSpeakerSummaries(raw.speakerSummaries,input)
  };
  const valid=validateSummary(candidate,ids);
  const filtered=preset?applyPresetIncludeFilters(valid,preset):valid;
  validateSpeakerEvidence(filtered,input);
  const terms=(filtered.terms??[]).map(t=>({
    ...t,
    observedForms:t.observedForms.filter(form=>t.evidence.some(id=>id==='note'?input.document.includes(form):input.sources.find(s=>s.id===id)?.text?.includes(form)))
  }));
  return {...filtered,terms,events:normalizeEvents(filtered.events,input.started)};
}

function readCompletionContent(text:string):string{
  let parsed:Record<string,unknown>;
  try{parsed=jsonObject(text);}catch{throw new Error(t('로컬 LLM 응답 JSON을 읽지 못했습니다.'));}
  const choices=parsed.choices;
  if(!Array.isArray(choices)||!choices.length||!isObject(choices[0]))throw new Error(t('로컬 LLM 응답에 choices가 없습니다.'));
  const message=choices[0].message;
  if(!isObject(message))throw new Error(t('로컬 LLM 응답에 message가 없습니다.'));
  const content=message.content;
  if(typeof content==='string'&&content.trim())return content;
  if(Array.isArray(content)){
    const joined=content.map(part=>isObject(part)&&typeof part.text==='string'?part.text:'').join('').trim();
    if(joined)return joined;
  }
  throw new Error(t('로컬 LLM 응답 내용이 비어 있습니다.'));
}

const LOCAL_JSON_GUIDE='\n\n반드시 설명 문장 없이 아래 키를 가진 단일 JSON 객체만 반환한다: {"summary":string,"decisions":[{"description":string,"evidence":[string]}],"tasks":[{"title":string,"assignee":string|null,"due":string|null,"evidence":[string]}],"events":[{"title":string,"start":string|null,"end":string|null,"whenText":string,"date":string|null,"endDate":string|null,"evidence":[string]}],"openQuestions":[{"description":string,"evidence":[string]}],"terms":[{"canonicalCandidate":string,"observedForms":[string],"category":"technical"|"organization"|"product"|"person"|"abbreviation"|"other","evidence":[string]}],"speakerSummaries":[{"speakerId":string,"points":[{"description":string,"evidence":[string]}]}]}.';
const LOCAL_JSON_PRESET_GUIDE='\n\n반드시 설명 문장 없이 아래 키를 가진 단일 JSON 객체만 반환한다: {"sections":[{"id":string,"title":string,"items":[{"heading":string|null,"description":string,"details":[string],"cells":[string],"evidence":[string]}]}],"summary":string,"decisions":[{"description":string,"evidence":[string]}],"tasks":[{"title":string,"assignee":string|null,"due":string|null,"evidence":[string]}],"events":[{"title":string,"start":string|null,"end":string|null,"whenText":string,"date":string|null,"endDate":string|null,"evidence":[string]}],"openQuestions":[{"description":string,"evidence":[string]}],"terms":[{"canonicalCandidate":string,"observedForms":[string],"category":"technical"|"organization"|"product"|"person"|"abbreviation"|"other","evidence":[string]}],"speakerSummaries":[{"speakerId":string,"points":[{"description":string,"evidence":[string]}]}]}.';
const LOCAL_ROUTE_JSON_GUIDE='\n\n반드시 설명 문장 없이 {"presetId":string,"reason":string} 형식의 단일 JSON 객체만 반환한다.';
const LOCAL_JSON_GUIDE_EN='\n\nReturn only one JSON object with these keys and no explanatory text: {"summary":string,"decisions":[{"description":string,"evidence":[string]}],"tasks":[{"title":string,"assignee":string|null,"due":string|null,"evidence":[string]}],"events":[{"title":string,"start":string|null,"end":string|null,"whenText":string,"date":string|null,"endDate":string|null,"evidence":[string]}],"openQuestions":[{"description":string,"evidence":[string]}],"terms":[{"canonicalCandidate":string,"observedForms":[string],"category":"technical"|"organization"|"product"|"person"|"abbreviation"|"other","evidence":[string]}],"speakerSummaries":[{"speakerId":string,"points":[{"description":string,"evidence":[string]}]}]}.';
const LOCAL_JSON_PRESET_GUIDE_EN='\n\nReturn only one JSON object with these keys and no explanatory text: {"sections":[{"id":string,"title":string,"items":[{"heading":string|null,"description":string,"details":[string],"cells":[string],"evidence":[string]}]}],"summary":string,"decisions":[{"description":string,"evidence":[string]}],"tasks":[{"title":string,"assignee":string|null,"due":string|null,"evidence":[string]}],"events":[{"title":string,"start":string|null,"end":string|null,"whenText":string,"date":string|null,"endDate":string|null,"evidence":[string]}],"openQuestions":[{"description":string,"evidence":[string]}],"terms":[{"canonicalCandidate":string,"observedForms":[string],"category":"technical"|"organization"|"product"|"person"|"abbreviation"|"other","evidence":[string]}],"speakerSummaries":[{"speakerId":string,"points":[{"description":string,"evidence":[string]}]}]}.';
const LOCAL_ROUTE_JSON_GUIDE_EN='\n\nReturn only one JSON object in the form {"presetId":string,"reason":string} with no explanatory text.';
const localGuide=(locale:Locale|undefined,ko:string,en:string)=>(locale??getLocale())==='en'?en:ko;

async function postLocalChatCompletion(
  baseUrl:string,
  model:string,
  messages:Array<{role:string;content:string}>,
  http:OpenAITransport
):Promise<{modelName:string;text:string}>{
  const modelName=stripLocalModelPrefix(model).trim();
  if(!modelName)throw new Error(t('로컬 LLM 모델을 선택하거나 입력하세요.'));
  const endpoint=normalizeLocalLlmUrl(baseUrl)+'/chat/completions';
  const makeBody=(withFormat:boolean)=>JSON.stringify({
    model:modelName,
    temperature:0.2,
    stream:false,
    ...(withFormat?{response_format:{type:'json_object'}}:{}),
    messages
  });
  let r=await http(endpoint,'POST',{'content-type':'application/json'},makeBody(true));
  if((r.status===400||r.status===422)&&/response_format/i.test(r.text)){
    r=await http(endpoint,'POST',{'content-type':'application/json'},makeBody(false));
  }
  requireLocalSuccess(r.status,r.text);
  return {modelName,text:r.text};
}

/** Stage 1 local LLM call that selects a preset using catalog metadata and a bounded excerpt, falling back safely on malformed JSON. */
export async function requestLocalPresetRoute(
  input:SummaryInput,
  catalog:PresetCatalogEntry[],
  fallback:SummaryPreset,
  baseUrl:string,
  model:string,
  http:OpenAITransport=localLlmRequest
):Promise<RouteDecision>{
  const cleanCatalog:PresetCatalogEntry[]=catalog.map(entry=>({
    id:entry.id,
    title:entry.title,
    description:entry.description
  }));
  const messages=[
    {role:'system',content:routingInstructions(input.locale)+localGuide(input.locale,LOCAL_ROUTE_JSON_GUIDE,LOCAL_ROUTE_JSON_GUIDE_EN)},
    {role:'user',content:JSON.stringify({catalog:cleanCatalog,excerpt:buildRoutingExcerpt(input)})}
  ];
  const {text}=await postLocalChatCompletion(baseUrl,model,messages,http);
  let parsed:unknown=null;
  try{
    parsed=extractJsonObject(readCompletionContent(text));
  }catch{
    parsed=null;
  }
  return parseRouteDecision(parsed,cleanCatalog,fallback,input.locale);
}

export async function requestLocalSummary(
  input:SummaryInput,
  baseUrl:string,
  model:string,
  http:OpenAITransport=localLlmRequest,
  preset?:SummaryPreset,
  selectionMeta?:PresetSelectionMeta
):Promise<SummaryResult>{
  const messages=[
    {role:'system',content:buildSummaryInstructions(input,preset)+localGuide(input.locale,preset?LOCAL_JSON_PRESET_GUIDE:LOCAL_JSON_GUIDE,preset?LOCAL_JSON_PRESET_GUIDE_EN:LOCAL_JSON_GUIDE_EN)},
    {role:'user',content:JSON.stringify({...input,dateContext:dateContext(input.started,input.locale)})}
  ];
  const {modelName,text}=await postLocalChatCompletion(baseUrl,model,messages,http);
  const rawJson=extractJsonObject(readCompletionContent(text));
  const value=coerceLocalSummary(rawJson,input,preset);
  const resolvedMeta:PresetSelectionMeta|undefined=selectionMeta
    ?{...selectionMeta}
    :preset
      ?{id:preset.id,title:preset.title,mode:'manual',hash:presetContentHash(preset)}
      :undefined;
  return {
    ...(input.skills?{skills:structuredClone(input.skills)}:{}),
    ...(resolvedMeta?{preset:resolvedMeta}:{}),
    sourceHash:input.sourceHash,
    model:localModelCacheKey(modelName),
    created:new Date().toISOString(),
    value
  };
}
