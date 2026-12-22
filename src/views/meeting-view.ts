import {tf as i18nTf} from '../i18n';
import {t as i18nT} from '../i18n';
import {App,ItemView,Modal,Notice,Setting,TFile,WorkspaceLeaf,setIcon} from 'obsidian';
import {randomUUID} from 'node:crypto';
import {Meeting,speakerName,timestamp} from '../model';
import {needsReview} from '../quality-model';
import {compactStatus,isUnconfirmedSpeaker,participantIds,speakerModelSummary,speakerDetectionSummary,speakerProcessingSummary} from '../meeting-presentation';
import {mountNavigation,createNavigationPanel} from '../ui-navigation';
import {TaskModal} from '../calendar';
import {AIControlsModal,AIHost,SummaryTargetInfo} from '../ai-ui';
import {LocalRuntime,runtimeLabels} from '../local-runtime';
import {DictionaryModal,QualityHost,ReviewModal} from '../quality-ui';
import {VoiceProfilesModal} from '../voice-profile-ui';
import {VoiceFeatures,VoiceProfiles} from '../voice-profiles';

export const VIEW='local-meeting-controls';

export interface MeetingViewHost extends AIHost, QualityHost {
  app:App;
  meeting?:Meeting;
  bridge?:unknown;
  state:string;
  pending:number;
  lag:number;
  error:string;
  silenceWarning?:string;
  typingPaused:boolean;
  diagnostics:Record<string,unknown>;
  isStopping:boolean;
  isAIProcessing:boolean;
  localSupportMissing:boolean;
  localSupportMessage:string;
  localRuntimeMissing:string[];
  postprocessQueueLabel?:string;
  settings:AIHost['settings'] & QualityHost['settings'] & {
    showTime:boolean;
    meetingFolder:string;
    lastSession:string;
  };
  refresh(force?:boolean):void;
  clearError():void;
  guard(action:()=>Promise<void>):Promise<void>;
  toggleControls():Promise<void>;
  toggleRecording():void;
  toggleTime():Promise<void>;
  openCalendar():void;
  openPostprocess():Promise<void>;
  openErrorLog():Promise<void>;
  summaryTarget():SummaryTargetInfo;
  openTimedNotes():Promise<void>;
  numberUnknownSpeakers():Promise<void>;
  updateSpeaker(id:string,name:string):Promise<void>;
  assignSpeaker(segmentId:string,speaker:string):void;
  deleteParticipant(id:string,target:string):Promise<void>;
  restoreRemovedGroups():Promise<void>;
  openRecordingFolder():Promise<void>;
  openDeleteMeetingDialog():void;
  recover():Promise<void>;
  reanalyseSpeakers():Promise<void>;
  voiceProfiles():VoiceProfiles;
  voiceFeatures():Promise<VoiceFeatures|null>;
  confirmVoiceCluster(cluster:string,profileId:string):Promise<void>;
}

function participantLabel(id:string,meeting:Meeting){
  return speakerName({id:'',speaker:id,text:'',start:0,end:0},meeting.speakers);
}

export class ParticipantModal extends Modal {
  constructor(app:App,private plugin:MeetingViewHost,private onAdded?:(id:string)=>void){super(app);}
  onOpen(){
    this.setTitle(i18nT('참여자 추가'));
    this.modalEl.addClass('lm-editor-modal');
    const form=this.contentEl.createEl('form');
    const label=form.createEl('label',{cls:'lm-form-field'});
    label.createSpan({text:i18nT('참여자 이름')});
    const input=label.createEl('input',{type:'text',attr:{placeholder:i18nT('예: 김민수'),maxlength:'60'}});
    form.createEl('p',{text:i18nT('참여자를 추가한 뒤 발언의 화자를 이 이름으로 변경할 수 있습니다.'),cls:'lm-hint'});
    const error=form.createDiv({cls:'lm-form-error',attr:{role:'alert'}});
    const actions=form.createDiv({cls:'lm-form-actions'});
    const cancel=actions.createEl('button',{type:'button',text:i18nT('취소')});
    cancel.addEventListener('click',()=>this.close());
    const save=actions.createEl('button',{type:'submit',text:i18nT('참여자 추가'),cls:'mod-cta'});
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if(save.disabled)return;
      if(!input.value.trim()){error.setText(i18nT('이름을 입력해 주세요.'));input.focus();return;}
      const id='manual_'+randomUUID();
      save.disabled=true;save.setText(i18nT('저장 중…'));error.setText('');
      void this.plugin.updateSpeaker(id,input.value).then(()=>{this.onAdded?.(id);this.close();}).catch(e=>{error.setText(String(e));save.disabled=false;save.setText(i18nT('참여자 추가'));});
    });
    window.setTimeout(()=>{if(input.isConnected)input.focus();},0);
  }
}

export class RemoveParticipantModal extends Modal {
  constructor(app:App,private plugin:MeetingViewHost,private id:string,private connecting=false){super(app);}
  onOpen(){
    const m=this.plugin.meeting;if(!m)return;
    this.setTitle(this.connecting?i18nT('음성 그룹을 참여자에 연결'):i18nT('참여자 삭제 또는 발언 합치기'));
    const count=m.segments.filter(s=>s.speaker===this.id).length;
    this.contentEl.createEl('p',{text:i18nTf`${participantLabel(this.id,m)} · 연결된 발언 ${count}개. 발언 내용과 녹음은 유지됩니다.`});
    const select=this.contentEl.createEl('select',{attr:{'aria-label':this.connecting?i18nT('연결할 참여자'):i18nT('삭제 후 발언을 배정할 참여자')}});
    select.createEl('option',{value:'',text:i18nT('대상을 선택하세요')});
    if(!this.connecting)select.createEl('option',{value:'unknown',text:i18nT('발언을 화자 미확정으로 변경')});
    for(const id of participantIds(m).filter(x=>x!==this.id))select.createEl('option',{value:id,text:participantLabel(id,m)});
    const error=this.contentEl.createDiv({cls:'lm-form-error',attr:{role:'alert'}});
    const actions=this.contentEl.createDiv({cls:'lm-form-actions'});
    const cancel=actions.createEl('button',{text:i18nT('취소')});
    cancel.addEventListener('click',()=>this.close());
    const label=this.connecting?i18nT('선택한 참여자에 연결'):i18nT('삭제하고 선택한 화자로 변경');
    const b=actions.createEl('button',{text:label,cls:'mod-cta'});
    b.disabled=true;
    select.addEventListener('change',()=>{b.disabled=!select.value;});
    b.addEventListener('click',()=>{
      if(b.disabled||!select.value)return;
      b.disabled=true;select.disabled=true;b.setText(i18nT('저장 중…'));error.setText('');
      void this.plugin.deleteParticipant(this.id,select.value).then(()=>this.close()).catch(e=>error.setText(String(e))).finally(()=>{b.disabled=!select.value;select.disabled=false;b.setText(label);});
    });
  }
}

export class MeetingView extends ItemView {
  private navigationDispose?:()=>void;
  private activePanel='lm-panel-meeting';
  private fingerprint='';
  private stateEl?:HTMLElement;
  private queueEl?:HTMLElement;
  private lagEl?:HTMLElement;
  private editingHint?:HTMLElement;
  private diagnosticsEl?:HTMLElement;
  private recordEl?:HTMLButtonElement;
  private recordIcon?:HTMLElement;
  private recordLabel?:HTMLElement;
  private bgQueueEl?:HTMLElement;
  private silenceEl?:HTMLElement;
  private aiProgressEl?:HTMLElement;
  private aiProgressLabelEl?:HTMLElement;

  constructor(leaf:WorkspaceLeaf,private plugin:MeetingViewHost){super(leaf);}
  getViewType(){return VIEW;}
  getDisplayText(){return i18nT('로컬 회의록');}
  getIcon(){return 'mic';}
  async onOpen(){this.render();}
  async onClose(){this.navigationDispose?.();window.setTimeout(()=>this.plugin.refresh(),0);}

  render(force=false){
    const p=this.plugin,meeting=p.meeting,active=p.app.workspace.getActiveFile();
    if(this.recordEl){
      const key=p.isStopping?'stopping':p.bridge?'recording':'idle';
      if(this.recordEl.dataset.state!==key){
        this.recordEl.dataset.state=key;
        setIcon(this.recordIcon!,p.bridge?'square':'mic');
        this.recordLabel!.setText(p.isStopping?i18nT('남은 발언 처리 중…'):p.bridge?i18nT('녹음 종료'):i18nT('새 회의록 만들고 녹음 시작'));
        this.recordEl.toggleClass('mod-cta',!p.bridge);
      }
      this.recordEl.disabled=p.isStopping;
    }
    this.editingHint?.setText(p.typingPaused?i18nT('한글 조합 중 · 입력이 끝나면 전사를 반영합니다.'):i18nT('전사 중에도 필기할 수 있습니다. 커서와 직접 수정한 내용은 유지됩니다.'));
    const displayState=p.bridge?p.state:compactStatus(p.state,false,false,p.isAIProcessing,p.error,!!meeting?.segments.length);
    this.stateEl?.setText(displayState);
    if(this.aiProgressEl){
      this.aiProgressEl.hidden=!p.isAIProcessing;
      if(p.isAIProcessing)this.aiProgressLabelEl?.setText(p.aiProgressText||p.state||i18nT('AI 문서 정리 중…'));
    }
    if(this.bgQueueEl){
      this.bgQueueEl.hidden=!p.postprocessQueueLabel;
      this.bgQueueEl.setText(p.postprocessQueueLabel??'');
    }
    if(this.silenceEl){
      this.silenceEl.hidden=!p.silenceWarning;
      this.silenceEl.setText(p.silenceWarning??'');
    }
    if(this.queueEl?.parentElement?.parentElement)this.queueEl.parentElement.parentElement.hidden=!p.bridge||p.pending===0&&p.lag===0;
    this.queueEl?.setText(i18nTf`${p.pending}개`);
    this.lagEl?.setText(i18nTf`${p.lag.toFixed(0)}초`);
    const diag=Object.fromEntries(Object.entries(p.diagnostics).map(([key,value])=>[key,typeof value==='string'||typeof value==='number'||typeof value==='boolean'?value:'—']));
    const liveInfo=diag.diarizationRealtime?i18nTf`\n잠정 화자 분석 · 지연 ${diag.liveSpeakerLagSeconds??'—'}초${diag.liveSpeakerError?' · '+String(diag.liveSpeakerError):''}`:'';
    const diagnosticText=typeof diag.device==='string'?i18nTf`${diag.device} · ${diag.sampleRate??16000}Hz · ${diag.channels??1}채널\n입력 ${diag.rmsDbfs??'—'}dBFS · 클리핑 ${diag.clippedSamples??0}샘플 · 입력 오류 ${diag.inputErrors??0}${liveInfo}`:i18nT('녹음을 시작하면 입력 장치와 레벨을 확인할 수 있습니다.');
    this.diagnosticsEl?.setText(diagnosticText);
    const fingerprint=JSON.stringify([!!p.bridge,p.isStopping,p.isAIProcessing,p.localSupportMessage,p.localRuntimeMissing.join(','),p.error,p.silenceWarning??'',p.postprocessQueueLabel??'',p.settings.showTime,p.settings.dictionaryEnabled,p.settings.meetingFolder,meeting?.segments.filter(needsReview).length,active?.path,meeting?.note,meeting?.segments.slice(-20),meeting?.speakers]);
    if(!force&&this.fingerprint===fingerprint)return;
    if(!force&&this.contentEl.contains(this.contentEl.ownerDocument.activeElement)&&['INPUT','SELECT','TEXTAREA'].includes(this.contentEl.ownerDocument.activeElement?.tagName??''))return;
    this.fingerprint=fingerprint;
    const container=this.contentEl,scroll=container.scrollTop;
    const folds=new Map(Array.from(container.querySelectorAll<HTMLDetailsElement>('details')).map(d=>[d.dataset.section,d.open]));
    this.navigationDispose?.();
    container.empty();
    container.addClass('lm-panel');
    const heading=container.createDiv({cls:'lm-panel-heading'});
    heading.createEl('h3',{text:i18nT('회의록')});
    const minimize=heading.createEl('button',{cls:'lm-icon-button',attr:{'aria-label':i18nT('상세 보기 최소화'),title:i18nT('최소화')}});
    setIcon(minimize,'minimize-2');
    minimize.addEventListener('click',()=>{void p.toggleControls();});
    const status=container.createDiv({cls:'lm-session-state'+(p.bridge?' is-running':'')});
    status.createSpan({cls:'lm-connection-dot'});
    this.stateEl=status.createSpan({text:displayState,attr:{role:'status','aria-live':'polite'}});
    this.aiProgressEl=container.createDiv({cls:'lm-ai-progress',attr:{role:'status','aria-live':'polite'}});
    const aiProgressHead=this.aiProgressEl.createDiv({cls:'lm-ai-progress-head'});
    const aiSpinner=aiProgressHead.createSpan({cls:'lm-spinner'});
    setIcon(aiSpinner,'loader-2');
    this.aiProgressLabelEl=aiProgressHead.createSpan({text:p.aiProgressText||p.state||i18nT('AI 문서 정리 중…')});
    this.aiProgressEl.createDiv({cls:'lm-progress-bar'}).createDiv({cls:'lm-progress-bar-fill'});
    this.aiProgressEl.hidden=!p.isAIProcessing;
    this.bgQueueEl=container.createDiv({cls:'lm-hint',attr:{role:'status','aria-live':'polite'}});
    this.bgQueueEl.hidden=!p.postprocessQueueLabel;
    this.bgQueueEl.setText(p.postprocessQueueLabel??'');
    this.silenceEl=container.createDiv({cls:'lm-error',attr:{role:'alert'}});
    this.silenceEl.hidden=!p.silenceWarning;
    this.silenceEl.setText(p.silenceWarning??'');
    if(!p.bridge&&(p.localSupportMissing||p.localRuntimeMissing.length)){
      const missingText=p.localSupportMissing
        ?p.localSupportMessage
        :i18nTf`로컬 음성 엔진 준비 필요: ${p.localRuntimeMissing.map(k=>runtimeLabels(p.settings.locale)[k as keyof LocalRuntime]??k).join(' · ')} (설정에서 다시 연결)`;
      container.createDiv({cls:'lm-error',text:missingText,attr:{role:'status'}});
    }
    const record=container.createEl('button',{cls:'lm-primary-control'+(!p.bridge?' mod-cta':''),attr:{title:i18nT('녹음 시작 / 종료')}});
    this.recordEl=record;
    record.dataset.state=p.isStopping?'stopping':p.bridge?'recording':'idle';
    this.recordIcon=record.createSpan();
    setIcon(this.recordIcon,p.bridge?'square':'mic');
    this.recordLabel=record.createSpan({text:p.isStopping?i18nT('남은 발언 처리 중…'):p.bridge?i18nT('녹음 종료'):i18nT('새 회의록 만들고 녹음 시작')});
    record.disabled=p.isStopping;
    record.addEventListener('click',()=>p.toggleRecording());
    const target=container.createDiv({cls:'lm-recording-target'});
    const workTarget=p.summaryTarget();
    if(p.bridge&&meeting){
      target.createSpan({text:i18nT('기록 중인 노트 · ')});
      const note=target.createEl('button',{text:meeting.note.split('/').pop()?.replace(/\.md$/,'')??meeting.note});
      note.addEventListener('click',()=>{const f=p.app.vault.getAbstractFileByPath(meeting.note);if(f instanceof TFile)void p.app.workspace.getLeaf(false).openFile(f);});
      target.createDiv({text:meeting.note,cls:'lm-target-path'});
    }else if(workTarget.path){
      const prefix=workTarget.kind==='active-note'?i18nT('작업 대상 (열린 문서) · '):workTarget.kind==='session-summary'?i18nT('작업 대상 (원본 회의록) · '):workTarget.kind==='session-source'?i18nT('작업 대상 (회의록) · '):i18nT('최근 회의록 · ');
      target.createSpan({text:prefix});
      if(workTarget.exists){
        const note=target.createEl('button',{text:workTarget.title});
        note.addEventListener('click',()=>{void p.openNotePath(workTarget.path).catch(e=>new Notice(String(e)));});
      }else{
        target.createEl('strong',{text:i18nTf`${workTarget.title} (파일 없음)`});
        if(workTarget.sessionId&&p.restoreDeletedMeetingNote&&!workTarget.recordingActive){
          const restore=target.createEl('button',{text:i18nT('삭제된 회의록 복원')});
          restore.addEventListener('click',()=>{void p.guard(()=>p.restoreDeletedMeetingNote!());});
        }
      }
      target.createDiv({text:workTarget.path,cls:`lm-target-path${workTarget.exists?'':' is-missing'}`});
    }else target.setText(p.settings.meetingFolder?i18nTf`새 회의록은 ${p.settings.meetingFolder}/년-월-일/에 생성합니다.`:i18nT('시작 창에서 회의록을 저장할 기본 폴더를 지정하세요.'));
    this.editingHint=container.createDiv({cls:'lm-hint',attr:{role:'status','aria-live':'polite'}});
    this.editingHint.setText(p.typingPaused?i18nT('한글 조합 중 · 입력이 끝나면 전사를 반영합니다.'):i18nT('전사 중에도 필기할 수 있습니다. 커서와 직접 수정한 내용은 유지됩니다.'));
    const metrics=container.createDiv({cls:'lm-metrics'});
    metrics.hidden=!p.bridge||p.pending===0&&p.lag===0;
    const queue=metrics.createDiv({cls:'lm-metric'});
    this.queueEl=queue.createEl('strong',{text:i18nTf`${p.pending}개`});
    queue.createSpan({text:i18nT('처리 대기')});
    const lag=metrics.createDiv({cls:'lm-metric'});
    this.lagEl=lag.createEl('strong',{text:i18nTf`${p.lag.toFixed(0)}초`});
    lag.createSpan({text:i18nT('미처리 오디오 범위')});
    if(p.error){
      const error=container.createDiv({cls:'lm-error lm-error-banner',attr:{role:'alert'}});
      error.createSpan({text:p.error});
      const dismiss=error.createEl('button',{text:i18nT('닫기'),cls:'lm-button-quiet'});
      dismiss.addEventListener('click',()=>p.clearError());
    }
    new Setting(container).setName(i18nT('발언 시간 표시')).addToggle(t=>t.setValue(p.settings.showTime).onChange(()=>{void p.guard(()=>p.toggleTime());}));
    const quick=container.createDiv({cls:'lm-quick-actions'});
    quick.createEl('button',{text:i18nT('캘린더 열기'),attr:{title:i18nT('연결된 캘린더 열기')}}).addEventListener('click',()=>p.openCalendar());
    quick.createEl('button',{text:i18nT('할 일 추가')}).addEventListener('click',()=>new TaskModal(this.app).open());
    quick.createEl('button',{text:i18nT('처리 단계')}).addEventListener('click',()=>{void p.openPostprocess().catch(e=>new Notice(String(e)));});
    quick.createEl('button',{text:i18nT('필기 시점 검토')}).addEventListener('click',()=>{void p.openTimedNotes().catch(e=>new Notice(String(e)));});
    quick.createEl('button',{text:i18nT('AI 정리')}).addEventListener('click',()=>new AIControlsModal(this.app,p).open());
    quick.createEl('button',{text:i18nTf`회의 사전 · ${p.settings.dictionaryEnabled?i18nT('켜짐'):i18nT('꺼짐')}`}).addEventListener('click',()=>new DictionaryModal(this.app,p).open());
    quick.createEl('button',{text:i18nT('음성 프로필')}).addEventListener('click',()=>new VoiceProfilesModal(this.app,p).open());
    quick.createEl('button',{text:i18nT('기존 미확정 화자 번호 적용')}).addEventListener('click',()=>{void p.guard(()=>p.numberUnknownSpeakers());});
    quick.createEl('button',{text:i18nT('발언 검토')}).addEventListener('click',()=>new ReviewModal(this.app,p).open());
    const diagnostics=container.createEl('details');
    diagnostics.dataset.section='diagnostics';
    diagnostics.open=folds.get('diagnostics')??false;
    diagnostics.createEl('summary',{text:i18nT('입력 장치와 녹음 상태')});
    this.diagnosticsEl=diagnostics.createEl('p',{text:diagnosticText,cls:'lm-hint',attr:{style:'white-space:pre-line'}});
    diagnostics.createEl('button',{text:i18nT('오류 로그 보기')}).addEventListener('click',()=>{void p.openErrorLog().catch(e=>new Notice(String(e)));});
    if(meeting){
      const participants=container.createEl('details');
      participants.dataset.section='participants';
      participants.open=folds.get('participants')??false;
      const ids=participantIds(meeting),groups=ids.filter(id=>isUnconfirmedSpeaker(meeting,id));
      participants.createEl('summary',{text:i18nTf`참여자 · 이름 ${ids.length-groups.length}명 · 미연결 음성 그룹 ${groups.length}개`});
      const title=participants.createDiv({cls:'lm-section-title'});
      title.createSpan({text:i18nT('참여자와 음성 그룹')});
      const add=title.createEl('button',{cls:'lm-icon-button',attr:{'aria-label':i18nT('참여자 추가'),title:i18nT('참여자 추가')}});
      setIcon(add,'user-plus');
      add.addEventListener('click',()=>new ParticipantModal(this.app,p).open());
      if(active?.path!==meeting.note){
        participants.createEl('p',{text:i18nT('화자 변경은 연결된 원본 회의록에 적용됩니다. 현재 노트가 복사본이라면 자동으로 바뀌지 않습니다.'),cls:'lm-hint'});
        const original=participants.createEl('button',{text:i18nT('연결된 원본 회의록 열기')});
        original.addEventListener('click',()=>{const file=this.app.vault.getAbstractFileByPath(meeting.note);if(file instanceof TFile)void this.app.workspace.getLeaf(false).openFile(file);});
      }
      participants.createEl('p',{text:i18nT('입력한 인원은 화자 모델의 제한입니다. 미연결 음성 그룹을 이름에 합치거나 이름을 직접 지정하세요. 녹음 중에는 아래 발언별 화자 수정에서 표시된 발언을 지정할 수 있습니다.'),cls:'lm-hint'});
      if(meeting.speakerRefinement)participants.createEl('p',{text:i18nTf`화자 모델: ${speakerModelSummary(meeting)} · ${speakerDetectionSummary(meeting)}`,cls:'lm-hint'});
      if(!ids.length)participants.createEl('p',{text:i18nT('회의 종료 후 화자 구분이 끝나면 참여자가 표시됩니다.'),cls:'lm-hint'});
      for(const [index,id] of ids.entries()){
        const row=participants.createDiv({cls:'lm-participant-row'});
        row.createSpan({text:isUnconfirmedSpeaker(meeting,id)?i18nT('미연결 그룹'):meeting.segments.some(s=>s.speaker===id)?i18nT('참여자'):i18nT('연결 전'),cls:'lm-participant-label'});
        const input=row.createEl('input',{type:'text',value:participantLabel(id,meeting),attr:{'aria-label':i18nTf`참여자 ${index+1} 이름`,maxlength:'60'}});
        const save=row.createEl('button',{cls:'lm-icon-button',attr:{'aria-label':i18nTf`참여자 ${index+1} 이름 저장`,title:i18nT('이름 저장 · Enter')}});
        setIcon(save,'check');
        const apply=()=>{
          if(!input.value.trim()){new Notice(i18nT('화자 이름을 입력해 주세요.'));input.focus();return;}
          if(save.disabled)return;
          save.disabled=true;
          void p.updateSpeaker(id,input.value).then(()=>new Notice(i18nT('화자 이름을 저장했습니다.'))).catch(e=>new Notice(String(e),8000)).finally(()=>{save.disabled=false;});
        };
        save.addEventListener('click',apply);
        input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();apply();}});
        if(isUnconfirmedSpeaker(meeting,id)){
          const connect=row.createEl('button',{text:i18nT('연결'),attr:{'aria-label':i18nTf`${participantLabel(id,meeting)} 참여자에 연결`}});
          connect.disabled=!!p.bridge;
          connect.addEventListener('click',()=>new RemoveParticipantModal(this.app,p,id,true).open());
        }
        const remove=row.createEl('button',{cls:'lm-icon-button',attr:{'aria-label':i18nTf`${participantLabel(id,meeting)} 삭제 또는 합치기`,title:i18nT('삭제 또는 합치기')}});
        setIcon(remove,'trash-2');
        remove.disabled=!!p.bridge;
        remove.addEventListener('click',()=>new RemoveParticipantModal(this.app,p,id).open());
      }
      const restore=participants.createEl('button',{text:i18nT('삭제된 음성 그룹 복구')});
      restore.disabled=!!p.bridge;
      restore.addEventListener('click',()=>{void p.guard(()=>p.restoreRemovedGroups());});
      const details=container.createEl('details');
      details.dataset.section='speakers';
      details.open=folds.get('speakers')??false;
      details.createEl('summary',{text:i18nTf`발언별 화자 수정 · 최근 ${Math.min(20,meeting.segments.length)}개`});
      details.createEl('p',{text:i18nT('다르게 구분된 발언의 화자를 선택하면 노트에도 반영됩니다.'),cls:'lm-hint'});
      for(const segment of meeting.segments.slice(-20).reverse()){
        const row=details.createDiv({cls:'lm-utterance'});
        row.createEl('p',{text:`${p.settings.showTime?timestamp(segment.start)+' · ':''}${participantLabel(segment.speaker,meeting)}: ${segment.text}`});
        const select=row.createEl('select',{attr:{'aria-label':i18nTf`발언 화자 변경: ${segment.text.slice(0,35)}`}});
        for(const id of [...new Set(['unknown',...ids,'overlap',segment.speaker])])select.createEl('option',{value:id,text:participantLabel(id,meeting)});
        select.createEl('option',{value:'__new__',text:i18nT('+ 새 참여자 추가')});
        select.value=segment.speaker;
        select.addEventListener('change',()=>{
          if(select.value==='__new__'){select.value=segment.speaker;new ParticipantModal(this.app,p,id=>p.assignSpeaker(segment.id,id)).open();}
          else p.assignSpeaker(segment.id,select.value);
        });
      }
      const audio=container.createEl('button',{text:i18nT('녹음 파일 보기'),cls:'lm-button-quiet',attr:{title:i18nT('회의 전체 recording.wav 파일 보기')}});
      audio.addEventListener('click',()=>{void p.guard(()=>p.openRecordingFolder());});
    }
    const advanced=container.createEl('details');
    advanced.dataset.section='advanced';
    advanced.open=folds.get('advanced')??false;
    advanced.createEl('summary',{text:i18nT('세션 복구 · 단축키')});
    advanced.createEl('p',{text:i18nT('중단된 세션의 저장된 오디오를 다시 처리합니다.'),cls:'lm-hint'});
    const recover=advanced.createEl('button',{text:i18nT('마지막 세션 복구')});
    recover.disabled=!!p.bridge||!p.settings.lastSession;
    recover.addEventListener('click',()=>{void p.guard(()=>p.recover());});
    const refine=advanced.createEl('button',{text:i18nT('종료 후 화자 재분석')});
    refine.disabled=!!p.bridge||!meeting;
    refine.addEventListener('click',()=>{void p.guard(()=>p.reanalyseSpeakers());});
    const remove=advanced.createEl('button',{text:i18nT('회의와 녹음 함께 삭제'),cls:'mod-warning'});
    remove.disabled=!meeting||!!p.bridge;
    remove.addEventListener('click',()=>p.openDeleteMeetingDialog());
    if(meeting?.speakerRefinement)advanced.createEl('p',{text:meeting.speakerRefinement.warning||speakerProcessingSummary(meeting),cls:'lm-hint'});
    advanced.createEl('p',{text:i18nT('설정 → 단축키에서 “Local Meeting”을 검색해 녹음·상세 보기·시간 표시·캘린더 단축키를 지정하세요.'),cls:'lm-shortcuts',attr:{style:'white-space:pre-line'}});
    const nav=container.createDiv({cls:'lm-panel-navigation'});
    const panels=[createNavigationPanel(container,'lm-panel-meeting',i18nT('회의')),createNavigationPanel(container,'lm-panel-people',i18nT('참여자')),createNavigationPanel(container,'lm-panel-review',i18nT('검토')),createNavigationPanel(container,'lm-panel-tools',i18nT('도구'))];
    container.insertBefore(nav,container.querySelector('.lm-quick-actions'));
    const byLabel=(label:string)=>label==='participants'||label==='speakers'?1:label==='diagnostics'||label==='advanced'?3:0;
    for(const detail of Array.from(container.querySelectorAll<HTMLDetailsElement>(':scope > details')))panels[byLabel(detail.dataset.section??'')]!.element.append(detail);
    const quickTools=container.querySelector<HTMLElement>('.lm-quick-actions');
    if(quickTools){
      for(const button of Array.from(quickTools.querySelectorAll('button'))){
        const label=button.textContent??'',index=/사전|프로필|캘린더|할 일/.test(label)?3:/검토|미확정/.test(label)?2:0;
        panels[index]!.element.append(button);
      }
      quickTools.remove();
    }
    for(const button of Array.from(container.querySelectorAll<HTMLButtonElement>(':scope > button')))if(button.textContent===i18nT('녹음 파일 보기'))panels[0]!.element.append(button);
    if(meeting){
      const open=panels[0]!.element.createEl('button',{text:i18nT('현재 회의 원문 열기')});
      open.addEventListener('click',()=>{const file=p.app.vault.getAbstractFileByPath(meeting.note);if(file instanceof TFile)void p.app.workspace.getLeaf(false).openFile(file);});
    }
    this.navigationDispose=mountNavigation(nav,panels,this.activePanel,id=>this.activePanel=id);
    container.scrollTop=scroll;
  }
}
