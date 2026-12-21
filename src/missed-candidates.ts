import {t as i18nT} from './i18n';
import {Meeting,Retranscription,Segment,speakerName} from './model';

/** Resolve a worker cluster label through the meeting's refined speaker mapping for display. */
export function missedSpeakerLabel(candidate:Retranscription,meeting:Meeting){
 if(!candidate.speaker||['unknown','overlap','pending'].includes(candidate.speaker))return '';
 const mapped=meeting.speakerClusters?.[candidate.speaker]??candidate.speaker;
 return speakerName({id:candidate.id??'',start:candidate.start,end:candidate.end,text:candidate.text,speaker:mapped},meeting.speakers);
}

/** Derive uncovered-speech candidates from immutable worker artifacts, preserving user decisions. */
export function gapCandidates(items:Record<string,Retranscription>,meeting:Meeting):Retranscription[]{
 const result:Retranscription[]=[];
 for(const [id,item] of Object.entries(items)){
  if(item.kind!=='gap'||typeof item.text!=='string'||!item.text.trim())continue;
  const decision=meeting.retranscriptionDecisions?.[id];
  if(decision==='applied'||meeting.segments.some(segment=>segment.id===id))continue;
  result.push({...item,id,state:decision==='dismissed'?'dismissed':item.state});
 }
 return result.sort((a,b)=>a.start-b.start||a.end-b.end);
}

const AUTO_EMPTY_ID=/^u_\d+$/;
/** Only untouched auto-generated empty records can be replaced when approving missed speech. */
export function isReplaceableEmptySegment(meeting:Meeting,segment:Segment){
 if(segment.text.trim()||!AUTO_EMPTY_ID.test(segment.id))return false;
 if(segment.textLocked||segment.speakerLocked||segment.userRevision||(segment.history?.length??0)>0)return false;
 const anchor=meeting.anchors?.[segment.id];
 if(anchor&&(anchor.locked||anchor.deleted))return false;
 const rendered=meeting.rendered[segment.id];
 if(rendered!==undefined&&rendered.trim())return false;
 return true;
}

/** Build a new segment for an approved gap. Rejects stale candidates that now overlap accepted speech. */
export function buildMissedSegment(meeting:Meeting,candidate:Retranscription):Segment{
 const id=candidate.id;
 if(!id||!meeting.missedCandidates?.some(item=>item.id===id&&item.state==='candidate'))throw new Error(i18nT('누락 후보를 찾을 수 없습니다.'));
 if(meeting.retranscriptionDecisions?.[id]==='dismissed')throw new Error(i18nT('무시한 누락 후보는 다시 반영할 수 없습니다.'));
 if(meeting.segments.some(segment=>segment.id===id))throw new Error(i18nT('이미 회의록에 반영된 누락 후보입니다.'));
 const overlapping=meeting.segments.filter(segment=>segment.start<candidate.end&&segment.end>candidate.start);
 if(overlapping.some(segment=>!isReplaceableEmptySegment(meeting,segment)))throw new Error(i18nT('후보 구간과 겹치는 발화가 이미 있어 적용할 수 없습니다. 현재 전사와 대조해 주세요.'));
 if(!Number.isFinite(candidate.start)||!Number.isFinite(candidate.end)||candidate.start<0||candidate.end<=candidate.start)throw new Error(i18nT('누락 후보 구간이 올바르지 않습니다.'));
 const mapped=candidate.speaker?meeting.speakerClusters?.[candidate.speaker]??candidate.speaker:undefined;
 const speaker=mapped&&meeting.speakers[mapped]?mapped:'unknown';
 return {id,start:candidate.start,end:candidate.end,text:candidate.text,rawText:candidate.text,speaker,speakerState:speaker==='unknown'?'unknown':'single',textState:'stable'};
}

export function insertMissedSegment(meeting:Meeting,segment:Segment):void{
 const index=meeting.segments.findIndex(item=>item.start>segment.start||item.start===segment.start&&item.id>segment.id);
 if(index<0)meeting.segments.push(segment);else meeting.segments.splice(index,0,segment);
}

/** Validate approval, remove only replaceable empty records, then insert in time order. */
export function applyMissedSegment(meeting:Meeting,candidate:Retranscription):Segment{
 const segment=buildMissedSegment(meeting,candidate);
 const removed=meeting.segments.filter(item=>item.start<candidate.end&&item.end>candidate.start);
 for(const item of removed){
  meeting.segments=meeting.segments.filter(other=>other.id!==item.id);
  delete meeting.anchors?.[item.id];delete meeting.rendered[item.id];
 }
 insertMissedSegment(meeting,segment);return segment;
}
