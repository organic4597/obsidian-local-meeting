import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {addFolderInput,VaultFolderSuggest} from './folder-suggest';
import {meetingFolder} from './meeting-files';
import {AudioList,AudioOption} from './audio-apps';
import {AudioAppPickerModal,AudioPickerHost} from './audio-app-picker';
import {AudioPermissionKey,AudioPermissions,blockingPermissions,mergeAudioPermissions,missingPermissions,permissionSettingsLabel,permissionWarningText} from './audio-permissions';
import {App,Modal,Setting} from 'obsidian';
export type {AudioOption} from './audio-apps';
export interface ParticipantLimit {count:number;mode:'maximum'|'exact';}
export interface MeetingSetup extends ParticipantLimit {diarizationEnabled:boolean;audio:'microphone'|'system'|'app';audioApp?:AudioOption;audioPids?:number[];audioPid?:number;remoteCount:number;remoteMode:'maximum'|'exact';voiceProfiles:boolean;liveSpeakers:boolean;folder:string;}
export interface SpeakerCountLabels {name:string;desc:string;modeName:string;modeDesc:string;}
export interface MeetingSetupAudioHost {
  loadAudioList:(requestPermission:boolean)=>Promise<AudioList>;
  requestPermissions:(mode:MeetingSetup['audio'])=>Promise<AudioPermissions|null>;
  openPermissionSettings:(key:AudioPermissionKey)=>void;
}
export function speakerCountLabels(audio:MeetingSetup['audio']):SpeakerCountLabels {
 const source=audio!=='microphone';
 return {
  name:source?i18nT('마이크 쪽 인원'):i18nT('말할 수 있는 최대 인원'),
  desc:source?i18nT('온라인 소리는 별도 화자로 분석합니다. 마이크 주변 인원을 입력하세요.'):i18nT('전체 참석 인원보다 실제 발언할 수 있는 인원을 기준으로 입력하세요. 0은 자동 추정입니다.'),
  modeName:source?i18nT('마이크 쪽 인원 적용 방식'):i18nT('화자 수 적용 방식'),
  modeDesc:source?i18nT('입력한 인원 제한은 마이크 소리에만 적용하고 온라인 소리는 별도로 추정합니다.'):'',
 };
}
export interface ParticipantCounts {audio:MeetingSetup['audio'];diarizationEnabled?:boolean;count:number;mode:'maximum'|'exact';remoteCount:number;remoteMode:'maximum'|'exact';}
export function validateParticipantCounts(value:ParticipantCounts):string|null {
 if(value.diarizationEnabled===false)return null;
 if(!Number.isInteger(value.count)||value.count<0||value.count>32||value.mode==='exact'&&value.count===0)return i18nT('상한은 0~32명, 고정 인원은 1~32명을 입력해 주세요.');
 if(value.audio!=='microphone'&&(!Number.isInteger(value.remoteCount)||value.remoteCount<0||value.remoteCount>32||value.remoteMode==='exact'&&value.remoteCount===0))return i18nT('온라인 쪽 인원은 0~32명, 고정 인원은 1~32명을 입력해 주세요.');
 return null;
}
export class MeetingSetupModal extends Modal {
 private settled=false;
 private closed=false;
 private submitting=false;
 private folderSuggest?:VaultFolderSuggest;
 private audioWarningEl?:HTMLElement;
 private permissions:AudioPermissions|null=null;
 private permissionAttempted=false;
 private checkingPermissions=false;
 private permissionCheck:Promise<void>|null=null;
 constructor(app:App,private value:MeetingSetup,private options:AudioOption[],private audioAvailable:boolean,private audioHost:MeetingSetupAudioHost|null,private done:(value:MeetingSetup|null)=>void){super(app);}
 private checkPermissions():Promise<void>{
  if(!this.audioHost)return Promise.resolve();
  if(this.permissionCheck)return this.permissionCheck;
  this.checkingPermissions=true;
  this.renderPermissionWarning();
  this.permissionCheck=(async()=>{
   try{
    const next=await this.audioHost?.requestPermissions(this.value.audio)??null;
    if(next&&!this.closed){this.permissions=next;this.permissionAttempted=true;}
   }catch{/* Permission errors are shown through the warning panel. */}
   finally{
    this.checkingPermissions=false;
    this.permissionCheck=null;
    if(!this.closed)this.renderPermissionWarning();
   }
  })();
  return this.permissionCheck;
 }
 private renderPermissionWarning(){
  const host=this.audioWarningEl;
  if(!host)return;
  host.empty();host.hidden=true;
  if(!this.audioHost)return;
  if(this.checkingPermissions){
   host.hidden=false;
   host.createDiv({cls:'lm-permission-warning',text:i18nT('권한 확인 중…')});
   return;
  }
  if(!this.permissionAttempted||!this.permissions)return;
  const missing=missingPermissions(this.value.audio,this.permissions);
  if(!missing.length)return;
  host.hidden=false;
  const box=host.createDiv({cls:'lm-permission-warning'});
  box.createEl('p',{text:permissionWarningText(missing)});
  const actions=box.createDiv({cls:'lm-permission-actions'});
  for(const key of missing)actions.createEl('button',{type:'button',text:permissionSettingsLabel(key)}).addEventListener('click',()=>this.audioHost?.openPermissionSettings(key));
  actions.createEl('button',{type:'button',text:i18nT('다시 확인')}).addEventListener('click',()=>{void this.checkPermissions();});
 }
 private async chooseApp(audioSelect:HTMLSelectElement|undefined,describe:()=>void,updateCounts:()=>void){
  const previousAudio=this.value.audio,previousApp=this.value.audioApp,previousPids=this.value.audioPids,previousPid=this.value.audioPid;
  this.value.audio='app';
  await this.checkPermissions();
  if(this.closed)return;
  let list:AudioList={apps:this.options,permissions:null};
  if(this.audioHost){
   list=await this.audioHost.loadAudioList(true);
   if(this.closed)return;
   this.options=list.apps;
   this.permissions=mergeAudioPermissions(this.permissions,list.permissions);
   this.permissionAttempted=true;
   this.renderPermissionWarning();
  }
  const pickerHost:AudioPickerHost|null=this.audioHost?{
   listAudio:(requestPermission)=>this.audioHost!.loadAudioList(requestPermission),
   openPermissionSettings:(key)=>this.audioHost!.openPermissionSettings(key),
  }:null;
  new AudioAppPickerModal(this.app,list,pickerHost,option=>{
   if(option){
    this.value.audio='app';
    this.value.audioApp=option;
    this.value.audioPids=[...option.pids];
    this.value.audioPid=option.pids[0];
    if(audioSelect)audioSelect.value='app';
   }else if(previousAudio!=='app'){
    if(audioSelect)audioSelect.value=previousAudio;
    this.value.audio=previousAudio;
    this.value.audioApp=undefined;
    this.value.audioPids=undefined;
    this.value.audioPid=undefined;
   }else{
    if(audioSelect)audioSelect.value=previousAudio;
    this.value.audio=previousAudio;
    this.value.audioApp=previousApp;
    this.value.audioPids=previousPids;
    this.value.audioPid=previousPid;
   }
   describe();updateCounts();this.renderPermissionWarning();
  }).open();
 }
 private async submit(error:HTMLElement){
  if(this.submitting||this.closed)return;
  this.submitting=true;
  try{
   if(this.audioHost&&this.audioAvailable&&this.value.audio!=='microphone'){
    await this.checkPermissions();
    const blocking=this.permissionAttempted?blockingPermissions(this.value.audio,this.permissions):[];
    if(blocking.length){
     error.setText(i18nT('권한을 허용한 뒤 다시 시도해 주세요.'));
     this.renderPermissionWarning();
     this.audioWarningEl?.scrollIntoView({block:'nearest'});
     return;
    }
   }
   try{this.value.folder=meetingFolder(this.value.folder);}catch(e){error.setText(String(e).replace(/^Error: /,''));return;}
   const countError=validateParticipantCounts(this.value);
   if(countError){error.setText(countError);return;}
   if(this.value.audio==='app'&&(!this.value.audioApp||!this.value.audioPids?.length)){error.setText(i18nT('녹음할 앱을 선택해 주세요.'));return;}
   this.settled=true;
   const selectedApp=this.value.audio==='app'?this.value.audioApp:undefined;
   this.done({
    ...this.value,
    audioApp:selectedApp,
    audioPids:selectedApp?[...(this.value.audioPids??[])]:undefined,
    audioPid:selectedApp?this.value.audioPids?.[0]:undefined,
    liveSpeakers:this.value.diarizationEnabled&&this.value.liveSpeakers,
    voiceProfiles:this.value.diarizationEnabled&&this.value.voiceProfiles,
   });
   this.close();
  }finally{this.submitting=false;}
 }
 onOpen(){
  this.closed=false;
  this.setTitle(i18nT('새 회의'));this.modalEl.addClass('lm-setup-modal');
  this.contentEl.createEl('p',{text:i18nT('전사는 하단 패널에 표시됩니다. 본문에는 자유롭게 필기하세요. 화자 구분을 끄면 녹음 종료 즉시 전사를 확정하고 요약할 수 있습니다.'),cls:'lm-hint'});
  this.folderSuggest=addFolderInput(new Setting(this.contentEl).setName(i18nT('회의록 기본 폴더')).setDesc(i18nT('선택 폴더 아래 YYYY-MM-DD/MM-DD.md로 저장합니다. 시작 시각과 회의 정보도 기록합니다.')),this.app,this.value.folder,v=>this.value.folder=v);
  let countInput:HTMLInputElement|undefined;
  let modeSelect:HTMLSelectElement|undefined;
  let remoteCountInput:HTMLInputElement|undefined;
  let remoteModeSelect:HTMLSelectElement|undefined;
  let liveToggleEl:HTMLInputElement|undefined;
  let voiceToggleEl:HTMLInputElement|undefined;
  const advanced=this.contentEl.createEl('details',{cls:'lm-setup-advanced'});
  const syncDiarization=(enabled:boolean)=>{
   if(countInput)countInput.disabled=!enabled;
   if(modeSelect)modeSelect.disabled=!enabled;
   if(remoteCountInput)remoteCountInput.disabled=!enabled;
   if(remoteModeSelect)remoteModeSelect.disabled=!enabled;
   if(liveToggleEl)liveToggleEl.disabled=!enabled;
   if(voiceToggleEl)voiceToggleEl.disabled=!enabled;
   advanced.hidden=!enabled;
  };
  new Setting(this.contentEl).setName(i18nT('화자 구분 실행')).setDesc(i18nT('끄면 Community-1 화자 분석을 건너뛰고 전사만 즉시 확정·요약합니다. 원본 녹음은 보존되므로 나중에 화자 재분석할 수 있습니다.')).addToggle(t=>t.setValue(this.value.diarizationEnabled).onChange(v=>{this.value.diarizationEnabled=v;syncDiarization(v);}));
  const countSetting=new Setting(this.contentEl).setName(i18nT('말할 수 있는 최대 인원')).setDesc(i18nT('전체 참석 인원보다 실제 발언할 수 있는 인원을 기준으로 입력하세요. 0은 자동 추정입니다.')).addText(t=>{countInput=t.inputEl;t.inputEl.type='number';t.inputEl.min='0';t.inputEl.max='32';t.inputEl.step='1';t.setValue(String(this.value.count)).onChange(v=>{this.value.count=Number(v);});});
  advanced.createEl('summary',{text:i18nT('화자 분석 · 음성 프로필 옵션')});
  const modeSetting=new Setting(advanced).setName(i18nT('화자 수 적용 방식')).addDropdown(d=>{modeSelect=d.selectEl;d.addOptions({maximum:i18nT('입력한 인원 이하에서 추정'),exact:i18nT('정확히 이 인원으로 구분')}).setValue(this.value.mode).onChange(v=>{this.value.mode=v as ParticipantLimit['mode'];});});
  new Setting(advanced).setName(i18nT('온라인 쪽 인원')).setDesc(i18nT('온라인 소리에만 적용합니다. 0은 자동 추정입니다.')).addText(t=>{remoteCountInput=t.inputEl;t.inputEl.type='number';t.inputEl.min='0';t.inputEl.max='32';t.inputEl.step='1';t.setValue(String(this.value.remoteCount)).onChange(v=>{this.value.remoteCount=Number(v);});});
  new Setting(advanced).setName(i18nT('온라인 쪽 인원 적용 방식')).addDropdown(d=>{remoteModeSelect=d.selectEl;d.addOptions({maximum:i18nT('입력한 인원 이하에서 추정'),exact:i18nT('정확히 이 인원으로 구분')}).setValue(this.value.remoteMode).onChange(v=>{this.value.remoteMode=v as ParticipantLimit['mode'];});});
  const updateCountLabels=()=>{
   const labels=speakerCountLabels(this.value.audio);
   countSetting.setName(labels.name).setDesc(labels.desc);
   modeSetting.setName(labels.modeName).setDesc(labels.modeDesc);
  };
  new Setting(advanced).setName(i18nT('실시간 잠정 화자 구분')).setDesc(i18nT('시험 기능입니다. 최근 24초를 4초 간격으로 분석하고 화자는 최근 5초를 보류하며 텍스트는 먼저 표시합니다. 오분류가 있을 수 있으며 종료 후 전체 녹음으로 재분석합니다.')).addToggle(t=>{liveToggleEl=t.toggleEl.querySelector('input')??undefined;t.setValue(this.value.liveSpeakers).onChange(v=>this.value.liveSpeakers=v);});
  new Setting(advanced).setName(i18nT('회의 음성으로 프로필 자동 수집')).setDesc(i18nT('참여자에게 음성 특징 저장을 알리고 동의를 받은 경우에만 켜세요. 이름을 확인한 후 로컬에 보관하며, 종료 후 처리합니다.')).addToggle(t=>{voiceToggleEl=t.toggleEl.querySelector('input')??undefined;t.setValue(this.value.voiceProfiles).onChange(v=>this.value.voiceProfiles=v);});
  if(this.audioAvailable){
   let audioSelect:HTMLSelectElement|undefined;
   let audioSelectionEl:HTMLElement|undefined;
   const describeAudioSelection=()=>{
    if(!audioSelectionEl)return;
    if(this.value.audio==='app'&&this.value.audioApp){
     audioSelectionEl.setText(i18nTf`${this.value.audioApp.name} — 선택한 앱의 소리를 녹음합니다.`);
     audioSelectionEl.hidden=false;
    }else{
     audioSelectionEl.setText('');
     audioSelectionEl.hidden=true;
    }
   };
   const audio=new Setting(this.contentEl).setName(i18nT('녹음할 소리')).setDesc(i18nT('시스템 오디오나 앱을 선택하면 Mac 기본 마이크와 함께 하나의 녹음 파일에 저장합니다. 앱은 소리를 재생 중일 때 목록에 나타납니다.')).addDropdown(d=>{
    audioSelect=d.selectEl;
    d.addOption('microphone',i18nT('마이크만'));
    d.addOption('system',i18nT('마이크 + 전체 시스템 오디오'));
    d.addOption('app',i18nT('마이크 + 앱 선택…'));
    d.setValue(this.value.audio).onChange(v=>{
     const next=v as MeetingSetup['audio'];
     if(next==='app'){
      void this.chooseApp(audioSelect,describeAudioSelection,updateCountLabels);
      return;
     }
     this.value.audio=next;
     this.value.audioApp=undefined;
     this.value.audioPids=undefined;
     this.value.audioPid=undefined;
     describeAudioSelection();updateCountLabels();
     if(next==='system')void this.checkPermissions();
     else this.renderPermissionWarning();
    });
   });
   void audio;
   this.audioWarningEl=this.contentEl.createDiv({cls:'lm-permission-container'});
   this.renderPermissionWarning();
   audioSelectionEl=this.contentEl.createEl('p',{cls:'lm-hint lm-audio-selection'});
   describeAudioSelection();
   this.contentEl.createEl('p',{text:i18nT('스피커 재생음이 마이크에 다시 들어가지 않도록 헤드폰 사용을 권장합니다. 시스템 오디오에는 macOS 권한이 필요합니다.'),cls:'lm-hint'});
  }
  this.contentEl.append(advanced);
  updateCountLabels();
  syncDiarization(this.value.diarizationEnabled);
  this.contentEl.createEl('p',{text:i18nT('상한은 인원 수를 억지로 맞추지 않습니다. 고정값도 사람별 구분 정확도를 보장하지는 않습니다.'),cls:'lm-hint'});
  const error=this.contentEl.createDiv({cls:'lm-form-error'}),footer=this.contentEl.createDiv({cls:'lm-form-actions'});
  footer.createEl('button',{text:i18nT('취소')}).addEventListener('click',()=>this.close());
  footer.createEl('button',{text:i18nT('녹음 시작'),cls:'mod-cta'}).addEventListener('click',()=>{void this.submit(error);});
 }
 onClose(){this.closed=true;this.folderSuggest?.close();if(!this.settled)this.done(null);}
 static ask(app:App,value:ParticipantLimit & {diarizationEnabled?:boolean;voiceProfiles?:boolean;liveSpeakers?:boolean;folder?:string},options:AudioOption[]=[],audioAvailable=false,audioHost:MeetingSetupAudioHost|null=null){return new Promise<MeetingSetup|null>(resolve=>new MeetingSetupModal(app,{...value,diarizationEnabled:value.diarizationEnabled!==false,audio:'microphone',folder:value.folder??'',remoteCount:0,remoteMode:'maximum',voiceProfiles:!!value.voiceProfiles,liveSpeakers:value.liveSpeakers!==false},options,audioAvailable,audioHost,resolve).open());}
}
