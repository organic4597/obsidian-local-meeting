import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {Locale} from './i18n';
import {mountNavigation,createNavigationPanel} from './ui-navigation';
import {AISkillHost,renderAISkillSettings} from './ai-skills-ui';
import {AISkillSettings} from './ai-skills';
import {AIPresetMode,SummaryPreset} from './ai-presets';
import {AIPresetHost,AIPresetManagerModal} from './ai-presets-ui';
import {App,Modal,Notice,Setting,setIcon} from 'obsidian';
import {AuthStatus,ModelChoice} from './openai-auth';
import {AIProvider,DEFAULT_LOCAL_LLM_URL,LOCAL_LLM_PRESETS} from './local-llm';
import {SummaryResult,MeetingEvent,MeetingTask,MeetingTerm} from './ai-summary';
import {ReviewItem} from './summary-review';
import {eventDateLabel} from './meeting-dates';
export interface SummaryTargetInfo {
 kind:'session-source'|'session-summary'|'active-note'|'fallback-session'|'none';
 title:string;
 path:string;
 exists:boolean;
 activePath?:string;
 sessionId?:string;
 recordingActive?:boolean;
 readyForSummary:boolean;
 reason?:string;
}
export interface AIHost extends AISkillHost,AIPresetHost {
 settings:{locale:Locale;aiSkills:AISkillSettings;aiPresets:SummaryPreset[];aiPresetMode:AIPresetMode;aiProvider:AIProvider;aiModel:string;localLlmUrl:string;localLlmModel:string;aiAutoSummary:boolean;dictionaryProject:string};
 prepareSummaryTarget():Promise<SummaryTargetInfo>;openNotePath(path:string):Promise<void>;restoreDeletedMeetingNote?():Promise<void>;
 aiProgressText:string;onAIProgress(cb:()=>void):()=>void;logError?(source:string,error:unknown):void;
 meetingPresetMode():AIPresetMode|undefined;setMeetingPresetMode(mode?:AIPresetMode):Promise<void>;setAIPresetMode(mode:AIPresetMode):Promise<void>;
 aiStatus():Promise<AuthStatus>;aiLogin(add?:boolean):Promise<void>;aiCancel():void;aiLogout():Promise<void>;aiSelect(id:string):Promise<void>;aiModels():Promise<ModelChoice[]>;saveAISettings():Promise<void>;
 testAIConnection():Promise<void>;generateSummary():Promise<void>;extractTerms():Promise<void>;currentSummary():Promise<SummaryResult|null>;openSummary():Promise<void>;refreshSummaryLayout():Promise<void>;createReviewedSummary():Promise<void>;openCalendarDraft(event:MeetingEvent):Promise<void>;
 reviewItems():Promise<ReviewItem[]>;updateReview(id:string,edited:ReviewItem['edited'],status:ReviewItem['status']):Promise<void>;saveTermCandidate(item:ReviewItem,canonical:string,scope:'meeting'|'project'|'vault'|'personal'):Promise<void>;addReviewedTask(item:ReviewItem):Promise<void>;clearUncertainTask(item:ReviewItem):Promise<void>;openReviewedCalendar(item:ReviewItem,allowSimilar?:boolean):Promise<void>;clearUncertainCalendar(item:ReviewItem):Promise<void>;summaryChanged():Promise<boolean>;reviewRanges(item:ReviewItem):Promise<string[]>;playReviewRange(item:ReviewItem,index:number):Promise<void>;
}
export class AIControlsModal extends Modal {
 private navigationDispose?:()=>void;private progressDispose?:()=>void;private progressSync?:()=>void;private wasAIProcessing=false;private activeReview='lm-review-task';private closed=false;private busy=false;private generation=0;private dirty=new Set<string>();
 constructor(app:App,private host:AIHost){super(app);}
 onOpen(){
  this.setTitle(i18nT('회의 정리'));this.modalEl.addClass('lm-quality-modal');
  this.wasAIProcessing=this.host.isAIProcessing;
  this.progressDispose=this.host.onAIProgress(()=>{
   if(this.closed)return;
   const running=this.host.isAIProcessing;
   this.progressSync?.();
   if(this.wasAIProcessing&&!running&&!this.dirty.size)void this.render();
   this.wasAIProcessing=running;
  });
  void this.render();
 }
 onClose(){this.closed=true;this.navigationDispose?.();this.progressDispose?.();}
 private action(parent:HTMLElement,text:string,fn:()=>Promise<void>,primary=false){const b=parent.createEl('button',{text,cls:primary?'mod-cta':''});b.disabled=this.busy;b.addEventListener('click',()=>{if(this.busy||b.disabled)return;const id=parent.closest<HTMLElement>('.lm-event-candidate')?.dataset.reviewId;const keepOwn=id&&[i18nT('확인'),i18nT('수정 저장'),i18nT('일정 확인'),i18nT('회의 원문에 추가'),i18nT('사전에 추가')].includes(text);if(!id&&this.dirty.size||id&&this.dirty.has(id)&&!keepOwn||text===i18nT('일정 확인')&&[...this.dirty].some(x=>x!==id)){new Notice(i18nT('수정 중인 항목의 확인 또는 수정 저장을 먼저 눌러 주세요.'));return;}this.busy=true;b.disabled=true;let succeeded=false;void Promise.resolve().then(fn).then(()=>{succeeded=true;if(id)this.dirty.delete(id);}).catch(e=>{this.host.logError?.('ai-modal',e);new Notice(String(e),10000);}).finally(()=>{this.busy=false;if(succeeded&&!this.closed&&!this.dirty.size)void this.render();else b.disabled=b.dataset.completed==='true';});});return b;}
 private async render(){
  const generation=++this.generation,isLocal=this.host.settings.aiProvider==='local';
  const status:AuthStatus=isLocal?{connected:false,planAllowed:false,accounts:[]}:await this.host.aiStatus();
  if(this.closed||generation!==this.generation)return;
  const root=this.contentEl,scroll=root.scrollTop,folds=new Map(Array.from(root.querySelectorAll<HTMLDetailsElement>('details[data-section]')).map(d=>[d.dataset.section,d.open]));
  this.navigationDispose?.();root.empty();
  let models:ModelChoice[]=[],modelError='';
  if(isLocal||status.planAllowed){
   try{models=await this.host.aiModels();}catch(e){modelError=String(e);this.host.logError?.('ai-models',e);}
  }
  if(this.closed||generation!==this.generation)return;
  if(isLocal){
   if(models.length&&!this.host.settings.localLlmModel.trim()){this.host.settings.localLlmModel=models[0]!.id;await this.host.saveAISettings();}
  }else if(models.length&&!models.some(m=>m.id===this.host.settings.aiModel)){
   this.host.settings.aiModel=models[0]!.id;await this.host.saveAISettings();
  }
  if(this.closed||generation!==this.generation)return;
  const isLocalReady=()=>Boolean(this.host.settings.localLlmUrl.trim()&&(this.host.settings.localLlmModel.trim()||models.length));
  const localStatusText=()=>{
   const activeModel=this.host.settings.localLlmModel.trim()||models[0]?.id||'';
   if(!this.host.settings.localLlmUrl.trim()||!activeModel)return i18nT('로컬 LLM(Ollama / MLX-LM) 서버 주소와 모델을 설정하면 외부 API 없이 회의록을 정리합니다.');
   if(modelError)return i18nTf`로컬 LLM 설정됨 (${activeModel}) · 서버 응답을 확인하지 못했습니다. 서버 실행 상태를 확인한 뒤 정리를 시도하세요.`;
   return i18nTf`로컬 LLM 연결됨 (${activeModel}) · 음성과 회의 텍스트 모두 내 Mac 안에서만 처리합니다.`;
  };
  const ready=isLocal?isLocalReady():status.planAllowed;
  const target=await this.host.prepareSummaryTarget();if(this.closed||generation!==this.generation)return;
  const targetCard=root.createDiv({cls:`lm-target-card${target.exists?'':' is-missing'}`});
  const targetLabel=target.recordingActive
   ?i18nT('녹음 중인 회의록')
   :target.kind==='session-source'
    ?i18nT('작업 대상 · 현재 열린 회의록 (녹음 연결)')
    :target.kind==='session-summary'
     ?i18nT('작업 대상 · 연결된 원본 회의록 (정리 노트에서 열림)')
     :target.kind==='active-note'
      ?i18nT('작업 대상 · 현재 열린 문서 (녹음 미연결 · 텍스트만 정리)')
      :target.kind==='fallback-session'
       ?i18nT('작업 대상 · 최근 회의록 (열린 문서 없음)')
       :i18nT('작업 대상 없음');
  targetCard.createDiv({text:targetLabel,cls:'lm-target-badge'});
  if(target.path){
   targetCard.createEl('strong',{text:target.title,cls:'lm-target-title'});
   targetCard.createEl('p',{text:i18nTf`경로: ${target.path}`,cls:'lm-target-path'});
   if(target.kind==='session-summary'&&target.activePath)targetCard.createEl('p',{text:i18nTf`열린 정리 노트: ${target.activePath}`,cls:'lm-hint'});
   if(!target.exists){
    targetCard.createEl('p',{text:i18nT('원본 노트를 찾을 수 없습니다. 로컬 녹음·전사 기록으로 복원하거나 Obsidian에서 다른 문서를 열어 정리할 수 있습니다.'),cls:'lm-error'});
    if(target.sessionId&&this.host.restoreDeletedMeetingNote&&!target.recordingActive)this.action(targetCard,i18nT('삭제된 회의록 복원'),async()=>{await this.host.restoreDeletedMeetingNote!();});
   }else if(target.path!==target.activePath)this.action(targetCard,i18nT('원본 노트 열기'),async()=>{await this.host.openNotePath(target.path);this.close();});
  }else{
   targetCard.createEl('p',{text:i18nT('Obsidian에서 정리할 마크다운 문서를 열거나 회의를 먼저 녹음하세요.'),cls:'lm-hint'});
  }
  if(target.reason)targetCard.createEl('p',{text:target.reason,cls:'lm-hint'});
  const statusHint=root.createEl('p',{text:isLocal?localStatusText():(status.planAllowed?i18nT('ChatGPT 연결됨 · 음성은 로컬에 보관하고 회의 텍스트만 정리합니다.'):i18nT('ChatGPT로 연결하거나 아래 설정에서 로컬 LLM을 선택해 요약·할 일·일정을 정리하세요.')),cls:'lm-hint'});
  if(!isLocal&&!status.planAllowed){this.action(root,'Continue with ChatGPT',()=>this.host.aiLogin(),true);root.createEl('button',{text:i18nT('로그인 취소')}).addEventListener('click',()=>this.host.aiCancel());}
  if(modelError)root.createEl('p',{text:(isLocal?i18nT('로컬 LLM 모델 목록을 불러오지 못했습니다. 서버 실행 상태를 확인하거나 모델 이름을 직접 입력하세요. '):i18nT('모델 목록을 불러오지 못했습니다. 연결을 확인한 뒤 정리를 다시 시도하세요. '))+modelError,cls:'lm-error'});
  const result=target.kind==='active-note'||target.kind==='none'?null:await this.host.currentSummary();if(this.closed||generation!==this.generation)return;
  const presets=this.host.settings.aiPresets;
  const globalMode=this.host.settings.aiPresetMode;
  const globalPreset=globalMode==='auto'?undefined:presets.find(p=>p.id===globalMode);
  const globalLabel=globalPreset?globalPreset.title:i18nT('자동 판별');
  const meetingMode=this.host.meetingPresetMode();
  const currentPresetValue=meetingMode===undefined?'__default__':(meetingMode==='auto'||presets.some(p=>p.id===meetingMode)?meetingMode:'auto');
  const presetSetting=new Setting(root).setName(i18nT('이번 회의 템플릿')).addDropdown(d=>{
   d.addOption('__default__',i18nTf`기본 설정 사용 (${globalLabel})`);
   d.addOption('auto',i18nT('자동 판별 (AI 추천)'));
   for(const preset of presets)d.addOption(preset.id,preset.title);
   d.setValue(currentPresetValue).setDisabled(this.busy||this.host.isAIProcessing||target.kind==='none').onChange(async value=>{
    if(this.busy||this.host.isAIProcessing||target.kind==='none'){d.setValue(currentPresetValue);return;}
    if(this.dirty.size){d.setValue(currentPresetValue);new Notice(i18nT('수정 중인 항목의 확인 또는 수정 저장을 먼저 눌러 주세요.'));return;}
    d.setDisabled(true);
    try{await this.host.setMeetingPresetMode(value==='__default__'?undefined:value);if(!this.closed)void this.render();}
    catch(error){d.setValue(currentPresetValue);d.setDisabled(this.busy||this.host.isAIProcessing);new Notice(String(error),8000);}
   });
  }).addButton(b=>b.setButtonText(i18nT('템플릿 관리')).onClick(()=>{
   new AIPresetManagerModal(this.app,this.host,()=>{if(!this.closed&&!this.dirty.size)void this.render();}).open();
  }));
  presetSetting.settingEl.addClass('lm-preset-selector');
  if(result?.preset){
   const modeLabel=result.preset.mode==='auto'?i18nT('자동 판별'):i18nT('수동 지정');
   const detail=result.preset.reason?`${modeLabel} · ${result.preset.reason}`:modeLabel;
   root.createEl('p',{text:i18nTf`적용된 템플릿: ${result.preset.title} (${detail})`,cls:'lm-hint lm-preset-applied'});
  }
  const progressBox=root.createDiv({cls:'lm-ai-progress',attr:{role:'status','aria-live':'polite'}});
  const progressHead=progressBox.createDiv({cls:'lm-ai-progress-head'});
  const progressIcon=progressHead.createSpan({cls:'lm-spinner'});setIcon(progressIcon,'loader-2');
  const progressLabel=progressHead.createSpan({text:this.host.aiProgressText||i18nT('AI 문서 정리 중…')});
  progressBox.createDiv({cls:'lm-progress-bar'}).createDiv({cls:'lm-progress-bar-fill'});
  progressBox.hidden=!this.host.isAIProcessing;
  const actions=root.createDiv({cls:'lm-form-actions'});
  if(result)this.action(actions,i18nT('정리 노트 열기'),async()=>{await this.host.openSummary();this.close();},true);
  const generateLabel=target.kind==='active-note'?i18nT('현재 열린 문서 정리하기'):result?i18nT('최신 내용으로 다시 정리'):i18nT('회의 정리 만들기 / 다시 시도');
  const generate=this.action(actions,generateLabel,async()=>{await this.host.generateSummary();if(target.kind==='active-note'&&!this.closed)this.close();},!result);generate.disabled=this.busy||this.host.isAIProcessing||!ready||!target.readyForSummary;
  this.progressSync=()=>{
   const running=this.host.isAIProcessing;
   progressBox.hidden=!running;
   if(running)progressLabel.setText(this.host.aiProgressText||i18nT('AI 문서 정리 중…'));
   const currentReady=isLocal?isLocalReady():status.planAllowed;
   generate.disabled=this.busy||running||!currentReady||!target.readyForSummary;
   if(extractButton)extractButton.disabled=this.busy||running||!currentReady;
  };

  let extractButton:HTMLButtonElement|undefined;
  if(result){if(await this.host.summaryChanged())root.createEl('p',{text:i18nT('원문, 템플릿 또는 AI 스킬 설정이 변경됐습니다. 최신 내용으로 다시 정리할 수 있습니다.'),cls:'lm-hint'});if(result.value.terms===undefined){root.createEl('p',{text:i18nT('이전 정리에는 용어 후보가 없습니다. 추출하면 회의 텍스트로 AI를 다시 요청합니다.'),cls:'lm-hint'});extractButton=this.action(root,i18nT('용어 후보 추출'),()=>this.host.extractTerms());extractButton.disabled=this.busy||this.host.isAIProcessing||!ready;}this.action(root,i18nT('검토한 내용으로 새 노트 만들기'),async()=>{await this.host.createReviewedSummary();this.close();});const items=await this.host.reviewItems();if(this.closed||generation!==this.generation)return;const nav=root.createDiv({cls:'lm-review-navigation'}),reviewPanels:ReturnType<typeof createNavigationPanel>[]=[];
   root.createEl('p',{text:i18nT('항목을 수정한 뒤 확인 또는 수정 저장을 누르세요. 기존 정리 노트는 덮어쓰지 않습니다.'),cls:'lm-hint'});for(const [kind,label] of [['decision',i18nT('결정 사항')],['task',i18nT('할 일')],['event',i18nT('일정 후보')],['question',i18nT('확인할 사항')],['term',i18nT('새 용어 후보')]] as const){const group=items.filter(i=>i.kind===kind),panel=createNavigationPanel(root,'lm-review-'+kind,label.replace(i18nT(' 후보'),'').replace(i18nT('새 '),''));reviewPanels.push(panel);const section=panel.element;section.addClass('lm-review-group');section.createEl('h3',{text:i18nTf`${label} · ${group.length}개`});if(!group.length){section.createEl('p',{text:kind==='term'&&result.value.terms===undefined?i18nT('이전 정리에는 용어 추출 결과가 없습니다.'):i18nT('확인할 항목이 없습니다.'),cls:'lm-hint'});continue;}for(const item of group)this.renderReview(section,item);}
   this.navigationDispose=mountNavigation(nav,reviewPanels,this.activeReview,id=>this.activeReview=id);
  }
  const settings=root.createEl('details',{cls:'lm-review-group'});settings.dataset.section='connection';settings.open=folds.get('connection')??(isLocal&&!ready);settings.createEl('summary',{text:i18nT('AI 설정 · 스킬 · 연결')});if(result){this.action(settings,i18nT('문장 클릭으로 듣는 정리 노트 만들기'),async()=>{await this.host.refreshSummaryLayout();this.close();});settings.createEl('p',{text:i18nT('정리 문장에 마우스를 올리면 녹음 시간이 표시되고 클릭하면 재생합니다. 기존 노트는 보존합니다.'),cls:'lm-hint'});}
  new Setting(settings).setName(i18nT('AI 정리 제공자')).setDesc(i18nT('OpenAI(선택) 또는 내 Mac에서 실행 중인 로컬 LLM 서버를 선택합니다.')).addDropdown(d=>{d.addOptions({openai:i18nT('ChatGPT (OpenAI · 선택)'),local:i18nT('로컬 LLM (Ollama · MLX-LM)')}).setValue(this.host.settings.aiProvider).onChange(async value=>{this.host.settings.aiProvider=value as AIProvider;await this.host.saveAISettings();void this.render();});});
  renderAISkillSettings(settings,this.host,this.busy);
  if(isLocal){
   let localTestButton:HTMLButtonElement|undefined;
   let manualModelInput:{setValue(value:string):unknown}|undefined;
   const syncLocalControls=()=>{
    const localReady=isLocalReady(),running=this.host.isAIProcessing;
    statusHint.setText(localStatusText());
    generate.disabled=this.busy||running||!localReady||!target.readyForSummary;
    if(extractButton)extractButton.disabled=this.busy||running||!localReady;
    if(localTestButton)localTestButton.disabled=this.busy||!this.host.settings.localLlmUrl.trim();
   };
   new Setting(settings).setName(i18nT('로컬 LLM 주소')).setDesc(i18nT('OpenAI 호환 localhost 주소만 허용합니다 (127.0.0.1 / localhost / [::1]).')).addText(t=>t.setPlaceholder(DEFAULT_LOCAL_LLM_URL).setValue(this.host.settings.localLlmUrl).onChange(async value=>{this.host.settings.localLlmUrl=value.trim();syncLocalControls();await this.host.saveAISettings();}));
   const presets=settings.createDiv({cls:'lm-form-actions'});
   for(const preset of LOCAL_LLM_PRESETS){
    this.action(presets,preset.label,async()=>{this.host.settings.localLlmUrl=preset.url;await this.host.saveAISettings();});
   }
   this.action(presets,i18nT('모델 목록 새로고침'),async()=>{});
   if(models.length){
    new Setting(settings).setName(i18nT('로컬 모델 선택')).addDropdown(d=>{
     const current=this.host.settings.localLlmModel.trim();
     for(const m of models)d.addOption(m.id,m.name);
     if(current&&!models.some(m=>m.id===current))d.addOption(current,i18nTf`${current} (직접 입력)`);
     d.setValue(current||models[0]!.id).onChange(async id=>{this.host.settings.localLlmModel=id;manualModelInput?.setValue(id);syncLocalControls();await this.host.saveAISettings();});
    });
   }
   new Setting(settings).setName(i18nT('로컬 모델 이름 직접 입력')).setDesc(i18nT('서버가 꺼져 있거나 목록에 없는 모델 태그를 직접 지정할 때 사용합니다.')).addText(t=>{manualModelInput=t;t.setPlaceholder(i18nT('예: qwen2.5:7b')).setValue(this.host.settings.localLlmModel).onChange(async value=>{this.host.settings.localLlmModel=value.trim();syncLocalControls();await this.host.saveAISettings();});});
   new Setting(settings).setName(i18nT('회의 종료 후 자동 정리')).addToggle(t=>t.setValue(this.host.settings.aiAutoSummary).onChange(async v=>{this.host.settings.aiAutoSummary=v;await this.host.saveAISettings();}));
   localTestButton=this.action(settings,i18nT('로컬 연결 테스트'),()=>this.host.testAIConnection());localTestButton.disabled=this.busy||!this.host.settings.localLlmUrl.trim();
   settings.createEl('p',{text:i18nT('로컬 LLM 모드는 OpenAI API와 로그인 정보를 전혀 사용하지 않습니다.'),cls:'lm-hint'});
  }else{
   if(status.accounts.length){const select=settings.createEl('select',{attr:{'aria-label':i18nT('ChatGPT 계정')}});for(const a of status.accounts)select.createEl('option',{value:a.id,text:a.label+(a.signedIn?'':i18nT(' · 로그아웃됨'))});select.value=status.active??'';select.disabled=this.busy;select.addEventListener('change',()=>{if(this.dirty.size){select.value=status.active??'';new Notice(i18nT('수정 중인 항목을 먼저 저장해 주세요.'));return;}void this.host.aiSelect(select.value).then(()=>this.render()).catch(e=>new Notice(String(e)));});}
   if(models.length)new Setting(settings).setName(i18nT('정리 모델')).addDropdown(d=>{for(const m of models)d.addOption(m.id,m.name);d.setValue(this.host.settings.aiModel).onChange(async id=>{this.host.settings.aiModel=id;await this.host.saveAISettings();});});
   new Setting(settings).setName(i18nT('회의 종료 후 자동 정리')).addToggle(t=>t.setValue(this.host.settings.aiAutoSummary).onChange(async v=>{this.host.settings.aiAutoSummary=v;await this.host.saveAISettings();}));
   this.action(settings,i18nT('다른 계정 연결'),()=>this.host.aiLogin(true));if(status.connected)this.action(settings,i18nT('로그아웃'),()=>this.host.aiLogout());
   const test=this.action(settings,i18nT('연결 테스트'),()=>this.host.testAIConnection());test.disabled=this.busy||!status.planAllowed||!models.length;
   settings.createEl('p',{text:'Using ChatGPT plan',cls:'lm-hint'});settings.createEl('a',{text:i18nT('사용량 관리'),href:'https://chatgpt.com/settings/usage',attr:{target:'_blank',rel:'noopener'}});
  }
  root.scrollTop=scroll;
 }
 private renderReview(parent:HTMLElement,item:ReviewItem){const row=parent.createDiv({cls:'lm-event-candidate'}),content=row.createDiv();row.dataset.reviewId=item.id;row.addEventListener('input',e=>{if((e.target as HTMLInputElement).type!=='checkbox')this.dirty.add(item.id);});row.addEventListener('change',e=>{if((e.target as HTMLInputElement).type!=='checkbox')this.dirty.add(item.id);});const input=content.createEl('input',{type:'text',attr:{'aria-label':item.kind==='term'?i18nT('표준 표기'):i18nT('내용'),maxlength:item.kind==='term'?'80':'500'}});const value=item.edited;input.value='canonicalCandidate'in value?value.canonicalCandidate:'description'in value?value.description:value.title;const state=item.dictionaryTermId?(item.dictionaryEnabled===false?i18nT('사전에 있음 · 현재 비활성'):i18nT('사전에 저장됨')):item.calendar?.state==='saved'?i18nT('Mac 캘린더에 저장됨'):item.calendar?i18nT('저장 결과 확인 필요'):item.noteWrite?.state==='saved'?i18nT('회의 원문에 추가됨'):item.noteWrite?i18nT('기록 결과 확인 필요'):item.status==='excluded'?i18nT('제외됨'):item.status==='accepted'?i18nT('확인됨'):i18nT('확인 전');const stateLabel=content.createEl('small',{text:state,cls:'lm-hint',attr:{role:'status','aria-live':'polite'}});
  void this.host.reviewRanges(item).then(ranges=>{if(!row.isConnected)return;for(const [index,label] of ranges.entries()){const b=content.createEl('button',{text:label,cls:'lm-audio-range',attr:{'aria-label':label+i18nT(' 녹음 재생')}});b.addEventListener('click',()=>{void this.host.playReviewRange(item,index).catch(e=>new Notice(String(e)));});}}).catch(()=>{});
  if(item.kind==='event'){const event=value as MeetingEvent;input.disabled=!!item.calendar;content.createEl('p',{text:eventDateLabel(event),cls:'lm-event-date'});if(event.whenText)content.createEl('small',{text:i18nT('회의 표현: ')+event.whenText,cls:'lm-hint'});content.createEl('small',{text:i18nT('기존에 다른 경로로 저장한 일정이 있다면 Mac 캘린더에서도 중복 여부를 확인하세요.'),cls:'lm-hint'});let distinct:HTMLInputElement|undefined;if(item.similarSaved){const label=content.createEl('label',{cls:'lm-form-field'});distinct=label.createEl('input',{type:'checkbox'});label.createSpan({text:i18nT('비슷한 저장 일정과 다른 일정임을 확인했습니다')});}if(!item.calendar)this.action(row,i18nT('수정 저장'),async()=>{if(!input.value.trim())throw new Error(i18nT('일정 제목을 입력하세요.'));await this.host.updateReview(item.id,{...event,title:input.value.trim()},'accepted');});this.action(row,i18nT('일정 확인'),async()=>{const edited={...event,title:input.value.trim()};if(!edited.title)throw new Error(i18nT('일정 제목을 입력하세요.'));await this.host.updateReview(item.id,edited,'pending');await this.host.openReviewedCalendar({...item,edited},!!distinct?.checked);this.close();}).disabled=!!item.calendar;if(item.calendar&&item.calendar.state!=='saved')this.action(row,i18nT('Mac 캘린더 확인 후 다시 시도'),()=>this.host.clearUncertainCalendar(item));}
  else if(item.kind==='task'){const task=value as MeetingTask;const assignee=content.createEl('input',{type:'text',value:task.assignee??'',attr:{placeholder:i18nT('담당자 미정'),'aria-label':i18nT('담당자')}}),due=content.createEl('input',{type:'text',value:task.due??'',attr:{placeholder:i18nT('기한 미정'),'aria-label':i18nT('기한')}});const edited=()=>({...task,title:input.value.trim(),assignee:assignee.value.trim()||null,due:due.value.trim()||null});this.action(row,i18nT('확인'),async()=>{if(!input.value.trim())throw new Error(i18nT('할 일을 입력하세요.'));await this.host.updateReview(item.id,edited(),'accepted');});const add=this.action(row,i18nT('회의 원문에 추가'),async()=>{if(!input.value.trim())throw new Error(i18nT('할 일을 입력하세요.'));const value=edited();await this.host.updateReview(item.id,value,'accepted');await this.host.addReviewedTask({...item,edited:value});});add.disabled=!!item.noteWrite;if(item.noteWrite&&item.noteWrite.state!=='saved')this.action(row,i18nT('회의 원문 확인 후 다시 시도'),()=>this.host.clearUncertainTask(item));}
  else if(item.kind==='term'){input.disabled=!!item.dictionaryTermId;const term=value as MeetingTerm;content.createEl('p',{text:term.observedForms.length?i18nT('인식된 표현: ')+term.observedForms.join(', '):i18nT('발언에서 확인된 표기가 없습니다.'),cls:'lm-hint'});const category=content.createEl('select',{attr:{'aria-label':i18nT('용어 종류')}});for(const [value,label] of Object.entries({technical:i18nT('기술 용어'),organization:i18nT('기관'),product:i18nT('제품'),person:i18nT('인명'),abbreviation:i18nT('약어'),other:i18nT('기타')}))category.createEl('option',{value,text:label});category.value=term.category;category.disabled=!!item.dictionaryTermId;const scope=content.createEl('select',{attr:{'aria-label':i18nT('사전 범위')}});if(this.host.settings.dictionaryProject)scope.createEl('option',{value:'project',text:i18nT('선택한 프로젝트')});scope.createEl('option',{value:'vault',text:i18nT('현재 Vault')});scope.createEl('option',{value:'meeting',text:i18nT('이번 회의만')});scope.createEl('option',{value:'personal',text:i18nT('개인 기기')});if(item.dictionaryScope)scope.value=item.dictionaryScope.kind;scope.disabled=!!item.dictionaryTermId;
   const feedback=row.createEl('p',{cls:'lm-form-error',attr:{role:'alert'}});
   const add=this.action(row,i18nT('사전에 추가'),async()=>{feedback.setText('');try{await this.host.saveTermCandidate({...item,edited:{...term,category:category.value as MeetingTerm['category']}},input.value,scope.value as 'meeting'|'project'|'vault'|'personal');input.disabled=true;category.disabled=true;scope.disabled=true;add.setText(i18nT('사전에 저장됨'));add.dataset.completed='true';add.disabled=true;stateLabel.setText(i18nT('사전 등록 완료'));for(const button of Array.from(row.querySelectorAll<HTMLButtonElement>('button')))if([i18nT('정리에서 제외'),i18nT('다시 포함')].includes(button.textContent??'')){button.disabled=true;button.dataset.completed='true';}}catch(error){feedback.setText(String(error).replace(/^Error: /,''));throw error;}});
   if(item.dictionaryTermId){add.setText(i18nT('사전에 저장됨'));add.dataset.completed='true';}add.disabled=!!item.dictionaryTermId;}
  else if('description'in value)this.action(row,i18nT('확인'),async()=>{if(!input.value.trim())throw new Error(i18nT('내용을 입력하세요.'));await this.host.updateReview(item.id,{...value,description:input.value.trim()},'accepted');});
  if(item.kind!=='term'||!item.dictionaryTermId)this.action(row,item.status==='excluded'?i18nT('다시 포함'):i18nT('정리에서 제외'),()=>this.host.updateReview(item.id,value,item.status==='excluded'?'pending':'excluded'));
 }
}
export class ChatGPTWelcomeModal extends Modal {
 onOpen(){this.setTitle(i18nT('ChatGPT 요금제를 사용합니다'));this.contentEl.createEl('p',{text:i18nT('이 플러그인의 AI 정리는 승인한 ChatGPT 요금제와 사용 한도를 사용합니다. ChatGPT 설정에서 앱 사용량과 접근 권한을 관리할 수 있습니다.')});this.contentEl.createEl('a',{text:i18nT('사용량 관리'),href:'https://chatgpt.com/settings/usage',attr:{target:'_blank',rel:'noopener'}});this.contentEl.createEl('button',{text:i18nT('확인'),cls:'mod-cta'}).addEventListener('click',()=>this.close());}
}
