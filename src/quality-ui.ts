import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {App,Modal,Notice} from 'obsidian';
import {DictionaryData,LocalDictionary,Term} from './dictionary';
import {Meeting,Segment,speakerName,timestamp} from './model';
import {needsReview} from './quality-model';
import {reviewGroups,candidateGroups,participantIds} from './meeting-presentation';
import {audioRange} from './audio-review';
import {segmentPlaybackRange} from './segment-playback';

export interface QualityHost {
 meeting?:Meeting;bridge?:unknown;diagnostics:Record<string,unknown>;
 settings:{dictionaryEnabled:boolean;dictionaryProject:string};
 syncMeetingToActiveFile?():Promise<boolean>;
 openCorrectionCandidates():Promise<void>;
 openRetranscriptionCandidates():Promise<void>;
 markSuspect(id:string):Promise<void>;
 retranscribeSegment(id:string):Promise<void>;
 recordingFile():Promise<string>;
 dictionary():LocalDictionary;
 dictionaryChanged():Promise<void>;
 exportDictionary(format:'json'|'csv'):Promise<void>;
 reviewApply(id:string,revision:number,before:string,text:string,speaker:string):Promise<void>;
 reviewKeep(id:string,revision:number):Promise<void>;
 reviewUndo(id:string):Promise<void>;
 connectCandidate(id:string,speaker:string):Promise<void>;
 exportDiagnostics():Promise<void>;
 exportEvaluation():Promise<void>;
}
function field(container:HTMLElement,name:string){const label=container.createEl('label',{cls:'lm-form-field'});label.createSpan({text:name});return label;}
function button(parent:HTMLElement,text:string,fn:()=>Promise<void>|void,cls=''){const b=parent.createEl('button',{text,cls,attr:{type:'button'}});b.addEventListener('click',()=>{if(b.disabled)return;b.disabled=true;Promise.resolve().then(fn).catch(e=>new Notice(String(e))).finally(()=>{b.disabled=false;});});return b;}
const scopeLabels=()=>({meeting:i18nT('불러온 회의'),project:i18nT('선택한 프로젝트'),vault:i18nT('현재 Vault'),personal:i18nT('개인 기기')});
const policyLabels=()=>({hint:i18nT('표기 보관 (자동 교정 안 함)'),normalize:i18nT('허용한 별칭 표기 통일'),suggest:i18nT('교정 제안')});

export class DictionaryModal extends Modal {
 private generation=0;private query='';
 constructor(app:App,private host:QualityHost){super(app);}
 onOpen(){this.setTitle(i18nT('회의 사전'));this.modalEl.addClass('lm-quality-modal');void this.load();}
 onClose(){this.generation++;}
 private async load(){
  const generation=++this.generation;
  try{
   const data=await this.host.dictionary().request({type:'list',project:this.host.settings.dictionaryProject,meeting:this.host.meeting?.id??'',enabled:this.host.settings.dictionaryEnabled});
   if(generation!==this.generation)return;this.render(data);
  }catch(e){if(generation===this.generation){this.contentEl.empty();this.contentEl.createEl('p',{text:String(e),cls:'lm-form-error'});button(this.contentEl,i18nT('다시 시도'),()=>this.load());}}
 }
 private render(data:DictionaryData){
  const root=this.contentEl;root.empty();const toolbar=root.createDiv({cls:'lm-quality-toolbar'});
  const enabled=field(toolbar,i18nT('인식에 사전 사용')).createEl('input',{type:'checkbox'});enabled.checked=this.host.settings.dictionaryEnabled;
  enabled.addEventListener('change',()=>{this.host.settings.dictionaryEnabled=enabled.checked;void this.host.dictionaryChanged().then(()=>this.load()).catch(e=>new Notice(String(e)));});
  const project=field(toolbar,i18nT('프로젝트')).createEl('select');project.createEl('option',{text:i18nT('프로젝트 선택 안 함'),value:''});
  for(const p of data.projects)project.createEl('option',{text:p.name,value:p.id});project.value=this.host.settings.dictionaryProject;
  project.addEventListener('change',()=>{this.host.settings.dictionaryProject=project.value;void this.host.dictionaryChanged().then(()=>this.load()).catch(e=>new Notice(String(e)));});
  const actions=root.createDiv({cls:'lm-quality-toolbar'});
  button(actions,i18nT('반복 오인식 후보'),()=>this.host.openCorrectionCandidates());
  button(actions,i18nT('용어 추가'),()=>new TermModal(this.app,this.host,data,undefined,()=>this.load()).open(),'mod-cta');
  const name=actions.createEl('input',{type:'text',attr:{placeholder:i18nT('새 프로젝트 이름'),'aria-label':i18nT('새 프로젝트 이름'),maxlength:'80'}});
  button(actions,i18nT('프로젝트 추가'),async()=>{await this.host.dictionary().request({type:'project',name:name.value});await this.load();});
  const info=root.createEl('p',{cls:'lm-hint',text:i18nTf`활성 용어 ${data.snapshot.terms.length}개 · 용어 목록의 전사 복창을 막기 위해 ASR 프롬프트 주입은 중지했습니다. 확인한 별칭의 표기 교정은 유지하며 이후 발언부터 적용됩니다. 이름 사전은 목소리를 등록하지 않습니다.`});
  if(data.snapshot.conflicts.length)info.setText(info.textContent+i18nTf` 별칭 충돌 ${data.snapshot.conflicts.length}개는 자동 교정하지 않습니다.`);
  const search=field(root,i18nT('용어 검색')).createEl('input',{type:'search',value:this.query});
  const list=root.createDiv({cls:'lm-quality-list'});
  const draw=()=>{
   list.empty();const q=this.query.normalize('NFC').toLowerCase();
   const visible=data.terms.filter(t=>[t.canonical,...t.pronunciations,...t.observedErrors].join(' ').toLowerCase().includes(q));
   if(!visible.length)list.createEl('p',{text:i18nT('등록된 용어가 없습니다. 필요한 업무 용어부터 추가하세요.'),cls:'lm-hint'});
   for(const t of visible.slice(0,200)){
    const row=list.createDiv({cls:'lm-term-row'});const text=row.createDiv();text.createEl('strong',{text:t.canonical});
    text.createEl('p',{text:`${scopeLabels()[t.scope.kind]} · ${policyLabels()[t.postprocess]} · ${t.enabled?i18nT('사용'):i18nT('사용 안 함')}${t.pronunciations.length?' · '+t.pronunciations.join(', '):''}`,cls:'lm-hint'});
    button(row,i18nT('수정'),()=>new TermModal(this.app,this.host,data,t,()=>this.load()).open());
    button(row,t.enabled?i18nT('끄기'):i18nT('켜기'),async()=>{await this.host.dictionary().request({type:'save',term:{...t,enabled:!t.enabled}});await this.host.dictionaryChanged();await this.load();});
   }
   if(visible.length>200)list.createEl('p',{text:i18nT('200개까지 표시합니다. 검색어를 입력해 범위를 줄여 주세요.'),cls:'lm-hint'});
  };search.addEventListener('input',()=>{this.query=search.value;draw();});draw();
  const transfer=root.createDiv({cls:'lm-quality-toolbar'});
  button(transfer,i18nT('전체 사전 JSON 내보내기'),()=>this.host.exportDictionary('json'));button(transfer,i18nT('CSV 내보내기'),()=>this.host.exportDictionary('csv'));
  const file=transfer.createEl('input',{type:'file',attr:{accept:'.json,application/json','aria-label':i18nT('사전 JSON 가져오기')}});
  file.addEventListener('change',()=>{void (async()=>{
   const selected=file.files?.[0];if(!selected)return;if(selected.size>2_000_000)throw new Error(i18nT('2MB 이하의 JSON만 가져올 수 있습니다.'));
   const value:unknown=JSON.parse(await selected.text());
   const preview=await this.host.dictionary().request<{accepted:number;skipped:string[];preview:Term[]}>({type:'import_preview',data:value});
   new ImportModal(this.app,preview,async()=>{await this.host.dictionary().request({type:'import_commit',data:value});await this.host.dictionaryChanged();await this.load();}).open();
  })().catch(e=>new Notice(String(e))).finally(()=>{file.value='';});});
 }
}
class ImportModal extends Modal {
 constructor(app:App,private preview:{accepted:number;skipped:string[];preview:Term[]},private apply:()=>Promise<void>){super(app);}
 onOpen(){this.setTitle(i18nT('사전 가져오기 확인'));this.contentEl.createEl('p',{text:i18nTf`현재 Vault에 ${this.preview.accepted}개를 추가합니다. 기존 용어 ${this.preview.skipped.length}개는 유지합니다.`});this.contentEl.createEl('p',{text:this.preview.preview.slice(0,30).map(t=>t.canonical).join(', '),cls:'lm-hint'});button(this.contentEl,i18nT('추가'),async()=>{await this.apply();this.close();},'mod-cta');button(this.contentEl,i18nT('취소'),()=>this.close());}
}
export class TermModal extends Modal {
 constructor(app:App,private host:QualityHost,private data:DictionaryData,private term?:Term,private changed?:()=>Promise<void>,private selection='',private seed?:{canonical:string;observedErrors:string[]}){super(app);}
 onOpen(){
  this.setTitle(this.term?i18nT('용어 수정'):i18nT('용어 추가'));this.modalEl.addClass('lm-editor-modal');const root=this.contentEl,t=this.term;
  const canonical=field(root,i18nT('표준 표기')).createEl('input',{type:'text',value:t?.canonical??this.seed?.canonical??'',attr:{maxlength:'80',placeholder:i18nT('예: OpenSearch')}});
  const aliases=field(root,i18nT('발음과 별칭 · 쉼표로 구분')).createEl('input',{type:'text',value:t?.pronunciations.join(', ')??''});
  const errors=field(root,i18nT('확인한 오인식 · 쉼표로 구분')).createEl('input',{type:'text',value:t?.observedErrors.join(', ')??this.seed?.observedErrors.join(', ')??this.selection});
  const category=field(root,i18nT('종류')).createEl('select');for(const [value,text] of Object.entries({technical:i18nT('기술 용어'),organization:i18nT('기관'),product:i18nT('제품'),person:i18nT('인명'),abbreviation:i18nT('약어'),other:i18nT('기타')}))category.createEl('option',{value,text});category.value=t?.category??'technical';
  const scope=field(root,i18nT('적용 범위')).createEl('select');for(const [value,text] of Object.entries(scopeLabels())){const o=scope.createEl('option',{value,text});o.disabled=(value==='meeting'&&!this.host.meeting)||(value==='project'&&!this.host.settings.dictionaryProject);}scope.value=t?.scope.kind??'vault';
  const policy=field(root,i18nT('적용 방법')).createEl('select');for(const [value,text] of Object.entries(policyLabels()))policy.createEl('option',{value,text});policy.value=t?.postprocess??'hint';
  const hint=field(root,i18nT('인식 힌트 대상 (현재 프롬프트 주입 중지)')).createEl('input',{type:'checkbox'});hint.checked=t?.recognitionHint??true;hint.disabled=true;
  root.createEl('p',{text:i18nT('오인식은 기본적으로 교정 후보입니다. 숫자·담당자·기한은 자동으로 추측하지 않습니다.'),cls:'lm-hint'});
  const error=root.createDiv({cls:'lm-form-error',attr:{role:'alert'}}),actions=root.createDiv({cls:'lm-form-actions'});
  button(actions,i18nT('저장'),async()=>{
   try{
    const kind=scope.value as Term['scope']['kind'];const id=kind==='meeting'?this.host.meeting?.id:kind==='project'?this.host.settings.dictionaryProject:kind==='vault'?this.host.dictionary().vaultId:'shared';if(!id)throw new Error(i18nT('적용할 회의 또는 프로젝트를 선택해 주세요.'));
    const split=(s:string)=>s.split(/[,\n]/).map(x=>x.trim()).filter(Boolean);
    await this.host.dictionary().request({type:'save',term:{...t,canonical:canonical.value,pronunciations:split(aliases.value),observedErrors:split(errors.value),contextTags:t?.contextTags??[],category:category.value,scope:{kind,id},postprocess:policy.value,recognitionHint:hint.checked,confirmedByUser:true,enabled:t?.enabled??true}});
    await this.host.dictionaryChanged();await this.changed?.();this.close();
   }catch(e){error.setText(String(e));}
  },'mod-cta');
  if(t)button(actions,i18nT('삭제'),async()=>new DeleteTermModal(this.app,t.canonical,async()=>{await this.host.dictionary().request({type:'delete',id:t.id});await this.host.dictionaryChanged();await this.changed?.();this.close();}).open());
  button(actions,i18nT('취소'),()=>this.close());window.setTimeout(()=>canonical.focus(),0);
 }
}
class DeleteTermModal extends Modal {
 constructor(app:App,private name:string,private apply:()=>Promise<void>){super(app);}
 onOpen(){this.setTitle(i18nT('사전 용어 삭제'));this.contentEl.createEl('p',{text:i18nTf`“${this.name}” 항목을 삭제합니다. 기존 회의의 사전 스냅샷과 원문은 남습니다.`});button(this.contentEl,i18nT('삭제'),async()=>{await this.apply();this.close();});button(this.contentEl,i18nT('취소'),()=>this.close());}
}
export class ReviewModal extends Modal {
 private limit=30;private filter='grouped';private closed=false;
 constructor(app:App,private host:QualityHost){super(app);}
 onOpen(){
  this.setTitle(i18nT('발언 검토'));this.modalEl.addClass('lm-quality-modal');
  void Promise.resolve(this.host.syncMeetingToActiveFile?.()).catch(()=>false).finally(()=>{if(!this.closed)this.render();});
 }
 onClose(){this.closed=true;}
 private render(){
  const root=this.contentEl;root.empty();const m=this.host.meeting;if(!m){root.createEl('p',{text:i18nT('불러온 회의가 없습니다.')});return;}
  root.createEl('p',{text:i18nTf`대상 회의록: ${m.note}`,cls:'lm-target-path'});
  const tools=root.createDiv({cls:'lm-quality-toolbar'});const filter=field(tools,i18nT('표시 범위')).createEl('select');
  for(const [value,text] of Object.entries({grouped:i18nT('종류별 모아보기'),pending:i18nT('미확인 발언 펼쳐보기'),speaker:i18nT('화자 미확정과 동시 발언'),terms:i18nT('용어 교정 후보'),retranscription:i18nT('재전사 후보 발언'),all:i18nT('모든 발언')}))filter.createEl('option',{value,text});filter.value=this.filter;
  filter.addEventListener('change',()=>{this.filter=filter.value;this.limit=30;this.render();});button(tools,i18nT('새로고침'),()=>this.render());button(tools,i18nT('재전사 후보'),()=>this.host.openRetranscriptionCandidates());button(tools,i18nT('반복 오인식 후보'),()=>this.host.openCorrectionCandidates());
  const advanced=root.createEl('details');advanced.createEl('summary',{text:i18nT('진단 · 평가 도구')});button(advanced,i18nT('진단 내보내기'),()=>this.host.exportDiagnostics());button(advanced,i18nT('평가용 정답 양식'),()=>this.host.exportEvaluation());
  if(this.filter==='grouped'){
   root.createEl('p',{text:i18nT('검토는 선택 사항입니다. 반복된 항목은 묶어 두었으며 녹음이나 정리를 막지 않습니다.'),cls:'lm-hint'});
   for(const c of candidateGroups(m)){const box=root.createEl('details',{cls:'lm-review-group'});box.createEl('summary',{text:i18nTf`${c.label} · 참여자 연결 · ${c.segments.length}개 발언`});box.createEl('p',{text:i18nT('같은 사람으로 보이는 음성 그룹입니다. 기존 참여자와 연결하거나 이름을 입력해 추가하세요.'),cls:'lm-hint'});const select=box.createEl('select',{attr:{'aria-label':i18nT('연결할 참여자')}});select.createEl('option',{value:'',text:i18nT('참여자 선택')});for(const id of participantIds(m).filter(id=>id!==c.id))select.createEl('option',{value:id,text:speakerName({...c.segments[0]!,speaker:id},m.speakers)});const input=field(box,i18nT('새 참여자 이름 (선택)')).createEl('input',{type:'text',attr:{maxlength:'60'}});button(box,i18nT('참여자 연결'),async()=>{await this.host.connectCandidate(c.id,input.value.trim()?'name:'+input.value.trim():select.value);this.render();});}
   const groups=reviewGroups(m);if(!groups.length)root.createEl('p',{text:i18nT('추가로 확인할 항목이 없습니다.'),cls:'lm-empty'});
   for(const g of groups){if(g.key.startsWith('candidate:'))continue;const box=root.createEl('details',{cls:'lm-review-group'});box.createEl('summary',{text:i18nTf`${g.label} · ${g.segments.length}개 발언`});for(const s of g.segments.slice(0,this.limit)){const row=box.createDiv({cls:'lm-review-row'});row.createEl('p',{text:`${timestamp(s.start)} · ${s.text.slice(0,160)}`});button(row,i18nT('듣고 수정'),()=>new ReviewDetail(this.app,this.host,structuredClone(s),()=>this.render()).open());}if(g.segments.length>this.limit)button(box,i18nT('더 보기'),()=>{this.limit+=30;this.render();});}
   return;
  }
  const segments=m.segments.filter(s=>this.filter==='all'||this.filter==='retranscription'&&!!s.retranscription||this.filter==='speaker'&&(['unknown','overlap'].includes(s.speaker)||s.speakerState==='unknown')||this.filter==='terms'&&s.suggestions?.some(c=>c.state==='suggested')||this.filter==='pending'&&needsReview(s));
  root.createEl('p',{text:i18nTf`${segments.length}개 발언 · 원음과 비교해 확인하세요. 직접 수정한 본문은 자동 교정하지 않습니다.`,cls:'lm-hint'});
  const list=root.createDiv({cls:'lm-quality-list'});
  for(const s of segments.slice(0,this.limit)){
   const row=list.createDiv({cls:'lm-review-row'});row.createEl('strong',{text:`${timestamp(s.start)} · ${speakerName(s,m.speakers)}${s.textState==='provisional'?i18nT(' · 잠정'):''}`});row.createEl('p',{text:s.text});
   row.createEl('p',{text:s.reviewReasons?.map(reason=>i18nT(reason)).join(' · ')||i18nT('전사와 화자를 확인할 수 있습니다.'),cls:'lm-hint'});
   button(row,i18nT('원음과 교정 보기'),()=>new ReviewDetail(this.app,this.host,structuredClone(s),()=>this.render()).open());
  }
  if(segments.length>this.limit)button(root,i18nT('30개 더 보기'),()=>{this.limit+=30;this.render();});
 }
}
class ReviewDetail extends Modal {
 private audio?:HTMLAudioElement;private url?:string;private closed=false;
 constructor(app:App,private host:QualityHost,private segment:Segment,private changed:()=>void){super(app);}
 onOpen(){
  const s=this.segment,m=this.host.meeting!;this.setTitle(i18nTf`${timestamp(s.start)} 발언 검토`);this.modalEl.addClass('lm-editor-modal');const root=this.contentEl;
  root.createEl('p',{text:`${timestamp(s.start)}–${timestamp(s.end)} · ${s.textState==='provisional'?i18nT('잠정 전사'):i18nT('전사 결과')}`,cls:'lm-hint'});
  const player=root.createDiv({cls:'lm-quality-player'});
  const headphones=field(player,i18nT('녹음 중에는 헤드폰으로 재생합니다')).createEl('input',{type:'checkbox'});
  button(player,i18nT('이 구간 원음 재생'),async()=>{
   if(this.host.bridge&&!headphones.checked)throw new Error(i18nT('스피커 소리가 다시 녹음될 수 있습니다. 녹음을 마치거나 헤드폰을 확인해 주세요.'));
   this.audio?.pause();if(this.url){URL.revokeObjectURL(this.url);this.url=undefined;}
   const range=segmentPlaybackRange(s,m.segments);
   const pcm=await audioRange(await this.host.recordingFile(),range.start,range.end,{paddingMs:0,maxDurationMs:Math.max(1,range.end-range.start)});
   if(this.closed)return;
   this.url=URL.createObjectURL(new Blob([pcm as BlobPart],{type:'audio/wav'}));
   this.audio??=player.createEl('audio',{attr:{controls:'true','aria-label':i18nT('발언 원음')}});this.audio.src=this.url;await this.audio.play();
  });
  if(s.rawText)root.createEl('p',{text:i18nT('인식 원문: ')+s.rawText,cls:'lm-raw-transcript'});
  const text=field(root,i18nT('노트에 적용할 대사')).createEl('textarea',{text:s.text,attr:{rows:'5',maxlength:'10000'}});
  if(s.rawText&&s.rawText!==s.text)button(root,i18nT('인식 원문으로 바꾸기'),()=>{text.value=s.rawText!;});
  if(s.textState==='provisional'){text.readOnly=true;root.createEl('p',{text:i18nT('대사는 말이 끝난 뒤 교정할 수 있습니다. 지금은 화자를 지정할 수 있습니다.'),cls:'lm-hint'});}
  const speaker=field(root,i18nT('화자')).createEl('select');const ids=[...new Set(['unknown','overlap',...m.segments.map(x=>x.speaker),...Object.keys(m.speakers)])];
  for(const id of ids)speaker.createEl('option',{value:id,text:speakerName({...s,speaker:id},m.speakers)});speaker.value=s.speaker;
  if(s.candidates?.length)root.createEl('p',{text:i18nT('활동 근거: ')+s.candidates.map(c=>i18nTf`${speakerName({...s,speaker:c.speaker},m.speakers)} ${(c.activity*100).toFixed(0)}% / ${c.activeSeconds.toFixed(1)}초`).join(' · ')+i18nT(' · 신원 정확도 수치가 아닙니다.'),cls:'lm-hint'});
  for(const c of s.suggestions??[]){
   if(c.state==='suggested')button(root,i18nTf`${c.before} → ${c.after} 제안 넣기`,()=>{if(text.value!==s.text||text.value.slice(c.start,c.end)!==c.before)throw new Error(i18nT('수정된 대사를 확인한 뒤 직접 교정해 주세요.'));text.value=text.value.slice(0,c.start)+c.after+text.value.slice(c.end);});
   else if(c.state==='applied')root.createEl('p',{text:i18nTf`표기 통일: ${c.before} → ${c.after} · 원문은 위에 보존됩니다.`,cls:'lm-hint'});
  }
  if(this.host.bridge)button(root,s.suspect?i18nT('의심 구간 표시됨'):i18nT('종료 후 재전사할 의심 구간으로 표시'),()=>this.host.markSuspect(s.id));
  else{
   const retryBtn=button(root,i18nT('이 구간 다시 전사'),async()=>{
    retryBtn.setText(i18nT('재전사 중…'));
    try{
     await this.host.retranscribeSegment(s.id);
     const latest=this.host.meeting?.segments.find(x=>x.id===s.id);
     if(latest&&!this.closed){this.close();new ReviewDetail(this.app,this.host,structuredClone(latest),this.changed).open();}
    }finally{if(!this.closed)retryBtn.setText(i18nT('이 구간 다시 전사'));}
   });
  }
  if(s.retranscription){const c=s.retranscription;root.createEl('p',{text:i18nT('동일 구간 재전사 후보: ')+c.text});if(c.contextText)root.createEl('p',{text:i18nT('전후 발언을 포함한 참고 후보: ')+c.contextText,cls:'lm-hint'});if(s.textState!=='provisional'&&c.start===s.start&&c.end===s.end)button(root,i18nT('재전사 후보를 편집기에 넣기'),()=>{text.value=c.text;});root.createEl('p',{text:i18nT('후보는 자동 적용되지 않습니다. 대사와 화자를 확인한 뒤 교정 적용을 누르세요.'),cls:'lm-hint'});}
  const error=root.createDiv({cls:'lm-form-error',attr:{role:'alert'}}),actions=root.createDiv({cls:'lm-form-actions'});
  button(actions,i18nT('교정 적용'),async()=>{try{await this.host.reviewApply(s.id,s.revision??0,s.text,text.value,speaker.value);this.changed();this.close();}catch(e){error.setText(String(e));}},'mod-cta');
  button(actions,i18nT('현재 내용 유지하고 확인 완료'),async()=>{try{await this.host.reviewKeep(s.id,s.revision??0);this.changed();this.close();}catch(e){error.setText(String(e));}});
  if(s.history?.length)button(actions,i18nT('직전 교정 되돌리기'),async()=>{try{await this.host.reviewUndo(s.id);this.changed();this.close();}catch(e){error.setText(String(e));}});
 }
 onClose(){this.closed=true;this.audio?.pause();if(this.url){URL.revokeObjectURL(this.url);this.url=undefined;}}
}
