import {speechNotes} from './note-timing';
import {t} from './i18n';
import {Meeting,SpeakerRefinement,segmentText} from './model';
import {transcriptChanges} from './editor-changes';
import {splitAlignedSpeakers} from './aligned-speakers';
import {refineSpeakers} from './speaker-refinement';

/** Preview text never becomes a Markdown edit until explicitly committed. */
export function previewText(meeting:Meeting,showTime=false){
 const speaker=meeting.transcriptMode!=='text-only'||meeting.segments.some(s=>s.speakerLocked||s.speaker.startsWith('live_')||s.speaker==='overlap');
 const notes=speechNotes(meeting,meeting.noteTimingSnapshot??'');
 const parts:string[]=[];let previous:Meeting['segments'][number]|undefined;
 for(const s of meeting.segments){const inline=previous&&previous.speaker===s.speaker&&(!speaker||s.speaker!=='unknown'&&s.speaker!=='overlap')&&s.start>=previous.start&&s.start-previous.end<(meeting.paragraphPauseMs??2500);
  parts.push(previous?(inline?' ':'\n\n'):'',segmentText(s,meeting.speakers,inline?false:showTime,inline?false:speaker));
  const writing=notes.get(s.id);
  if(writing)parts.push('\n✎ '+t('내 필기')+' · '+writing.join(' · ')+'\n');
  previous=s;
 }
 return parts.join('').trimEnd();
}
/** Align against a virtual transcript, without borrowing positions from the user's notes. */
export function refinePreview(meeting:Meeting,pass:SpeakerRefinement,expected=0){
 const copy=structuredClone(meeting);copy.rendered={};copy.anchors={};copy.noteSnapshot='';
 const doc=transcriptChanges('',copy,copy.segments.map(s=>s.id)).text;
 splitAlignedSpeakers(copy,pass,doc);refineSpeakers(copy,pass,expected);
 meeting.segments=copy.segments;meeting.speakers=copy.speakers;meeting.speakerCandidates=copy.speakerCandidates;meeting.speakerClusters=copy.speakerClusters;meeting.speakerClusterConflicts=copy.speakerClusterConflicts;meeting.voiceAutoAssignments=copy.voiceAutoAssignments;meeting.originalSegments=copy.originalSegments;
 meeting.refinementApplicationId=copy.refinementApplicationId;meeting.speakerPassId=copy.speakerPassId;meeting.speakerRefinement=copy.speakerRefinement;meeting.transcriptMode=copy.transcriptMode;
 meeting.presentation='committing';
}
const segmenter=new Intl.Segmenter('ko',{granularity:'grapheme'});
export function graphemes(text:string){return [...segmenter.segment(text)].map(s=>s.segment);}
/** Visual reveal only: no per-character document writes, model requests, or history entries. */
export class TextReveal {
 private units:string[]=[];private shown=0;private speed=90;private carry=0;private target='';
 constructor(private final=false){}
 set(text:string,final=this.final){
  if(text===this.target&&final===this.final)return;
  const next=graphemes(text);let common=0;const prior=this.target;const complete=this.done;
  if(final===this.final)while(common<Math.min(this.shown,next.length)&&this.units[common]===next[common])common++;
  // Revisions (including later speaker labels) replace the existing preview in place.
  if(!final&&complete&&prior&&!text.startsWith(prior))common=next.length;
  this.units=next;this.shown=common;this.final=final;this.target=text;this.carry=0;
  this.speed=Math.max(final?65:90,(next.length-common)/(final?8:1.2));
 }
 step(ms:number){
  // Short updates feel typed; long backlogs catch up within 1.2 s (8 s for final text).
  this.carry+=this.speed*Math.max(0,ms)/1000;const count=Math.floor(this.carry);this.carry-=count;
  this.shown=Math.min(this.units.length,this.shown+count);
  return this.value;
 }
 finish(){this.shown=this.units.length;return this.value;}
 get value(){return this.units.slice(0,this.shown).join('');}
 get done(){return this.shown>=this.units.length;}
}

export function planPreviewCommit(meeting:Meeting,before:string,showTime=false){
 const copy=structuredClone(meeting);copy.rendered={};copy.anchors={};copy.noteSnapshot=before;
 const plan=transcriptChanges(before,copy,copy.segments.map(s=>s.id),showTime,'normal',true);
 return {before,after:plan.text,rendered:copy.rendered,anchors:copy.anchors,changes:plan.changes};
}
/** Exact recovery never guesses whether an unrelated edit is a prior plugin write. */
export function recoverPreviewCommit(meeting:Meeting,doc:string){
 const pending=meeting.previewCommit;if(!pending)return 'pending' as const;
 if(doc===pending.after){meeting.rendered=pending.rendered;meeting.anchors=pending.anchors;meeting.noteSnapshot=doc;meeting.presentation='document';delete meeting.previewCommit;return 'committed' as const;}
 return doc===pending.before?'pending' as const:'ambiguous' as const;
}
/** Rebuild a deleted meeting note from its saved snapshot (preserving user notes) or from transcribed segments. */
export function buildRestoredMeetingNote(meeting:Meeting,header:string,showTime=false){
 if((!meeting.presentation||meeting.presentation==='document')&&meeting.noteSnapshot&&meeting.noteSnapshot.trim().length>0){
  return {text:meeting.noteSnapshot,rendered:{...meeting.rendered},anchors:structuredClone(meeting.anchors??{}),fromSnapshot:true};
 }
 if(!meeting.segments.length){
  return {text:header,rendered:{},anchors:{},fromSnapshot:false};
 }
 const plan=planPreviewCommit(meeting,header,showTime);
 return {text:plan.after,rendered:plan.rendered,anchors:plan.anchors,fromSnapshot:false};
}
