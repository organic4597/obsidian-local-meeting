import {isUnconfirmedSpeaker} from './meeting-presentation';
import {Meeting,SpeakerRefinement,SpeakerTurn} from './model';
import {getLocale,t,tLocale} from './i18n';

const known=(id:string)=>!['unknown','overlap','pending'].includes(id);
export function turnSource(turn:SpeakerTurn):'microphone'|'system'|undefined {
 if(turn.source)return turn.source;
 const normalized=turn.speaker.replace(/^auto_/,'');
 return normalized.startsWith('local_')?'microphone':normalized.startsWith('remote_')?'system':undefined;
}
/** A microphone-rescued segment only considers local turns. Mixed segments dominated by online speech ignore shorter local interjections; equal overlap keeps the conservative overlap rule. */
export function activeSourceTurns(turns:SpeakerTurn[],start:number,end:number,source?:'microphone'|'system',preferSystem=false){
 const active=turns.filter(t=>t.start<end&&t.end>start);
 if(source)return active.filter(t=>turnSource(t)===source);
 const system=active.filter(t=>turnSource(t)==='system');
 if(!system.length)return active;
 if(preferSystem)return system;
 const other=active.filter(t=>turnSource(t)!=='system');
 if(!other.length)return system;
 const overlap=(list:SpeakerTurn[])=>list.reduce((sum,t)=>sum+Math.min(end,t.end)-Math.max(start,t.start),0);
 return overlap(system)>overlap(other)?system:active;
}
/** Exclusive time is identity evidence; simultaneous activity never votes for one person. */
function evidence(turns:SpeakerTurn[],start:number,end:number){
 const relevant=turns.filter(t=>t.start<end&&t.end>start),points=[...new Set([start,end,...relevant.flatMap(t=>[Math.max(start,t.start),Math.min(end,t.end)])])].sort((a,b)=>a-b);
 const single=new Map<string,number>();let speech=0,overlap=0;
 for(let i=1;i<points.length;i++){const a=points[i-1]!,b=points[i]!,ids=[...new Set(relevant.filter(t=>t.start<b&&t.end>a).map(t=>t.speaker))];if(!ids.length)continue;speech+=b-a;if(ids.length>1)overlap+=b-a;else single.set(ids[0]!, (single.get(ids[0]!)??0)+b-a);}
 return {single,speech,overlap};
}
/** Maximum-weight one-to-one assignment, Hungarian algorithm; supports up to 32 clusters. */
function align(weights:number[][]){
 const rows=weights.length,cols=weights[0]?.length??0,n=Math.max(rows,cols);if(!n||!cols)return [] as [number,number][];
 const u=new Array<number>(n+1).fill(0),v=new Array<number>(n+1).fill(0),p=new Array<number>(n+1).fill(0),way=new Array<number>(n+1).fill(0);
 for(let i=1;i<=n;i++){p[0]=i;let j0=0;const minv=new Array<number>(n+1).fill(Infinity),used=new Array<boolean>(n+1).fill(false);
  do{used[j0]=true;const i0=p[j0]!;let delta=Infinity,j1=0;for(let j=1;j<=n;j++)if(!used[j]){const cost=-(weights[i0-1]?.[j-1]??0)-u[i0]!-v[j]!;if(cost<minv[j]!){minv[j]=cost;way[j]=j0;}if(minv[j]!<delta){delta=minv[j]!;j1=j;}}
   for(let j=0;j<=n;j++)if(used[j]){u[p[j]!]=u[p[j]!]!+delta;v[j]=v[j]!-delta;}else minv[j]=minv[j]!-delta;j0=j1;
  }while(p[j0]!==0);
  do{const j1=way[j0]!;p[j0]=p[j1]!;j0=j1;}while(j0);
 }
 const pairs:[number,number][]=[];for(let j=1;j<=n;j++)if(p[j]!<=rows&&j<=cols&&(weights[p[j]!-1]?.[j-1]??0)>0)pairs.push([p[j]!-1,j-1]);return pairs;
}
export function refineSpeakers(meeting:Meeting,pass:SpeakerRefinement,expected=0){
 if((meeting.refinementApplicationId??meeting.speakerPassId)===(pass.applicationId??pass.passId))return [];
 delete meeting.voiceAutoAssignments;
 const turns=pass.turns.map(turn=>{
  if(turn.source==='microphone'&&!/^(local_|auto_local_)/.test(turn.speaker))return {...turn,speaker:'local_'+turn.speaker};
  if(turn.source==='system'&&!/^(remote_|auto_remote_)/.test(turn.speaker))return {...turn,speaker:'remote_'+turn.speaker};
  return turn;
 });
 const clusters=[...new Set(turns.map(t=>t.speaker))].sort(),old=[...new Set(meeting.segments.map(s=>s.speaker).filter(id=>known(id)&&!isUnconfirmedSpeaker(meeting,id)))].sort((a,b)=>meeting.segments.filter(s=>s.speaker===b).reduce((n,s)=>n+(s.end-s.start)*(s.speakerLocked?10:1),0)-meeting.segments.filter(s=>s.speaker===a).reduce((n,s)=>n+(s.end-s.start)*(s.speakerLocked?10:1),0)).slice(0,32);
 const spans=new Map(meeting.segments.map(s=>[s.id,evidence(activeSourceTurns(turns,s.start,s.end,s.source),s.start,s.end)]));
 const sourceOf=(speaker:string)=>{
  const normalized=speaker.replace(/^auto_/,'');
  return normalized.startsWith('local_')?'microphone':normalized.startsWith('remote_')?'system':turns.find(t=>t.speaker===speaker)?.source;
 };
 const nextSourceName=(source:'microphone'|'system')=>{
  const prefix=source==='microphone'?'로컬':'온라인',used=new Set(Object.values(meeting.speakers));let number=1;
  while(used.has(`${prefix} ${number}`))number++;
  return `${prefix} ${number}`;
 };
 // A user-assigned speaker is a strong anchor, but an edited paragraph is kept intact below.
 const weights=clusters.map(c=>old.map(id=>meeting.segments.filter(s=>s.speaker===id).reduce((sum,s)=>sum+(spans.get(s.id)!.single.get(c)??0)*(s.speakerLocked?10:1),0)));
 const conflicts=new Set(clusters.filter(c=>new Set(meeting.segments.filter(s=>s.speakerLocked&&known(s.speaker)&&(spans.get(s.id)!.single.get(c)??0)>=200).map(s=>s.speaker)).size>1));
 const mapping=new Map<string,string>();
 for(const [i,j] of align(weights)){
  const row=weights[i]!,total=row.reduce((a,b)=>a+b,0);
  if(total&&row[j]!/total>=.65)mapping.set(clusters[i]!,old[j]!);
 }
 // A later word-alignment attempt on the same audio pass keeps the cluster identities.
 if(meeting.speakerPassId===pass.passId)for(const c of clusters){const prior=meeting.speakerClusters?.[c];if(prior&&!mapping.has(c)&&!Array.from(mapping.values()).includes(prior)&&prior in meeting.speakers)mapping.set(c,prior);}
 const hasPeople=Object.keys(meeting.speakers).some(id=>!isUnconfirmedSpeaker(meeting,id));
 for(const c of clusters)if(!mapping.has(c)){
  // A split cluster must get its own slot instead of inheriting the same old name twice.
  const id=hasPeople?`candidate_${pass.passId.slice(0,16)}_${c}`:`auto_${c}`;mapping.set(c,id);
  const source=sourceOf(c);
  if(hasPeople){
   meeting.speakerCandidates??={};
   let label:string;
   if(source)label=nextSourceName(source);
   else{const locale=getLocale(),used=new Set(Object.values(meeting.speakers));let number=1;while(used.has(tLocale('ko','화자 {n}',{n:number}))||used.has(tLocale('en','화자 {n}',{n:number})))number++;label=tLocale(locale,'화자 {n}',{n:number});}
   meeting.speakerCandidates[id]={label,passId:pass.passId};meeting.speakers[id]=label;
  }else meeting.speakers[id]??=source?nextSourceName(source):tLocale(getLocale(),'화자 {n}',{n:clusters.indexOf(c)+1});
 }
 meeting.speakerClusters=Object.fromEntries(mapping);meeting.speakerClusterConflicts=[...conflicts];
 const changed:string[]=[];
 for(const s of meeting.segments){
  const anchor=meeting.anchors?.[s.id];
  if(s.speakerLocked||anchor?.locked&&anchor.speakerShown!==false||anchor?.deleted)continue;
  const e=spans.get(s.id)!,best=[...e.single].sort((a,b)=>b[1]-a[1])[0];
  const match=best?mapping.get(best[0]):undefined;
  const speaker=e.overlap>=200?'overlap':best&&!conflicts.has(best[0])&&best[1]/Math.max(1,e.speech)>=.85?match!:'unknown';
  const reasons=(s.reviewReasons??[]).filter(x=>!['실시간 잠정 화자 · 종료 후 재분석','화자 활동 근거 부족','화자 전환 경계 확인 필요','동시 활성 발언 확인 필요'].includes(x));
  if(speaker==='unknown')reasons.push('종료 후 화자 경계 확인 필요');
  if(speaker==='overlap')reasons.push('종료 후 동시 발언 확인 필요');
  if(match?.startsWith('candidate_'))reasons.push('미확정 음성 그룹 연결 가능');
  if(best&&conflicts.has(best[0]))reasons.push('사용자 지정 화자가 하나로 합쳐진 구간 확인 필요');
  if(s.speaker!==speaker)s.reviewedRevision=undefined;
  s.speaker=speaker;s.speakerState=speaker==='overlap'?'overlap':speaker==='unknown'||speaker.startsWith('candidate_')?'unknown':'single';
  s.reviewReasons=[...new Set(reasons)];s.candidates=[...e.single].sort((a,b)=>b[1]-a[1]).map(([c,ms])=>({speaker:mapping.get(c)!,activity:ms/Math.max(1,e.speech),activeSeconds:ms/1000}));
  // No text, timings, segment IDs, revisions, edits, or review history are rewritten.
  changed.push(s.id);
 }
 for(const id of Object.keys(meeting.speakers))if(id.startsWith('live_')&&isUnconfirmedSpeaker(meeting,id)&&!meeting.segments.some(s=>s.speaker===id))delete meeting.speakers[id];
 const localDetected=pass.detectedLocalSpeakers??pass.detectedSpeakers;
 const effectiveExpected=pass.speakerCount??expected;
 const warning=effectiveExpected>localDetected?t('예상 {expected}명 중 {detected}개 화자만 검출했습니다. 서로 다른 사람이 합쳐졌을 수 있습니다. 원음을 확인해 새 참여자로 직접 지정하세요.',{expected:effectiveExpected,detected:localDetected}):'';
 meeting.transcriptMode='dialogue';meeting.refinementApplicationId=pass.applicationId??pass.passId;meeting.speakerPassId=pass.passId;meeting.speakerRefinement={detected:localDetected,expected:effectiveExpected,warning,processingSeconds:pass.processingSeconds,...(pass.detectedRemoteSpeakers!==undefined?{remoteDetected:pass.detectedRemoteSpeakers}:{})};
 return changed;
}
