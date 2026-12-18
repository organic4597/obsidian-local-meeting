/** Numeric-only display timing. The last visible text stays in memory and is never exported. */
export interface DisplayTimingRecord {kind:'first-display'|'update';at:number;audioMs?:number;recordingMs?:number;hidden?:boolean;final?:boolean;ipcToDisplayMs?:number;}
interface KeyState {lastText:string;firstRecorded:boolean;lastChangeAt:number;lastAudioMs?:number;}
export interface DisplayTimingSummary {firstDisplayCount:number;foregroundUpdates:number;backgroundUpdates:number;updateIntervalMs:{count:number;p50:number|null;p95:number|null;max:number|null};displayLagMs:{count:number;p50:number|null;p95:number|null;max:number|null};}
const nowMs=()=>typeof performance!=='undefined'?performance.now():Date.now();
function percentile(values:number[],p:number){if(!values.length)return null;const ordered=[...values].sort((a,b)=>a-b),position=(ordered.length-1)*p,lower=Math.floor(position),upper=Math.min(ordered.length-1,lower+1);return ordered[lower]!+(ordered[upper]!-ordered[lower]!)*(position-lower);}
export class PreviewDisplayTrace {
 private states=new Map<string,KeyState>();private events:DisplayTimingRecord[]=[];private pendingIpcAt?:number;
 markIpc(at=nowMs()){this.pendingIpcAt=at;}
 record(key:string,text:string,options:{at?:number;audioMs?:number;recordingMs?:number;hidden?:boolean;final?:boolean}={}){
  const at=options.at??nowMs();let state=this.states.get(key);
  if(!state){state={lastText:'',firstRecorded:false,lastChangeAt:at};this.states.set(key,state);}
  if(text===state.lastText)return false;
  state.lastText=text;
  if(!text.trim())return false;
  const kind:DisplayTimingRecord['kind']=state.firstRecorded?'update':'first-display';
  const ipcToDisplayMs=this.pendingIpcAt!==undefined?Math.max(0,at-this.pendingIpcAt):undefined;
  this.pendingIpcAt=undefined;
  this.events.push({kind,at,audioMs:options.audioMs,recordingMs:options.recordingMs,hidden:options.hidden,final:options.final,ipcToDisplayMs});
  state.firstRecorded=true;state.lastChangeAt=at;state.lastAudioMs=options.audioMs;
  return true;
 }
 summary(offsetMs=0):DisplayTimingSummary{
  const events=this.events.map(event=>({...event,at:event.at+offsetMs})).sort((a,b)=>a.at-b.at);
  const foreground=events.filter(event=>!event.hidden),background=events.filter(event=>event.hidden);
  const intervals:number[]=[];let previous:number|undefined;
  for(const event of foreground){if(event.kind!=='update')continue;if(previous!==undefined)intervals.push(Math.max(0,event.at-previous));previous=event.at;}
  const lags=foreground.filter(event=>Number.isFinite(event.recordingMs)&&Number.isFinite(event.audioMs)).map(event=>Math.max(0,(event.recordingMs as number)-(event.audioMs as number)));
  return {firstDisplayCount:foreground.filter(event=>event.kind==='first-display').length,foregroundUpdates:foreground.filter(event=>event.kind==='update').length,backgroundUpdates:background.length,
   updateIntervalMs:{count:intervals.length,p50:percentile(intervals,.5),p95:percentile(intervals,.95),max:intervals.length?Math.max(...intervals):null},
   displayLagMs:{count:lags.length,p50:percentile(lags,.5),p95:percentile(lags,.95),max:lags.length?Math.max(...lags):null}};
 }
 export(){return {schemaVersion:1,events:this.events.map(({kind,at,audioMs,recordingMs,hidden,final,ipcToDisplayMs})=>({kind,at,audioMs,recordingMs,hidden,final,ipcToDisplayMs})),summary:this.summary()};}
}
