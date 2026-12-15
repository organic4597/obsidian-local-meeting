import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {getLocale,isNewSpeakerName,isProvisionalSpeakerName,tLocale} from './i18n';
import {Meeting,Segment} from './model';
import {needsReview,undoReview} from './quality-model';
export function isUnconfirmedSpeaker(m:Meeting,id:string){return id.startsWith('live_')&&isProvisionalSpeakerName(m.speakers[id]??'')||!!m.speakerCandidates?.[id]||id.startsWith('final_')&&isNewSpeakerName(m.speakers[id]??'')&&!m.segments.some(s=>s.speaker===id&&s.speakerLocked);}
export function participantIds(m:Meeting){return [...new Set([...m.segments.map(s=>s.speaker),...Object.keys(m.speakers)])].filter(id=>!['unknown','overlap','pending'].includes(id));}
export function candidateGroups(m:Meeting){const ids=new Set([...Object.keys(m.speakerCandidates??{}),...Object.keys(m.speakers).filter(id=>isUnconfirmedSpeaker(m,id))]);return [...ids].map(id=>({id,label:m.speakerCandidates?.[id]?.label??i18nT('미확정 음성 그룹'),segments:m.segments.filter(s=>s.speaker===id||s.speaker==='unknown'&&s.candidates?.some(c=>c.speaker===id&&c.activity>=.85))})).filter(c=>c.segments.length);}
export function reviewGroups(m:Meeting){const groups=new Map<string,{key:string;label:string;segments:Segment[]}>();for(const s of m.segments){if(m.anchors?.[s.id]?.deleted||!needsReview(s))continue;
 const candidate=isUnconfirmedSpeaker(m,s.speaker)?s.speaker:s.candidates?.find(c=>m.speakerCandidates?.[c.speaker]&&c.activity>=.85)?.speaker;
 const key=s.retranscription?.state==='candidate'&&s.retranscription.text!==s.text?'retranscription':s.suggestions?.some(c=>c.state==='suggested')?'terms':s.textState==='review_required'?'text':candidate?'candidate:'+candidate:s.speaker==='overlap'?'overlap':s.reviewReasons?.some(x=>x.includes('사용자 지정')||/custom|assigned|designated/i.test(x))?'identity-conflict':s.speaker==='unknown'?'unknown':'other';
 const label=key==='retranscription'?i18nT('재전사 후보 확인'):key==='terms'?i18nT('용어 교정'):key==='text'?i18nT('전사 확인'):key==='overlap'?i18nT('겹친 발언'):key==='identity-conflict'?i18nT('화자 지정 충돌'):key.startsWith('candidate:')?i18nT('참여자 연결'):key==='unknown'?i18nT('화자 미확정'):i18nT('발언 확인');
 if(!groups.has(key))groups.set(key,{key,label,segments:[]});groups.get(key)!.segments.push(s);
 }return [...groups.values()];}
export function compactStatus(state:string,active:boolean,stopping:boolean,ai:boolean,error:string,hasTranscript:boolean){const loading=state.includes(tLocale('ko','로딩'))||state.includes(tLocale('en','로딩'));return error?i18nT('오류'):ai?i18nT('AI 정리'):active?(stopping?i18nT('정리 중'):loading?i18nT('준비 중'):i18nT('녹음 중')):hasTranscript?i18nT('완료'):i18nT('준비');}

function sourceSeparatedSummary(m:Meeting){return m.sourceSeparated===true&&m.speakerRefinement?.remoteDetected!==undefined;}
function speakerCountSummary(count?:number,mode?:'maximum'|'exact'){return count?i18nTf`${count}명 ${mode==='exact'?i18nT('고정'):i18nT('상한')}`:i18nT('자동 추정');}
export function speakerModelSummary(m:Meeting):string{
 if(sourceSeparatedSummary(m))return i18nTf`마이크 쪽 ${speakerCountSummary(m.speakerRefinement!.expected,m.speakerCountMode)} · 온라인 ${speakerCountSummary(m.remoteSpeakerCount,m.remoteSpeakerCountMode)}`;
 return speakerCountSummary(m.speakerRefinement?.expected??m.speakerCount,m.speakerCountMode);
}
export function speakerDetectionSummary(m:Meeting):string{
 const detected=m.speakerRefinement?.detected??0;
 if(sourceSeparatedSummary(m))return i18nTf`로컬 ${detected}개 음성 그룹 · 온라인 ${m.speakerRefinement!.remoteDetected}개 음성 그룹`;
 return i18nTf`${detected}개 음성 그룹`;
}
export function speakerProcessingSummary(m:Meeting):string{
 const locale=getLocale();
 const detected=sourceSeparatedSummary(m)
  ?`${tLocale(locale,'로컬')} ${tLocale(locale,'{n}개',{n:m.speakerRefinement!.detected})} · ${tLocale(locale,'온라인')} ${tLocale(locale,'{n}개',{n:m.speakerRefinement!.remoteDetected??0})}`
  :tLocale(locale,'{n}개',{n:m.speakerRefinement?.detected??0});
 return tLocale(locale,'종료 후 {detected} 화자 구분 · {seconds}초',{detected,seconds:(m.speakerRefinement?.processingSeconds??0).toFixed(1)});
}

/** Upgrade only confidently associated old candidate groups; ambiguous or edited segments remain untouched. */
export function numberCandidateGroups(m:Meeting):string[]{
 const used=new Set(Object.values(m.speakers)),changed:string[]=[];
 for(const [id,candidate] of Object.entries(m.speakerCandidates??{})){
  if(Object.entries(m.speakerClusters??{}).some(([cluster,local])=>local===id&&m.speakerClusterConflicts?.includes(cluster)))continue;
  const segments=m.segments.filter(s=>s.speaker===id||s.speaker==='unknown'&&!s.speakerLocked&&!m.anchors?.[s.id]?.locked&&!m.anchors?.[s.id]?.deleted&&s.candidates?.some(c=>c.speaker===id&&c.activity>=.85));
  if(!segments.length)continue;
  let label=m.speakers[id];if(!label){let n=1;while(used.has(tLocale('ko','화자 {n}',{n}))||used.has(tLocale('en','화자 {n}',{n})))n++;label=tLocale(getLocale(),'화자 {n}',{n});m.speakers[id]=label;used.add(label);}candidate.label=label;
  for(const segment of segments){if(segment.speaker===id)continue;segment.speaker=id;segment.speakerState='unknown';changed.push(segment.id);}
 }
 return changed;
}

/** Explicit removal preserves spoken text, while assigning its owner deliberately. */
export function removeParticipant(m:Meeting,id:string,target:string):string[]{
 if(!participantIds(m).includes(id)||id===target||target!=='unknown'&&!participantIds(m).includes(target))throw new Error(i18nT('참여자를 다시 선택해 주세요.'));
 const affected=m.segments.filter(s=>s.speaker===id);if(affected.some(s=>m.anchors?.[s.id]?.locked||m.anchors?.[s.id]?.deleted))throw new Error(i18nT('직접 수정하거나 삭제한 발언이 있습니다. 해당 발언을 먼저 확인해 주세요.'));
 for(const s of affected){s.history=[...(s.history??[]),{at:new Date().toISOString(),before:{text:s.text,speaker:s.speaker,textLocked:s.textLocked,speakerLocked:s.speakerLocked,speakerState:s.speakerState,suggestions:structuredClone(s.suggestions),reviewedRevision:s.reviewedRevision},afterText:s.text,afterSpeaker:target,userRevision:(s.userRevision??0)+1,speakerNameBefore:m.speakers[id]}];s.userRevision=(s.userRevision??0)+1;s.speaker=target;s.speakerLocked=true;s.speakerState=target==='unknown'?'unknown':'manual';}
 for(const s of m.segments)if(s.candidates)s.candidates=s.candidates.filter(c=>c.speaker!==id);
 for(const [cluster,local] of Object.entries(m.speakerClusters??{}))if(local===id){delete m.speakerClusters![cluster];delete m.voiceAutoAssignments?.[cluster];m.speakerClusterConflicts=[...new Set([...(m.speakerClusterConflicts??[]),cluster])];}
 delete m.speakers[id];delete m.speakerCandidates?.[id];m.voiceConfirmedSpeakers=(m.voiceConfirmedSpeakers??[]).filter(x=>x!==id);return affected.map(s=>s.id);
}

/** Only undo an unchanged most-recent group deletion; never infer an identity. */
export function restoreDeletedGroups(m:Meeting):string[]{
 const changed:string[]=[];for(const s of m.segments){const h=s.history?.at(-1),id=h?.before.speaker,label=h?.speakerNameBefore;if(!h||!id||!/^candidate_[a-f0-9]{16}_community_\d{1,2}$/.test(id)||!label||h.afterSpeaker!=='unknown'||s.speaker!=='unknown'||s.text!==h.afterText||s.userRevision!==h.userRevision||m.anchors?.[id]?.locked||m.anchors?.[id]?.deleted)continue;
  const match=id.match(/^candidate_([a-f0-9]{16})_(community_\d{1,2})$/)!;if(!m.speakerPassId?.startsWith(match[1]!))continue;const existing=m.speakers[id];if(existing&&existing!==label)continue;
  undoReview(s);m.speakers[id]=label;m.speakerCandidates??={};m.speakerCandidates[id]={label,passId:m.speakerPassId};m.speakerClusters??={};if(!m.speakerClusters[match[2]!])m.speakerClusters[match[2]!]=id;changed.push(s.id);
 }return changed;
}