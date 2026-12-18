/** Numeric-only display timing, scoped per session. Visible text lives only in memory and is never exported. */
export interface DisplayTimingRecord {kind:'first-display'|'update';at:number;audioMs?:number;recordingMs?:number;hidden?:boolean;manualScroll?:boolean;final?:boolean;requestedToVisibleMs?:number;}
interface Pending {text:string;requestedAt:number;audioMs?:number;recordingMs?:number;final?:boolean;}
interface SessionState {targetText:string;token:number;recordedToken:number;lastPainted:string;firstRecorded:boolean;firstVoicedAt?:number;pending?:Pending;events:DisplayTimingRecord[];}
export interface DisplayTimingSummary {firstDisplayCount:number;foregroundUpdates:number;backgroundUpdates:number;hiddenUpdates:number;manualScrollUpdates:number;firstDisplayLatencyMs:{count:number;p50:number|null;p95:number|null;max:number|null};firstUpdateIntervalMs:{count:number;p50:number|null;p95:number|null;max:number|null};updateIntervalMs:{count:number;p50:number|null;p95:number|null;max:number|null};displayLagMs:{count:number;p50:number|null;p95:number|null;max:number|null};}
const nowMs=()=>typeof performance!=='undefined'?performance.now():Date.now();
function percentile(values:number[],p:number){if(!values.length)return null;const ordered=[...values].sort((a,b)=>a-b),position=(ordered.length-1)*p,lower=Math.floor(position),upper=Math.min(ordered.length-1,lower+1);return ordered[lower]!+(ordered[upper]!-ordered[lower]!)*(position-lower);}
function stats(values:number[]){return {count:values.length,p50:percentile(values,.5),p95:percentile(values,.95),max:values.length?Math.max(...values):null};}
function emptySummary():DisplayTimingSummary{return {firstDisplayCount:0,foregroundUpdates:0,backgroundUpdates:0,hiddenUpdates:0,manualScrollUpdates:0,firstDisplayLatencyMs:stats([]),firstUpdateIntervalMs:stats([]),updateIntervalMs:{count:0,p50:null,p95:null,max:null},displayLagMs:stats([])};}
export class PreviewDisplayTrace {
 private states=new Map<string,SessionState>();private completed=new Map<string,DisplayTimingSummary>();
 private state(key:string){let state=this.states.get(key);if(!state){state={targetText:'',token:0,recordedToken:0,lastPainted:'',firstRecorded:false,events:[]};this.states.set(key,state);}return state;}
 /** Register a changed model preview text. Call from the preview request path, not from animation ticks. */
 request(key:string,text:string,options:{at?:number;audioMs?:number;recordingMs?:number;final?:boolean}={}){
  const state=this.state(key);const at=options.at??nowMs();
  if(text===state.targetText&&state.pending){if(options.audioMs!==undefined)state.pending.audioMs=options.audioMs;if(options.recordingMs!==undefined)state.pending.recordingMs=options.recordingMs;if(options.final!==undefined)state.pending.final=options.final;return false;}
  if(text===state.targetText)return false;
  state.targetText=text;state.token+=1;
  state.pending={text,requestedAt:at,audioMs:options.audioMs,recordingMs:options.recordingMs,final:options.final};
  return true;
 }
 /** Register what the editor actually painted. Unchanged visible text is never double counted. */
 rendered(key:string,visibleText:string,options:{at?:number;hidden?:boolean;manualScroll?:boolean}={}){
  const state=this.states.get(key);if(!state)return false;
  const at=options.at??nowMs();
  if(visibleText===state.lastPainted)return false;
  state.lastPainted=visibleText;
  if(!visibleText.trim())return false;
  if(state.recordedToken===state.token)return false;
  const pending=state.pending;
  const kind:DisplayTimingRecord['kind']=state.firstRecorded?'update':'first-display';
  const record:DisplayTimingRecord={kind,at,audioMs:pending?.audioMs,recordingMs:pending?.recordingMs,hidden:options.hidden,manualScroll:options.manualScroll,final:pending?.final,requestedToVisibleMs:pending?Math.max(0,at-pending.requestedAt):undefined};
  state.events.push(record);state.firstRecorded=true;state.recordedToken=state.token;
  return true;
 }
 markFirstVoiced(key:string,at=nowMs()){const state=this.state(key);if(state.firstVoicedAt===undefined)state.firstVoicedAt=at;}
 /** Release the session's text and events while preserving only its numeric summary. */
 end(key:string){const state=this.states.get(key);if(!state)return null;const summary=this.summarizeState(state);this.states.delete(key);this.completed.set(key,summary);if(this.completed.size>16)this.completed.delete(this.completed.keys().next().value!);return summary;}
 private summarizeState(state:SessionState):DisplayTimingSummary{
  const events=state.events;
  const hidden=events.filter(event=>event.hidden),manual=events.filter(event=>!event.hidden&&event.manualScroll),foreground=events.filter(event=>!event.hidden&&!event.manualScroll);
  const intervals:number[]=[],firstUpdateIntervals:number[]=[],lags:number[]=[];let previous:number|undefined;let firstDisplayAt:number|undefined,firstUpdateRecorded=false;  for(const event of foreground){
   if(event.kind==='first-display')firstDisplayAt=event.at;
   if(Number.isFinite(event.recordingMs)&&Number.isFinite(event.audioMs))lags.push(Math.max(0,(event.recordingMs as number)-(event.audioMs as number)));
   if(event.final){previous=undefined;continue;}
   if(event.kind!=='update')continue;
   if(firstDisplayAt!==undefined&&!firstUpdateRecorded&&event.at>=firstDisplayAt){firstUpdateIntervals.push(Math.max(0,event.at-firstDisplayAt));firstUpdateRecorded=true;}
   if(previous!==undefined)intervals.push(Math.max(0,event.at-previous));
   previous=event.at;
  }
  const first=foreground.find(event=>event.kind==='first-display');
  const latency=first&&state.firstVoicedAt!==undefined?[Math.max(0,first.at-state.firstVoicedAt)]:[];
  return {firstDisplayCount:foreground.filter(event=>event.kind==='first-display').length,foregroundUpdates:foreground.filter(event=>event.kind==='update').length,backgroundUpdates:hidden.length+manual.length,hiddenUpdates:hidden.length,manualScrollUpdates:manual.length,
   firstDisplayLatencyMs:stats(latency),firstUpdateIntervalMs:stats(firstUpdateIntervals),updateIntervalMs:{count:intervals.length,p50:percentile(intervals,.5),p95:percentile(intervals,.95),max:intervals.length?Math.max(...intervals):null},displayLagMs:{count:lags.length,p50:percentile(lags,.5),p95:percentile(lags,.95),max:lags.length?Math.max(...lags):null}
  };
 }
 private aggregate():DisplayTimingSummary{
  const summaries=[...this.states.values()].map(state=>this.summarizeState(state)).concat([...this.completed.values()]);
  if(!summaries.length)return emptySummary();
  if(summaries.length===1)return summaries[0]!;
  const pick=(key:'firstDisplayCount'|'foregroundUpdates'|'backgroundUpdates'|'hiddenUpdates'|'manualScrollUpdates')=>summaries.reduce((sum,item)=>sum+item[key],0);
  const combine=(values:(number|null|undefined)[])=>stats(values.filter((value):value is number=>typeof value==='number'));
  return {firstDisplayCount:pick('firstDisplayCount'),foregroundUpdates:pick('foregroundUpdates'),backgroundUpdates:pick('backgroundUpdates'),hiddenUpdates:pick('hiddenUpdates'),manualScrollUpdates:pick('manualScrollUpdates'),
   firstDisplayLatencyMs:combine(summaries.flatMap(item=>item.firstDisplayLatencyMs.count?[item.firstDisplayLatencyMs.p50??0]:[])),firstUpdateIntervalMs:combine(summaries.flatMap(item=>item.firstUpdateIntervalMs.count?[item.firstUpdateIntervalMs.p50??0]:[])),
   updateIntervalMs:{count:summaries.reduce((sum,item)=>sum+item.updateIntervalMs.count,0),p50:percentile(summaries.map(item=>item.updateIntervalMs.p50).filter((v):v is number=>v!==null),.5),p95:Math.max(...summaries.map(item=>item.updateIntervalMs.p95??0))||null,max:Math.max(...summaries.map(item=>item.updateIntervalMs.max??0))||null},
   displayLagMs:{count:summaries.reduce((sum,item)=>sum+item.displayLagMs.count,0),p50:percentile(summaries.map(item=>item.displayLagMs.p50).filter((v):v is number=>v!==null),.5),p95:Math.max(...summaries.map(item=>item.displayLagMs.p95??0))||null,max:Math.max(...summaries.map(item=>item.displayLagMs.max??0))||null}};
 }
 summary(offsetMs=0){void offsetMs;return this.aggregate();}
 export(key?:string){
  const active=key===undefined?undefined:this.states.get(key);
  const states=key===undefined?[...this.states.values()]:active?[active]:[];
  const summary=key===undefined?this.aggregate():active?this.summarizeState(active):this.completed.get(key)??emptySummary();
  return {schemaVersion:2,activeSessions:states.length,events:states.flatMap(state=>state.events.map(({kind,at,audioMs,recordingMs,hidden,manualScroll,final,requestedToVisibleMs})=>({kind,at,audioMs,recordingMs,hidden,manualScroll,final,requestedToVisibleMs}))),summary};}
}
