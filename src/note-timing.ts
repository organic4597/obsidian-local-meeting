import {textEdits} from './text-edits';
import {ChangeSet} from '@codemirror/state';
import {Meeting,rebaseAnchors} from './model';
export interface NoteClock {audioMs:number;uncertaintyMs:number;source:'capture-clock'|'estimated';wallMs:number;}
export function noteClock(diagnostics:Record<string,unknown>,now:number):NoteClock|null{
 const samples=Number(diagnostics.samples),rate=Number(diagnostics.sampleRate),at=Number(diagnostics.captureWallTimeMs);
 if(!Number.isFinite(samples)||samples<0||!Number.isFinite(rate)||rate<=0||!Number.isFinite(at)||at<=0)return null;
 const age=Math.max(0,now-at);if(age>10000)return null;
 return {audioMs:Math.round(samples/rate*1000+age),uncertaintyMs:Math.max(300,Math.round(age+100)),source:'capture-clock',wallMs:now};
}
/** Track note ranges independently of transcript anchors; never write into note text. */
export function timeNoteChanges(meeting:Meeting,changes:ChangeSet,clock:NoteClock|null,user=true,after?:string){
 if(changes.empty)return;
 const marks=meeting.noteTimings??=[];
 // Korean IME updates often replace the entire composing syllable.
 const previous=marks.at(-1);
 const composition=previous&&!previous.deleted?{from:previous.from,to:previous.to}:undefined;
 for(const m of marks){if(m.deleted)continue;let erased=false;changes.iterChanges((a,b)=>{if(a<=m.from&&b>=m.to&&b>a)erased=true;});
  m.from=changes.mapPos(m.from,1);m.to=Math.max(m.from,changes.mapPos(m.to,-1));if(erased||m.from===m.to)m.deleted=true;
 }
 if(user&&clock)changes.iterChanges((a,b,from,to,insert)=>{
  if(!insert.toString().trim())return;
  if(previous?.deleted&&composition&&a===composition.from&&b===composition.to
     &&clock.audioMs>=previous.end&&clock.wallMs-Date.parse(previous.updated)<2000){
   delete previous.deleted;
   previous.from=from;previous.to=to;previous.end=clock.audioMs;
   previous.updated=new Date(clock.wallMs).toISOString();
   previous.uncertaintyMs=Math.max(previous.uncertaintyMs,clock.uncertaintyMs);
   return;
  }
  const last=marks.at(-1);
  const gap=last&&after!==undefined?after.slice(last.to,from):'';
  const near=last&&!last.deleted&&clock.audioMs>=last.end&&clock.wallMs-Date.parse(last.updated)<2000
    &&from<=last.to+1&&to>=last.from&&!gap.includes('\n');
  if(near){last.from=Math.min(last.from,from);last.to=Math.max(last.to,to);last.end=clock.audioMs;last.updated=new Date(clock.wallMs).toISOString();last.uncertaintyMs=Math.max(last.uncertaintyMs,clock.uncertaintyMs);}
  else marks.push({id:crypto.randomUUID(),from,to,start:clock.audioMs,end:clock.audioMs,updated:new Date(clock.wallMs).toISOString(),source:clock.source,uncertaintyMs:clock.uncertaintyMs});
 });
 meeting.noteTimings=marks;
}
export function timedNotes(meeting:Meeting,document:string){
 if(meeting.noteTimingSnapshot!==undefined&&meeting.noteTimingSnapshot!==document){const copy={...meeting,noteTimings:structuredClone(meeting.noteTimings??[])};timeNoteChanges(copy,ChangeSet.of(textEdits(meeting.noteTimingSnapshot,document),meeting.noteTimingSnapshot.length),null,false);meeting=copy;}
 const speech=meeting.segments.filter(s=>!meeting.anchors?.[s.id]?.deleted&&s.text.trim());
 return (meeting.noteTimings??[]).filter(m=>!m.deleted&&m.from>=0&&m.to<=document.length).map(m=>{
  // Half-open audio intervals. A keystroke on a boundary belongs to the next turn.
  const nearby=speech.filter(s=>s.end>=m.start-10000&&s.start<=m.end+10000);
  const overlappingSpeech=nearby.filter(s=>s.end>m.start&&s.start<Math.max(m.start+1,m.end)).map(s=>s.id);
  return {...m,text:document.slice(m.from,m.to),nearbySpeech:nearby.map(s=>s.id),overlappingSpeech};
 });
}

/** Show each note once at the first overlapping utterance. Never move its Markdown. */
export function speechNotes(meeting:Meeting,document:string){
 const groups=new Map<string,string[]>();
 for(const note of timedNotes(meeting,document)){
  const id=note.overlappingSpeech[0],text=note.text.trim().replace(/\s+/g,' ');
  if(!id||!text)continue;
  const notes=groups.get(id)??[];
  notes.push(text);groups.set(id,notes);
 }
 return groups;
}

export function noteWidgets(meeting:Meeting,document:string){
 if(meeting.presentation!=='document'||!meeting.noteTimings?.length||!meeting.anchors)return [];
 const copy={...meeting,anchors:structuredClone(meeting.anchors)};
 if(meeting.noteSnapshot!==undefined)rebaseAnchors(copy,meeting.noteSnapshot,document);
 const result:{at:number;text:string}[]=[];
 for(const [id,notes] of speechNotes(copy,document)){
  const anchor=copy.anchors[id];
  if(anchor&&!anchor.deleted&&anchor.to>anchor.from&&anchor.to<=document.length)
   result.push({at:anchor.to,text:notes.join(' · ')});
 }
 return result;
}

export function timeNoteDocument(meeting:Meeting,before:string,after:string,changes:ChangeSet,clock:NoteClock|null,user=true){
 if(meeting.noteTimingSnapshot===after)return;
 const prior=meeting.noteTimingSnapshot;
 if(prior!==undefined&&prior!==before)timeNoteChanges(meeting,ChangeSet.of(textEdits(prior,before),prior.length),null,false);
 timeNoteChanges(meeting,changes,clock,user,after);meeting.noteTimingSnapshot=after;
}
