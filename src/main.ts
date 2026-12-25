import {showInstall,PRIVACY_SETTINGS} from './installer-actions';
import {writingExtension} from './editor-note-widgets';
import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {setTimeout,clearTimeout} from 'node:timers';
import {desktopShell} from './desktop-shell';
import {jsonObject} from './json-value';
import {AudioList,AudioOption,normalizeAudioList} from './audio-apps';
import {AudioPermissions,blockingPermissions,normalizeAudioPermissions,permissionSettingsURL,permissionWarningText} from './audio-permissions';
import {supportFile,supportStatus} from './support-files';
import {BUNDLE_RELEASES_URL,BundleManifest,BundleStatus,bundleMessage,fetchBundleManifest,formatBytes,readInstalledBundle,resolveBundleStatus} from './asr-bundle';
import {openInstallWizard} from './install-wizard';
import {discoverRuntime,rememberRuntime,missingRuntime,runtimeLabels,LocalRuntime} from './local-runtime';
import {AISkillSettings,AISkillId,AI_SKILL_IDS,DEFAULT_AI_SKILLS,normalizeAISkills,aiSkillProfile} from './ai-skills';
import {AIPresetMode,DEFAULT_AI_PRESETS,PresetSelectionMeta,SummaryPreset,localizeBuiltInPresets,normalizeAIPresets,presetContentHash,presetProfile,resetBuiltInPreset as resetBuiltInPresetList,resolveEffectivePreset} from './ai-presets';
import {publishSummary} from './summary-publish';
import {PostprocessLedger,resolveStageDisplay,stageKey,StageRuntimeContext,summarizeStageDisplays} from './postprocess';
import {homedir,release as osRelease,totalmem} from 'node:os';
import {SessionRegistry} from './session-registry';
import {createMeetingNote,meetingFolder,meetingNoteHeader,NotePreparation} from './meeting-files';
import {CorrectionCandidates} from './correction-candidates';
import {Transaction} from '@codemirror/state';
import {noteClock,timeNoteDocument,timedNotes} from './note-timing';
import {MarkdownView,FileSystemAdapter,Notice,Plugin,Setting,TFile,Modal,normalizePath,setIcon,editorInfoField,TFolder,requestUrl} from 'obsidian';
import {existsSync,readFileSync} from 'node:fs';
import {processSupervisor} from './ipc/process-supervisor';
import {join,isAbsolute,dirname,basename} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {mkdir,writeFile,readFile,rename,copyFile,readdir,unlink} from 'node:fs/promises';
import {hoverRecordingRanges} from './summary-content';
import {SummaryAudioIndex,playbackRanges,validSession} from './summary-playback';
import {SummaryReviewStore,ReviewItem} from './summary-review';
import {VoiceProfiles,VoiceFeatures,validateFeatures,autoMatch} from './voice-profiles';
import {VoiceProfilesModal} from './voice-profile-ui';
import {SummaryAudio} from './summary-audio-ui';
import {Meeting,Retranscription,SpeakerRefinement,WorkerEvent,rebaseAnchors,migrateMeeting,timestamp} from './model';
import {gapCandidates,applyMissedSegment,missedSpeakerLabel} from './missed-candidates';
import {PreviewDisplayTrace} from './preview-timing';
import {audioRange} from './audio-review';
import {segmentPlaybackRange} from './segment-playback';
import {WorkerBridge} from './bridge';
import {CalendarModal,TaskModal,openCalendarCandidate} from './calendar';
import {MeetingEditors} from './editor-sync';
import {textChange,transcriptChanges} from './editor-changes';
import {ChangeSet} from '@codemirror/state';
import {attachOverlayDrag,OverlayPosition} from './overlay';
import {LocalDictionary,dictionaryCsv} from './dictionary';
import {DictionaryModal,TermModal,ReviewModal} from './quality-ui';
import {acceptRevision,needsReview,reviewEdit,undoReview} from './quality-model';
import {refineSpeakers} from './speaker-refinement';
import {splitAlignedSpeakers} from './aligned-speakers';
import {previewText,refinePreview,planPreviewCommit,recoverPreviewCommit,buildRestoredMeetingNote} from './live-preview';
import {participantIds,candidateGroups,compactStatus,numberCandidateGroups,removeParticipant,restoreDeletedGroups} from './meeting-presentation';
import {normalizeEvents,meetingDay} from './meeting-dates';
import {ChatGPTAuth} from './openai-auth';
import {MeetingSetupModal} from './meeting-setup';
import {AIControlsModal,ChatGPTWelcomeModal,SummaryTargetInfo} from './ai-ui';
import {AIProvider,DEFAULT_LOCAL_LLM_URL,fetchLocalLlmModels,localModelCacheKey,normalizeLocalLlmUrl,requestLocalPresetRoute,requestLocalSummary,stripLocalModelPrefix} from './local-llm';
import {summaryInput,standaloneSummaryInput,requestPresetRoute,requestSummary,summaryMarkdown,validateSummary,chooseSummaryPath,evidenceRanges,wrapExistingRecordingRanges,SummaryResult,MeetingEvent} from './ai-summary';
import {VIEW,MeetingView} from './views/meeting-view';
import {MeetingSettings,PostprocessConcurrencyMode,TranscriptStyle} from './views/meeting-settings';
import {PostProcessQueue,PostprocessJob,resolvePostprocessPolicy} from './orchestrator/postprocess-queue';
import {SilenceMonitor} from './audio-health';
import {scanIncompleteSessions} from './recovery-scan';
import {ErrorLogStore} from './error-log';
import {handleExternalUri} from './external-uri';
import {appendInputWarning,mergeInputErrorRanges,parseInputErrorRanges} from './audio-input-warning';
import {migrateRecordingPrivacy} from './recording-privacy';
import {normalizeRetentionDays,recordingAudioStats,recordingSessionDirectory,removeRecordingAudio,selectExpiredSessions} from './recording-retention';
import {DEFAULT_LOCALE,Locale,configureLocales,getLocale,intlLocale,isGeneratedSpeakerName,isLocale,setLocale as applyLocale,tLocale} from './i18n';

interface Settings {locale:Locale;aiSkills:AISkillSettings;aiPresets:SummaryPreset[];aiPresetMode:AIPresetMode;vaultId:string;meetingFolder:string;qualityStorage:string;pendingStartDirectory:string;python:string;model:string;storage:string;device:string;lastSession:string;testAudio:string;showTime:boolean;calendarId:string;overlayPosition:OverlayPosition|null;paragraphPauseSeconds:number;dictionaryEnabled:boolean;dictionaryProject:string;expectedSpeakers:number;communityPython:string;communityModel:string;speakerCountMode:'maximum'|'exact';postprocessConcurrency:PostprocessConcurrencyMode;transcriptStyle:TranscriptStyle;diarizationEnabled:boolean;aiProvider:AIProvider;aiModel:string;localLlmUrl:string;localLlmModel:string;aiAutoSummary:boolean;voiceProfilesEnabled:boolean;voiceAutoThreshold:string;voiceAutoMargin:string;summaryFolder:string;recordingRetentionDays:number;recordingRetentionConfirmedDays:number;deleteRecordingAfterProcessing:boolean;}
const SUPPORT_REQUIRED=['worker/main.py','worker/dictionary.py','worker/recording.py','worker/privacy.py','worker/i18n.py','worker/locales/en.json','worker/source_audio.py','native/calendar-bridge-en','locales/en.json'] as const;
const DEFAULT:Settings={locale:DEFAULT_LOCALE,aiSkills:{...DEFAULT_AI_SKILLS},aiPresets:normalizeAIPresets(DEFAULT_AI_PRESETS),aiPresetMode:'auto',vaultId:'',meetingFolder:'',qualityStorage:'',pendingStartDirectory:'',python:'python3',model:'',storage:'',device:'',lastSession:'',testAudio:'',showTime:false,calendarId:'',overlayPosition:null,paragraphPauseSeconds:2.5,dictionaryEnabled:true,dictionaryProject:'',expectedSpeakers:0,communityPython:'',communityModel:'',speakerCountMode:'maximum',postprocessConcurrency:'auto',transcriptStyle:'clean',diarizationEnabled:true,aiProvider:'openai',aiModel:'',localLlmUrl:DEFAULT_LOCAL_LLM_URL,localLlmModel:'',aiAutoSummary:true,voiceProfilesEnabled:false,voiceAutoThreshold:'',voiceAutoMargin:'',summaryFolder:'',recordingRetentionDays:0,recordingRetentionConfirmedDays:0,deleteRecordingAfterProcessing:false};
export default class LocalMeeting extends Plugin {
  settings:Settings={...DEFAULT,aiSkills:{...DEFAULT_AI_SKILLS},aiPresets:normalizeAIPresets(DEFAULT_AI_PRESETS)};
  meeting?:Meeting;
  bridge?:WorkerBridge;
  state=i18nT('대기'); pending=0; lag=0; error='';silenceWarning='';typingPaused=false;
  private silenceMonitor?:SilenceMonitor;
  diagnostics:Record<string,unknown>={};private inputErrorNoticeShown=false;private protocol=0;private dictionaryUpdates:Promise<unknown>=Promise.resolve();private persistFailed=false;
  private ledgers=new Map<string,PostprocessLedger>();private registry?:SessionRegistry;private registryHome='';private errorLog?:ErrorLogStore;private summaryAudio?:SummaryAudio;private audioIndex?:SummaryAudioIndex;private reviewStore?:SummaryReviewStore;private reviewDirectory?:string;
  private postprocessQueue!:PostProcessQueue;private captureAsrSucceeded=false;private captureWorkerFailed=false;
  private activeWorkerStages=new Map<string,Set<string>>();private postprocessModalRefresh?:()=>void;private ribbonIcon?:HTMLElement;
  private standalonePresetModes=new Map<string,AIPresetMode>();private activeSyncChain:Promise<unknown>=Promise.resolve();private aiProgressListeners=new Set<()=>void>();
  private aiSkillWrites:Promise<unknown>=Promise.resolve();
  private auth!:ChatGPTAuth;private summaryBusy=false;private errorNotices=new Map<string,number>();private bundleManifest:BundleManifest|null=null;
  private editors!:MeetingEditors;
  private writes:Promise<unknown>=Promise.resolve();
  private status!:HTMLElement;
  private closing=false;
  private transitioning=false;
  private sessionAudio?:{helper:string;pids?:number[];pid?:number;watchAppPid?:number};
  private voiceStore?:VoiceProfiles;private voiceRoot='';
  private setupMissing=false;
  private checkingSetup=false;
  private settingsTab?:MeetingSettings;
  private overlay!:HTMLElement;
  private overlayButton!:HTMLButtonElement;
  private overlayState!:HTMLElement;
  private overlayReview!:HTMLElement;
  private overlayDrag?:ReturnType<typeof attachOverlayDrag>;
  private popup!:HTMLElement;
  private recordingMeetingId?:string;private deletingMeetingId?:string;private retentionRunning=false;private retentionNoticeShown=false;
  private noteRefresh?:ReturnType<typeof setTimeout>;
  private persistTimer?:number;private checkpointTimer?:ReturnType<typeof setTimeout>;private candidatesStore?:CorrectionCandidates;private candidatesRoot='';private displayTrace=new PreviewDisplayTrace();
  async onload(){
    const saved=await this.loadData() as Record<string,unknown>|null;
    if(saved&&typeof saved==='object'){
      const stale=['diarModel','diarLibrary','finalizeSpeakers','alignerModel'];
      if(stale.some(key=>key in saved)){for(const key of stale)delete saved[key];await this.saveData(saved);}
    }
    configureLocales(this.localeDirectories());this.settings=Object.assign({},DEFAULT,saved);this.settings.locale=isLocale(saved?.locale)?saved.locale:DEFAULT_LOCALE;applyLocale(this.settings.locale);this.settings.aiSkills=normalizeAISkills(saved?.aiSkills);this.settings.aiPresets=normalizeAIPresets(saved?.aiPresets,this.settings.locale);const rawPresetMode=typeof saved?.aiPresetMode==='string'?saved.aiPresetMode.trim():'';this.settings.aiPresetMode=rawPresetMode==='auto'||this.settings.aiPresets.some(p=>p.id===rawPresetMode)?rawPresetMode:'auto';if(!validSession(this.settings.vaultId))this.settings.vaultId=randomUUID();if(!this.settings.qualityStorage&&isAbsolute(this.settings.storage))this.settings.qualityStorage=this.settings.storage;await this.saveData(this.settings);
    if(!Number.isInteger(this.settings.expectedSpeakers)||this.settings.expectedSpeakers<0||this.settings.expectedSpeakers>32)this.settings.expectedSpeakers=0;
    if(![2,2.5,3].includes(this.settings.paragraphPauseSeconds))this.settings.paragraphPauseSeconds=2.5;
    if(!['maximum','exact'].includes(this.settings.speakerCountMode))this.settings.speakerCountMode='maximum';
    if(!['auto','concurrent','defer'].includes(this.settings.postprocessConcurrency))this.settings.postprocessConcurrency='auto';
    if(!['openai','local'].includes(this.settings.aiProvider))this.settings.aiProvider='openai';
    if(typeof this.settings.localLlmUrl!=='string'||!this.settings.localLlmUrl.trim())this.settings.localLlmUrl=DEFAULT_LOCAL_LLM_URL;
    if(typeof this.settings.localLlmModel!=='string')this.settings.localLlmModel='';
    if(typeof this.settings.voiceAutoThreshold!=='string')this.settings.voiceAutoThreshold='';if(typeof this.settings.voiceAutoMargin!=='string')this.settings.voiceAutoMargin='';
    try{this.settings.recordingRetentionDays=normalizeRetentionDays(saved?.recordingRetentionDays??0);}catch{this.settings.recordingRetentionDays=0;}
    try{this.settings.recordingRetentionConfirmedDays=normalizeRetentionDays(saved?.recordingRetentionConfirmedDays??0);}catch{this.settings.recordingRetentionConfirmedDays=0;}
    this.settings.deleteRecordingAfterProcessing=saved?.deleteRecordingAfterProcessing===true;
    this.postprocessQueue=new PostProcessQueue({
      policy:()=>resolvePostprocessPolicy(this.settings.postprocessConcurrency,totalmem()),
      runRefine:(job,signal)=>this.runBackgroundRefine(job,signal),
      runRescan:(job,signal)=>this.runBackgroundRescan(job,signal),
      onChange:()=>this.refresh(),
      onError:(job,kind,error)=>this.showError((kind==='rescan'?i18nT('이전 회의 재전사 후보 보류: '):i18nT('이전 회의 후처리 오류: '))+String(error),`postprocess-${kind}`,{sessionId:job.sessionId,notePath:job.notePath})
    });
    const adapter=this.app.vault.adapter as FileSystemAdapter;
    await this.connectLocalRuntime();
    const secretId='local-meeting-chatgpt-'+createHash('sha256').update(adapter.getBasePath()).digest('hex').slice(0,16);
    this.auth=new ChatGPTAuth({read:async()=>{const value=this.app.secretStorage.getSecret(secretId);return value?JSON.parse(value) as import('./openai-auth').AuthData:null;},write:async value=>this.app.secretStorage.setSecret(secretId,JSON.stringify(value))},url=>desktopShell().openExternal(url));
    this.editors=new MeetingEditors(view=>view.state.field(editorInfoField,false)?.file?.path,paused=>{this.typingPaused=paused;this.refresh();},(path,update)=>{
      const m=this.meeting;if(!m||path!==m.note)return;
      const user=update.transactions.some(t=>t.docChanged&&t.annotation(Transaction.addToHistory)!==false);
      const recording=this.bridge&&!this.closing&&this.recordingMeetingId===m.id;
      timeNoteDocument(m,update.startState.doc.toString(),update.state.doc.toString(),update.changes,recording?noteClock(this.diagnostics,Date.now()):null,user);
      // Never dispatch a preview transaction inside a CodeMirror update.
      if(recording&&user&&m.presentation==='ghost'&&!this.noteRefresh){
        this.noteRefresh=setTimeout(()=>{
          this.noteRefresh=undefined;
          if(this.meeting===m&&m.presentation==='ghost')this.showPreview(m,false);
        },150);
        if(!this.checkpointTimer)this.checkpointTimer=setTimeout(()=>{
          this.checkpointTimer=undefined;
          if(this.meeting===m)this.writes=this.writes.then(()=>this.saveMeeting(m)).catch(e=>this.showError(String(e)));
        },3000);
      }
    },sample=>this.previewRendered(sample));
    this.registerEditorExtension(this.editors.extension);
    this.registerEditorExtension(writingExtension(view=>{
      const m=this.meeting;
      return m&&view.state.field(editorInfoField,false)?.file?.path===m.note?m:undefined;
    }));
    this.registryHome=join(homedir(),'Library','Application Support','obsidian-local-meeting','vaults',this.settings.vaultId);
    this.errorLog=new ErrorLogStore(join(this.registryHome,'logs','error-log.jsonl'));
    this.registry=new SessionRegistry(join(this.registryHome,'registry.json'));await this.registry.load();
    const roots=[this.settings.storage,this.settings.qualityStorage,...(this.settings.lastSession?[dirname(this.settings.lastSession)]:[])].filter(p=>isAbsolute(p));const indexes:Record<string,string>[]=[];
    for(const root of new Set(roots))try{indexes.push(JSON.parse(await readFile(join(root,'.local-meeting-quality',`summary-audio-${createHash('sha256').update(adapter.getBasePath()).digest('hex').slice(0,16)}.json`),'utf8')) as Record<string,string>);}catch{/* Missing optional metadata is handled by the caller. */}
    await this.registry.importRoots(roots,indexes);
    this.audioIndex=new SummaryAudioIndex(join(this.registryHome,'summary-audio.json'),()=>this.summaryAudio?.refresh());await this.audioIndex.load();for(const entry of this.registry.summaryNotes())this.audioIndex.register(entry.path,entry.session);await this.audioIndex.flush();
    this.summaryAudio=new SummaryAudio(this.app,this.audioIndex,{root:()=>this.root(),resolveRecording:id=>this.recordingFile(id),recording:()=>!!this.bridge&&!this.closing,systemAudio:()=>!!this.sessionAudio,fileOf:view=>view.state.field(editorInfoField,false)?.file?.path});
    this.registerEditorExtension(this.summaryAudio.extension);this.registerMarkdownPostProcessor((element,context)=>this.summaryAudio?.process(element,context.sourcePath));
    this.registerView(VIEW,leaf=>new MeetingView(leaf,this));
    this.registerObsidianProtocolHandler('local-meeting',params=>{
      void this.guard(async()=>{
        // External callers may only navigate or change display state. In particular,
        // obsidian://local-meeting?op=stop|recover|test cannot control recording.
        await handleExternalUri(params,{
          time:()=>this.toggleTime(),
          minimize:()=>{for(const leaf of this.app.workspace.getLeavesOfType(VIEW))leaf.detach();},
          calendar:()=>this.openCalendar(),
          ai:()=>{new AIControlsModal(this.app,this).open();},
          dictionary:()=>{new DictionaryModal(this.app,this).open();},
          review:()=>{new ReviewModal(this.app,this).open();},
          controls:()=>this.openControls(),
        });
      });
    });
    this.settingsTab=new MeetingSettings(this.app,this);
    this.addSettingTab(this.settingsTab);
    this.setupMissing=this.localBundleStatus.state==='missing';
    this.registerEvent(this.app.workspace.on('active-leaf-change',()=>{this.refresh();this.activeSyncChain=this.activeSyncChain.then(()=>this.syncMeetingToActiveFile()).catch(e=>this.logError('active-sync',e,undefined,'warn'));}));
    this.registerEvent(this.app.workspace.on('layout-change',()=>this.refresh()));
    this.app.workspace.onLayoutReady(()=>{this.writes=this.writes.then(async()=>{await this.migrateCurrentNote();await this.notifyIncompleteSessions();await this.maintainRecordingStorage();}).catch(error=>this.showError(String(error)));void this.checkBundleNotice();});
    this.registerInterval(window.setInterval(()=>{void this.applyRecordingRetention().catch(error=>this.logError('recording-retention',error,undefined,'warn'));},24*60*60*1000));
    this.status=this.addStatusBarItem();this.createOverlay();this.refresh();
    this.registerEvent(this.app.workspace.on('editor-change',(editor,info)=>{
      const meeting=this.meeting;if(!meeting||info.file?.path!==meeting.note)return;
      const value=editor.getValue();if(meeting.noteSnapshot!==undefined)rebaseAnchors(meeting,meeting.noteSnapshot,value);
      const target=meeting;
      window.clearTimeout(this.persistTimer);this.persistTimer=window.setTimeout(()=>{this.persistTimer=undefined;this.writes=this.writes.then(()=>this.saveMeeting(target)).catch(error=>this.showError(error,'editor-save'));},400);
    }));
    this.registerEvent(this.app.vault.on('rename',(file,oldPath)=>{this.postprocessQueue?.renameNote(oldPath,file.path);this.writes=this.writes.then(async()=>{await this.registry?.renameNote(oldPath,file.path);this.audioIndex?.rename(oldPath,file.path);await this.audioIndex?.flush();const m=this.meeting;if(!m)return;const moved=(p:string)=>p===oldPath?file.path:p.startsWith(oldPath+'/')?file.path+p.slice(oldPath.length):p;const old=m.note,nextNote=moved(m.note),nextSummary=m.aiSummary?moved(m.aiSummary.note):undefined;const noteChanged=nextNote!==old,summaryChanged=Boolean(m.aiSummary&&nextSummary!==m.aiSummary.note);let publishChanged=false;await this.ledgerFor(m.directory).read().then(async d=>{if(d.publish&&moved(d.publish.note)!==d.publish.note){publishChanged=true;await this.ledgerFor(m.directory).update(cur=>{if(cur.publish)cur.publish.note=moved(cur.publish.note);});}}).catch(()=>{});if(!noteChanged&&!summaryChanged&&!publishChanged)return;m.note=nextNote;if(m.aiSummary&&nextSummary)m.aiSummary.note=nextSummary;if(noteChanged){this.editors.clearPreview(old);this.showPreview();}await this.saveMeeting(m);}).catch(e=>this.showError(e,'rename'));}));
    this.registerEvent(this.app.vault.on('delete',file=>{
      const deletedPath=file.path;
      const matches=(p?:string)=>Boolean(p&&(p===deletedPath||p.startsWith(deletedPath+'/')));
      this.editors.clearPreview(deletedPath);
      const m=this.meeting;
      if(!m||this.deletingMeetingId===m.id)return;
      if(matches(m.note)){
        this.editors.clearPreview(m.note);
        const recording=Boolean(this.bridge&&!this.closing);
        this.logError('note-deleted',i18nTf`회의록 파일이 삭제됨: ${m.note}`,{deletedPath,recording},'warn');
        if(recording){
          this.stop();
          this.state=i18nT('원본 노트 삭제됨 · 녹음 중지');
          new Notice(i18nT('전사 중인 회의록이 삭제되어 녹음을 안전하게 중지했습니다. 녹음과 전사 기록은 로컬에 보관되어 있으며 ‘삭제된 회의록 복원’으로 다시 만들 수 있습니다.'),12000);
        }else{
          new Notice(i18nT('연결된 회의록이 삭제되었습니다. 로컬 녹음·전사 기록은 유지되며 ‘삭제된 회의록 복원’으로 다시 만들 수 있습니다.'),10000);
        }
        this.refresh(true);
      }else if(matches(m.aiSummary?.note)){
        this.logError('summary-note-deleted',i18nTf`정리 노트가 삭제됨: ${m.aiSummary?.note??deletedPath}`,{deletedPath},'warn');
        this.refresh(true);
      }
    }));
    this.registerLocalizedCommands();
    this.ribbonIcon=this.addRibbonIcon('mic',i18nT('로컬 회의록'),()=>{void this.openControls();});
  }
  logError(source:string,error:unknown,context?:Record<string,string|number|boolean|null>,level:'error'|'warn'='error'){
    const targetPath=this.summaryTarget().path||this.meeting?.note;
    void this.errorLog?.record({level,source,error,sessionId:this.meeting?.id,notePath:targetPath,state:this.state,pluginVersion:this.manifest?.version,context});
  }
  clearError(){if(this.error){this.error='';this.refresh(true);}}
  async guard(action:()=>Promise<void>,source='action'){try{await action();}catch(error){this.showError(error,source);}}
  showError(error:unknown,source='runtime',context?:Record<string,string|number|boolean|null>){
    const message=error instanceof Error?(error.message||String(error)):String(error);
    this.logError(source,error,context);
    this.error=message;const now=Date.now();if(now-(this.errorNotices.get(message)??0)>60000){this.errorNotices.set(message,now);new Notice(message,8000);}this.refresh();
  }
  async openErrorLog(){
    const store=this.errorLog;
    if(!store)throw new Error(i18nT('오류 로그 저장소가 초기화되지 않았습니다.'));
    const modal=new Modal(this.app);
    modal.setTitle(i18nT('오류 로그'));
    modal.modalEl.addClass('lm-process-modal');
    const render=async()=>{
      const entries=await store.recent(50);
      const root=modal.contentEl;root.empty();
      root.createEl('p',{text:i18nTf`저장 위치: ${store.file}`,cls:'lm-target-path'});
      const actions=root.createDiv({cls:'lm-form-actions'});
      actions.createEl('button',{text:i18nT('로그 파일 위치 열기')}).addEventListener('click',()=>{
        const target=existsSync(store.file)?store.file:dirname(store.file);
        desktopShell().showItemInFolder(target);
      });
      const clearBtn=actions.createEl('button',{text:i18nT('오류 로그 비우기')});
      clearBtn.disabled=!entries.length;
      clearBtn.addEventListener('click',()=>{
        void store.clear().then(()=>render()).catch(e=>new Notice(String(e)));
      });
      if(!entries.length){
        root.createEl('p',{text:i18nT('저장된 오류 로그가 없습니다.'),cls:'lm-hint'});
        return;
      }
      for(const entry of entries){
        const card=root.createDiv({cls:'lm-error-log-entry'});
        const time=new Date(entry.timestamp).toLocaleString(intlLocale(this.settings.locale),{hour12:false});
        card.createDiv({text:`${time} · ${entry.source}${entry.level==='warn'?i18nT(' (경고)'):''}`,cls:'lm-error-log-meta'});
        card.createEl('p',{text:entry.message,cls:'lm-error-log-message'});
        const details:string[]=[];
        if(entry.notePath)details.push(i18nTf`문서: ${entry.notePath}`);
        if(entry.sessionId)details.push(i18nTf`세션: ${entry.sessionId.slice(0,8)}`);
        if(entry.state)details.push(i18nTf`상태: ${entry.state}`);
        if(details.length)card.createDiv({text:details.join(' · '),cls:'lm-hint'});
        if(entry.stack){
          const fold=card.createEl('details');
          fold.createEl('summary',{text:i18nT('상세 스택 보기')});
          fold.createEl('pre',{text:entry.stack,cls:'lm-error-log-stack'});
        }
      }
    };
    await render();
    modal.open();
  }
  get postprocessQueueLabel(){return this.postprocessQueue?.snapshot().label??'';}
  refresh(force=false){
    const bg=this.postprocessQueue?.snapshot();
    const label=compactStatus(this.state,!!this.bridge,this.closing,this.summaryBusy,this.error,!!this.meeting?.segments.length);
    this.status?.setText(i18nTf`회의록 · ${label}${this.bridge&&this.pending>0?i18nT(' · 처리 중 ')+this.pending+i18nT('개'):''}${bg&&bg.total>0?i18nT(' · 후처리 ')+bg.total+i18nT('건'):''}`);
    if(this.overlay)this.overlay.hidden=this.app.workspace.getLeavesOfType(VIEW).some(leaf=>leaf.view.containerEl.offsetWidth>0);
    this.overlay?.toggleClass('is-running',!!this.bridge&&!this.closing);this.overlay?.toggleClass('is-processing',!!this.bridge&&this.closing||this.summaryBusy);this.overlay?.toggleClass('has-error',!!this.error);
    if(this.overlayReview)this.overlayReview.hidden=true;
    const setup=this.installActionVisible;
    this.overlay?.toggleClass('needs-setup',setup);
    this.overlayState?.setText(setup?i18nT('음성 엔진 설치하기'):label);
    this.overlayButton?.setAttribute('aria-label',setup?i18nT('음성 엔진 설치하기'):i18nTf`로컬 회의록: ${label}. 클릭하면 제어 메뉴를 엽니다.`);
    this.overlayButton?.setAttribute('title',i18nTf`${this.state}\n드래그하여 이동`);
    for(const leaf of this.app.workspace.getLeavesOfType(VIEW)) if(leaf.view instanceof MeetingView) leaf.view.render(force);
    this.postprocessModalRefresh?.();
    for(const listener of this.aiProgressListeners)listener();
  }
  async openControls(){let leaf=this.app.workspace.getLeavesOfType(VIEW)[0];if(!leaf){leaf=this.app.workspace.getRightLeaf(false)??undefined;await leaf?.setViewState({type:VIEW,active:true});}if(leaf)await this.app.workspace.revealLeaf(leaf);}
  private createOverlay(){
    this.overlay=activeDocument.body.createDiv({cls:'lm-overlay'});this.overlayButton=this.overlay.createEl('button',{cls:'lm-overlay-icon',attr:{'aria-label':i18nT('로컬 회의록 제어'),'aria-expanded':'false'}});setIcon(this.overlayButton,'mic');
    this.overlayButton.createSpan({cls:'lm-overlay-label',text:i18nT('회의록')});
    this.overlayState=this.overlayButton.createSpan({cls:'lm-overlay-state',text:i18nT('대기')});
    this.overlayReview=this.overlayButton.createSpan({cls:'lm-overlay-review'});this.overlayReview.hidden=true;
    this.popup=this.overlay.createDiv({cls:'lm-overlay-menu'});this.popup.hidden=true;
    const action=(label:string,fn:()=>void)=>{this.popup.createEl('button',{text:label}).addEventListener('click',()=>{fn();this.popup.hidden=true;this.overlayButton.setAttribute('aria-expanded','false');});};
    this.overlayDrag=attachOverlayDrag({overlay:this.overlay,button:this.overlayButton,menu:this.popup,getPosition:()=>this.settings.overlayPosition,savePosition:position=>{this.settings.overlayPosition=position;void this.guard(()=>this.saveData(this.settings));}});
    this.register(()=>this.overlayDrag?.dispose());
    action(i18nT('녹음 시작 / 중지'),()=>this.toggleRecording());action(i18nT('상세 보기'),()=>{void this.openControls();});action(i18nT('시간 표시 켜기 / 끄기'),()=>{void this.guard(()=>this.toggleTime());});action(i18nT('캘린더'),()=>this.openCalendar());action(i18nT('노트에 할 일 추가'),()=>new TaskModal(this.app).open());
    action(i18nT('버튼 위치 초기화'),()=>{this.settings.overlayPosition=null;this.overlayDrag?.refreshPosition();void this.guard(()=>this.saveData(this.settings));});
    action(i18nT('임시 전사를 본문으로 확정'),()=>{void this.reviewWrite(async()=>{if(this.bridge)throw new Error(i18nT('녹음과 후처리가 끝난 뒤 확정하세요.'));await this.finishPreview();});});
    action(i18nT('회의 사전'),()=>new DictionaryModal(this.app,this).open());action(i18nT('확인 필요한 발언 검토'),()=>new ReviewModal(this.app,this).open());
    this.overlayButton.addEventListener('click',()=>{if(this.installActionVisible){this.openBundleInstall();return;}this.popup.hidden=!this.popup.hidden;this.overlayButton.setAttribute('aria-expanded',String(!this.popup.hidden));this.overlayDrag?.layoutMenu();});
    this.registerDomEvent(this.overlay.ownerDocument,'keydown',event=>{if(event.key==='Escape'&&!this.popup.hidden){this.popup.hidden=true;this.overlayButton.setAttribute('aria-expanded','false');this.overlayButton.focus();}});
    this.registerDomEvent(this.overlay.ownerDocument,'click',event=>{if(!this.overlay.contains(event.target as Node)){this.popup.hidden=true;this.overlayButton.setAttribute('aria-expanded','false');}});
  }
  get isStopping(){return this.closing&&!!this.bridge;}
  toggleRecording(){if(this.bridge)this.stop();else void this.guard(()=>this.start());}
  async toggleControls(){const leaves=this.app.workspace.getLeavesOfType(VIEW);if(leaves.length)for(const leaf of leaves)leaf.detach();else await this.openControls();}
  openCalendar(){new CalendarModal(this.app,{helper:this.supportFile('native/calendar-bridge'),localeDir:this.localeDirectory(),calendarId:this.settings.calendarId,saveCalendar:async id=>{this.settings.calendarId=id;await this.saveData(this.settings);}}).open();}
  async openRecordingFolder(){
    const path=this.meeting?(this.registry?await this.registry.directory(this.meeting.id):this.meeting.directory):undefined;if(!path)throw new Error(i18nT('저장된 회의 녹음이 없습니다.'));
    const recording=join(path,'recording.wav');
    if(!existsSync(recording)){
      if(this.bridge)throw new Error(i18nT('녹음 파일을 준비 중입니다. 잠시 후 다시 열어 주세요.'));
      new Notice(i18nT('이전 회의의 전체 녹음 파일을 준비합니다.'));
      const rec=await processSupervisor.run({command:this.settings.python,args:[this.supportFile('worker/recording.py'),'--session',path],timeoutMs:90000,maxStdoutBytes:65536});
      if(rec.code!==0)throw new Error(rec.stderr||i18nT('전체 녹음 파일을 준비하지 못했습니다.'));
    }
    const shell=desktopShell();shell.showItemInFolder(recording);
  }

  async setRecordingRetentionDays(value:unknown):Promise<boolean>{
    const days=normalizeRetentionDays(value),priorDays=this.settings.recordingRetentionDays,priorConfirmed=this.settings.recordingRetentionConfirmedDays;
    if(days===priorDays&&priorConfirmed===days)return true;
    if(days>0){
      const preview=await this.previewRecordingRetention(days);
      if(preview.count>0&&!await this.confirmRecordingRetention(days,preview))return false;
    }
    this.settings.recordingRetentionDays=days;
    this.settings.recordingRetentionConfirmedDays=days;
    try{await this.saveData(this.settings);this.retentionNoticeShown=false;return true;}
    catch(error){this.settings.recordingRetentionDays=priorDays;this.settings.recordingRetentionConfirmedDays=priorConfirmed;throw error;}
  }
  async setDeleteRecordingAfterProcessing(enabled:boolean){this.settings.deleteRecordingAfterProcessing=enabled===true;await this.saveData(this.settings);}

  private async maintainRecordingStorage(){
    const entries=Object.values(this.registry?.entries()??{});
    const roots=[this.settings.storage,this.settings.qualityStorage,...entries.flatMap(entry=>[entry.directory,dirname(entry.directory)]),...(this.settings.lastSession?[dirname(this.settings.lastSession)]:[])].filter(isAbsolute);
    try{await migrateRecordingPrivacy([...new Set(roots)]);}catch(error){this.logError('recording-privacy-migration',error,undefined,'warn');}
    try{await this.applyRecordingRetention();}catch(error){this.logError('recording-retention',error,undefined,'warn');}
  }

  private async retentionCandidates():Promise<{id:string;directory:string;startedMs:number}[]>{
    const candidates:{id:string;directory:string;startedMs:number}[]=[];
    if(!this.registry)return candidates;
    for(const [id,entry] of Object.entries(this.registry.entries())){
      if(this.postprocessQueue?.isSessionQueued(id)||(this.bridge&&this.meeting?.id===id))continue;
      try{
        const saved=JSON.parse(await readFile(join(entry.directory,'meeting.json'),'utf8')) as Partial<Meeting>;
        if(saved.id!==id||typeof saved.started!=='string')continue;
        if(saved.presentation&&saved.presentation!=='document')continue;
        if(saved.pipelineVersion===3&&saved.diarizationEnabled!==false&&!saved.speakerPassId)continue;
        if(this.hasUnreviewedAudioReview(saved as Meeting))continue;
        candidates.push({id,directory:entry.directory,startedMs:Date.parse(saved.started)});
      }catch{/* Missing or damaged sessions are never deleted automatically. */}
    }
    return candidates;
  }

  async previewRecordingRetention(value:unknown):Promise<{count:number;bytes:number}>{
    const days=normalizeRetentionDays(value);
    if(days<=0||!this.registry)return {count:0,bytes:0};
    let count=0,bytes=0;
    for(const session of selectExpiredSessions(await this.retentionCandidates(),Date.now(),days)){
      if(basename(session.directory)!==session.id)continue;
      try{const stats=await recordingAudioStats(dirname(session.directory),session.id);if(stats.files){count++;bytes+=stats.bytes;}}catch{/* Missing or damaged sessions are not counted. */}
    }
    return {count,bytes};
  }

  private confirmRecordingRetention(days:number,preview:{count:number;bytes:number}):Promise<boolean>{
    return new Promise(resolve=>{
      const modal=new Modal(this.app);let settled=false;
      const finish=(value:boolean)=>{if(settled)return;settled=true;resolve(value);modal.close();};
      modal.setTitle(i18nT('녹음 자동 삭제 확인'));
      modal.contentEl.createEl('p',{text:i18nTf`보관 기간을 ${days}일로 설정하면 다음 정리 때 완료된 회의 ${preview.count}개의 녹음 파일(약 ${formatBytes(preview.bytes)})이 macOS 휴지통으로 이동합니다. 지금 바로 삭제하지는 않습니다.`});
      const actions=modal.contentEl.createDiv({cls:'lm-form-actions'});
      actions.createEl('button',{text:i18nT('취소')}).addEventListener('click',()=>finish(false));
      actions.createEl('button',{text:i18nT('설정 저장'),cls:'mod-warning'}).addEventListener('click',()=>finish(true));
      modal.onClose=()=>{if(!settled){settled=true;resolve(false);}};
      modal.open();
    });
  }

  private async applyRecordingRetention(){
    const days=normalizeRetentionDays(this.settings.recordingRetentionDays);
    if(days<=0||!this.registry)return;
    if(this.settings.recordingRetentionConfirmedDays!==days){
      if(!this.retentionNoticeShown){this.retentionNoticeShown=true;new Notice(i18nT('녹음 자동 삭제 기간이 아직 확인되지 않았습니다. 설정에서 기간을 다시 저장해 주세요.'),10000);}
      return;
    }
    if(this.retentionRunning)return;
    this.retentionRunning=true;
    try{
      let deleted=0;
      for(const session of selectExpiredSessions(await this.retentionCandidates(),Date.now(),days)){
        if(basename(session.directory)!==session.id)continue;
        try{if(await removeRecordingAudio(dirname(session.directory),session.id,path=>desktopShell().trashItem(path)))deleted++;}catch(error){this.logError('recording-retention',error,{sessionId:session.id},'warn');}
      }
      if(deleted)new Notice(i18nTf`보관 기간이 지난 녹음 ${deleted}건을 macOS 휴지통으로 이동했습니다. 회의록과 전사 기록은 유지됩니다.`,10000);
    }finally{this.retentionRunning=false;}
  }

  private hasUnreviewedAudioReview(m:Meeting):boolean{
    if(m.inputErrorRanges?.length)return true;
    if(m.missedCandidates?.some(candidate=>candidate.state==='candidate'))return true;
    if(m.segments?.some(segment=>segment.retranscription?.state==='candidate'))return true;
    // Rescan artifacts may contain candidates that have not been loaded into the meeting yet.
    return Boolean(m.retranscriptionFiles?.length&&m.missedCandidates===undefined);
  }

  private async cleanupRecordingAfterProcessing(m:Meeting):Promise<boolean>{
    if(!this.settings.deleteRecordingAfterProcessing)return false;
    if(this.hasUnreviewedAudioReview(m))return false;
    if(this.bridge&&this.recordingMeetingId===m.id)return false;
    if(!m.presentation||m.presentation!=='document')return false;
    if(m.diarizationEnabled!==false&&!m.speakerPassId)return false;
    if(this.settings.aiAutoSummary&&(!m.aiSummary||m.aiSummary.stale))return false;
    const queued=this.postprocessQueue?.snapshot();
    if(queued?.pending.some(job=>job.sessionId===m.id)||queued?.pendingRescans.some(job=>job.sessionId===m.id))return false;
    const directory=this.registry?await this.registry.directory(m.id):m.directory;
    if(basename(directory)!==m.id)return false;
    const removed=await removeRecordingAudio(dirname(directory),m.id);
    if(removed){
      this.logError('recording-auto-deleted',i18nT('설정에 따라 처리 완료 후 녹음을 삭제했습니다.'),{sessionId:m.id},'warn');
      if(this.meeting?.id===m.id){this.state=i18nT('전사·정리 완료 · 녹음 삭제됨');this.refresh(true);}
      new Notice(i18nT('전사와 정리가 끝나 녹음 파일을 삭제했습니다. 회의록과 전사 기록은 유지됩니다.'),10000);
    }
    return removed;
  }

  async deleteMeetingAndRecording(){
    const m=this.meeting;
    if(!m)throw new Error(i18nT('삭제할 회의가 없습니다.'));
    if(this.bridge||this.summaryBusy||this.transitioning)throw new Error(i18nT('진행 중인 녹음과 처리가 끝난 뒤 삭제하세요.'));
    if(this.postprocessQueue?.isSessionQueued(m.id))throw new Error(i18nT('이 회의의 백그라운드 후처리가 끝난 뒤 삭제하세요.'));
    const directory=this.registry?await this.registry.directory(m.id):m.directory;
    const session=await recordingSessionDirectory(dirname(directory),m.id);
    const file=this.app.vault.getAbstractFileByPath(m.note);
    let noteError:string|undefined;
    this.deletingMeetingId=m.id;
    try{
      // Trash the recording first. If this fails, the note is still intact.
      await desktopShell().trashItem(session);
      this.meeting=undefined;this.recordingMeetingId=undefined;
      if(file instanceof TFile)await this.app.fileManager.trashFile(file).catch(error=>{noteError=error instanceof Error?error.message:String(error);});
    }finally{this.deletingMeetingId=undefined;}
    await this.registry?.forget(m.id);
    this.ledgers.delete(directory);
    if(this.settings.lastSession===directory){this.settings.lastSession='';await this.saveData(this.settings);}
    this.refresh(true);
    if(noteError)throw new Error(i18nTf`녹음 폴더는 휴지통으로 이동했지만 회의록 삭제에 실패했습니다: ${noteError}`);
  }

  openDeleteMeetingDialog(){
    const m=this.meeting;if(!m)return;
    const modal=new Modal(this.app);modal.setTitle(i18nT('회의와 녹음 함께 삭제'));
    modal.contentEl.createEl('p',{text:i18nTf`${m.note} 회의록과 녹음·전사 데이터를 삭제합니다. 회의록은 Obsidian의 삭제 설정을 따르고, 녹음 폴더는 macOS 휴지통으로 이동합니다. AI 정리 노트는 삭제하지 않습니다.`});
    const actions=modal.contentEl.createDiv({cls:'lm-form-actions'});
    actions.createEl('button',{text:i18nT('취소')}).addEventListener('click',()=>modal.close());
    const remove=actions.createEl('button',{text:i18nT('함께 삭제'),cls:'mod-warning'});
    remove.addEventListener('click',()=>{remove.disabled=true;void this.deleteMeetingAndRecording().then(()=>modal.close()).catch(error=>this.showError(error,'delete-meeting')).finally(()=>{remove.disabled=false;});});
    modal.open();
  }

  async toggleTime(){this.settings.showTime=!this.settings.showTime;await this.saveData(this.settings);this.writes=this.writes.then(async()=>{if(this.meeting)await this.renderSegments(this.meeting.segments.map(s=>s.id),'time');this.refresh(true);});await this.writes;new Notice(this.settings.showTime?i18nT('시간 표시 켬'):i18nT('시간 표시 끔'));}
  private async notifyIncompleteSessions(){
    if(!this.registry)return;
    const found=(await scanIncompleteSessions(this.registry.entries())).filter(s=>!(this.bridge&&this.meeting?.id===s.sessionId)&&!this.postprocessQueue.isSessionQueued(s.sessionId));
    if(!found.length)return;
    new Notice(i18nTf`미완료 회의 ${found.length}건이 감지됐습니다. ‘회의 처리 단계와 이어서 처리’ 또는 ‘마지막 세션 복구’에서 이어서 진행할 수 있습니다.`,12000);
  }
  async migrateCurrentNote(){
    if(!this.meeting&&this.settings.lastSession){const id=basename(this.settings.lastSession),path=this.registry&&validSession(id)?await this.registry.directory(id):this.settings.lastSession;this.meeting=JSON.parse(await readFile(join(path,'meeting.json'),'utf8')) as Meeting;}
    const meeting=this.meeting;if(!meeting)return;
    if(this.registry){meeting.directory=await this.registry.directory(meeting.id);meeting.note=this.registry.resolveNote(meeting.id,meeting.note);if(meeting.aiSummary)meeting.aiSummary.note=this.registry.resolveNote(meeting.id,meeting.aiSummary.note);}
    await this.registerSummaryAudio(meeting);
    if(meeting.presentation&&meeting.presentation!=='document'){
      const file=this.app.vault.getAbstractFileByPath(meeting.note);if(!(file instanceof TFile))return;
      const doc=this.editors.find(meeting.note)?.state.doc.toString()??await this.app.vault.read(file),recovery=recoverPreviewCommit(meeting,doc);
      if(recovery==='committed'){this.editors.clearPreview(meeting.note);await this.saveMeeting();}
      else if(recovery==='ambiguous'){meeting.presentation='ghost';this.showPreview();new Notice(i18nT('확정 기록 중 본문이 바뀌었습니다. 임시 전사는 보존됐습니다. 본문 확인 후 ‘임시 전사를 본문으로 확정’을 실행하세요.'),15000);}
      else if(meeting.presentation==='committing')await this.finishPreview();else this.showPreview();
      this.refresh();return;
    }
    const file=this.app.vault.getAbstractFileByPath(meeting.note);if(!(file instanceof TFile))return;
    if(!meeting.pipelineVersion){const backup=join(meeting.directory,'meeting.pre-quality.json');if(!existsSync(backup))await copyFile(join(meeting.directory,'meeting.json'),backup);}
    if(!await this.editors.ready(meeting.note))return;
    const disk=await this.app.vault.read(file),view=this.editors.find(meeting.note);
    // A just-created editor may still be loading; an unsaved buffer must also win.
    if(view&&view.state.doc.toString()!==disk){this.refresh();return;}
    // Existing meetings are not reprocessed or reformatted by this upgrade.
    if(!meeting.pipelineVersion){if(meeting.noteSnapshot!==undefined)rebaseAnchors(meeting,meeting.noteSnapshot,disk);this.refresh();return;}
    if(view){const before=view.state.doc.toString(),next=migrateMeeting(before,meeting),change=textChange(before,next);if(change)this.editors.apply(view,ChangeSet.of(change,before.length));}
    else await this.app.vault.process(file,text=>migrateMeeting(text,meeting));
    await this.renderSegments(meeting.segments.map(s=>s.id),'time');this.editors.refreshWriting(meeting.note);this.refresh();
  }
  private ledgerFor(directory:string){let instance=this.ledgers.get(directory);if(!instance){instance=new PostprocessLedger(directory,()=>this.postprocessModalRefresh?.());this.ledgers.set(directory,instance);}return instance;}
  private ledger(){if(!this.meeting)throw new Error(i18nT('회의가 없습니다.'));return this.ledgerFor(this.meeting.directory);}
  private setWorkerStage(sessionId:string,stage:string,status:string){
    let set=this.activeWorkerStages.get(sessionId);
    if(status==='running'){if(!set){set=new Set<string>();this.activeWorkerStages.set(sessionId,set);}set.add(stage);}
    else if(set){set.delete(stage);if(!set.size)this.activeWorkerStages.delete(sessionId);}
    this.postprocessModalRefresh?.();
  }
  private clearWorkerStages(sessionId:string){if(this.activeWorkerStages.delete(sessionId))this.postprocessModalRefresh?.();}
  private stageRuntimeContext(meeting:Meeting):StageRuntimeContext{
    const activeStages=new Set<string>(this.ledgerFor(meeting.directory).activeStages());
    const workerStages=this.activeWorkerStages.get(meeting.id);
    if(workerStages){
      const fgActive=Boolean(this.bridge&&this.meeting?.id===meeting.id);
      const bgActive=this.postprocessQueue?.snapshot().active?.job.sessionId===meeting.id;
      if(fgActive||bgActive)for(const stage of workerStages)activeStages.add(stage);
    }
    const queuedStages=new Set<string>();
    const bg=this.postprocessQueue?.snapshot();
    if(bg){
      if(bg.pending.some(j=>j.sessionId===meeting.id)){queuedStages.add('diarization');queuedStages.add('alignment');}
      if(bg.pendingRescans.some(j=>j.sessionId===meeting.id))queuedStages.add('rescan');
    }
    return {activeStages,queuedStages,hasLegacyPass:Boolean(meeting.speakerPassId)};
  }
  async continuePostprocess(stage?:string,targetMeeting?:Meeting){if(this.bridge||this.summaryBusy||this.transitioning)throw new Error(i18nT('진행 중인 처리가 끝난 뒤 실행하세요.'));await this.writes;if(!targetMeeting)await this.syncMeetingToActiveFile().catch(()=>false);const m=targetMeeting??this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));if(this.postprocessQueue.isSessionQueued(m.id))throw new Error(i18nT('이 회의의 백그라운드 후처리가 진행 또는 대기 중입니다.'));if(this.registry)m.directory=await this.registry.directory(m.id);const ledger=await this.ledgerFor(m.directory).read();const diarizationReady=Boolean(m.speakerPassId)||m.diarizationEnabled===false;if(stage==='rescan'){this.meeting=m;this.launch(true,undefined,false,'rescan',m);return;}if(stage==='commit'&&diarizationReady&&m.presentation!=='document'){await this.finishPreview(m);await this.cleanupRecordingAfterProcessing(m).catch(error=>this.logError('recording-auto-delete',error,{sessionId:m.id},'warn'));return;}if(['ai','publish'].includes(stage??'')&&m.presentation==='document'){await this.generateSummaryFor(m,false);await this.cleanupRecordingAfterProcessing(m).catch(error=>this.logError('recording-auto-delete',error,{sessionId:m.id},'warn'));return;}if(diarizationReady&&m.presentation&&m.presentation!=='document'&&!['diarization','alignment','asr'].some(k=>['failed','waiting_input','running'].includes(ledger.stages[k]?.status??''))){await this.finishPreview(m);return;}if(m.presentation==='document'&&diarizationReady&&!['diarization','alignment','asr'].some(k=>['failed','waiting_input','running'].includes(ledger.stages[k]?.status??''))){if(ledger.stages.ai?.status==='succeeded'&&ledger.stages.publish?.status==='succeeded'&&['failed','waiting_input','running'].includes(ledger.stages.rescan?.status??'')){this.meeting=m;this.launch(true,undefined,false,'rescan',m);return;}await this.generateSummaryFor(m,false);await this.cleanupRecordingAfterProcessing(m).catch(error=>this.logError('recording-auto-delete',error,{sessionId:m.id},'warn'));return;}await this.saveMeeting(m);this.meeting=m;this.launch(true,undefined,false,undefined,m);}
  async openPostprocess(){
    await this.syncMeetingToActiveFile().catch(()=>false);
    const meeting=this.meeting;if(!meeting)throw new Error(i18nT('회의가 없습니다.'));
    const ledger=this.ledgerFor(meeting.directory),modal=new Modal(this.app);modal.setTitle(i18nT('회의 처리 단계'));modal.modalEl.addClass('lm-process-modal');
    const labels:Record<string,string>={asr:i18nT('전사 마감'),rescan:i18nT('재전사 후보'),diarization:i18nT('화자 분석'),alignment:i18nT('시간 정렬'),commit:i18nT('회의록 반영'),ai:i18nT('AI 정리'),publish:i18nT('정리 노트 생성')};
    let closed=false,generation=0;
    const render=async()=>{
      const seq=++generation;
      let d:Awaited<ReturnType<PostprocessLedger['read']>>;
      try{d=await ledger.read();}catch(error){if(!closed&&seq===generation){modal.contentEl.empty();modal.contentEl.createEl('p',{text:String(error),cls:'lm-error'});}return;}
      if(closed||seq!==generation)return;
      const ctx=this.stageRuntimeContext(meeting);
      const rows=Object.entries(labels).map(([id,label])=>({id,label,state:d.stages[id],display:resolveStageDisplay(id,d.stages[id],ctx)}));
      const summary=summarizeStageDisplays(rows);
      const isRunning=summary.tone==='running'||this.summaryBusy;
      const sessionBusy=isRunning||summary.tone==='queued'||Boolean(this.bridge&&this.meeting?.id===meeting.id)||this.transitioning||Boolean(this.postprocessQueue?.isSessionQueued(meeting.id));
      const root=modal.contentEl;root.empty();
      const targetExists=this.app.vault.getAbstractFileByPath(meeting.note) instanceof TFile;
      const targetCard=root.createDiv({cls:`lm-target-card${targetExists?'':' is-missing'}`});
      targetCard.createDiv({text:i18nT('대상 회의록'),cls:'lm-target-badge'});
      targetCard.createEl('strong',{text:basename(meeting.note,'.md'),cls:'lm-target-title'});
      targetCard.createEl('p',{text:i18nTf`경로: ${meeting.note}`,cls:`lm-target-path${targetExists?'':' is-missing'}`});
      if(!targetExists){
        targetCard.createEl('p',{text:i18nT('원본 회의록 파일이 삭제되었거나 이동되었습니다. 아래 버튼으로 로컬 전사 기록에서 복원할 수 있습니다.'),cls:'lm-error'});
        const restoreBtn=targetCard.createEl('button',{text:i18nT('삭제된 회의록 복원')});
        restoreBtn.disabled=sessionBusy;
        restoreBtn.addEventListener('click',()=>{void this.guard(()=>this.restoreDeletedMeetingNote(meeting),'restore-note').then(()=>render());});
      }
      if(isRunning){
        const progressBox=root.createDiv({cls:'lm-ai-progress',attr:{role:'status','aria-live':'polite'}});
        const head=progressBox.createDiv({cls:'lm-ai-progress-head'});
        const icon=head.createSpan({cls:'lm-spinner'});setIcon(icon,'loader-2');
        head.createSpan({text:this.summaryBusy?this.aiProgressText:summary.text});
        progressBox.createDiv({cls:'lm-progress-bar'}).createDiv({cls:'lm-progress-bar-fill'});
      }else{
        const summaryCls=summary.tone==='interrupted'?'lm-stage-summary is-interrupted':summary.tone==='waiting_input'?'lm-stage-summary is-waiting_input':'lm-hint';
        root.createEl('p',{text:summary.text,cls:summaryCls});
      }
      if(!Object.keys(d.stages).length&&meeting.speakerPassId)root.createEl('p',{text:i18nT('이전 버전에서 완료한 회의입니다. 단계별 기록은 다음 처리부터 남습니다.'),cls:'lm-hint'});
      for(const {id,label,state,display} of rows){
        const row=root.createDiv({cls:'lm-stage-row'});row.createEl('strong',{text:label});row.createSpan({text:display.label,cls:`lm-hint lm-stage-status is-${display.kind}`});
        if(state?.message)row.createEl('p',{text:state.message,cls:'lm-stage-message'});
        if(display.canContinue){const btn=row.createEl('button',{text:i18nT('이 단계부터 계속')});btn.disabled=sessionBusy;btn.addEventListener('click',()=>{void this.guard(()=>this.continuePostprocess(id,meeting));modal.close();});}
      }
      const actions=root.createDiv({cls:'lm-form-actions'});
      const resumeBtn=actions.createEl('button',{text:i18nT('이어서 처리'),cls:'mod-cta'});resumeBtn.disabled=sessionBusy;resumeBtn.addEventListener('click',()=>{void this.guard(()=>this.continuePostprocess(undefined,meeting));modal.close();});
      root.createEl('p',{text:i18nT('기존 필기와 화자 수정은 유지합니다. 이미 반영한 일정·할 일·사전은 다시 등록하지 않습니다. 상태는 실시간으로 반영됩니다.'),cls:'lm-hint'});
    };
    const trigger=()=>{if(!closed)void render();};
    this.postprocessModalRefresh=trigger;
    modal.onClose=()=>{closed=true;if(this.postprocessModalRefresh===trigger)this.postprocessModalRefresh=undefined;};
    await render();
    modal.open();
  }

  private qualityRoot(){return this.settings.qualityStorage||this.root();}
  async recordingFile(id=this.meeting?.id){if(!id)throw new Error(i18nT('회의가 없습니다.'));if(this.meeting?.id===id&&this.bridge)return join(this.meeting.directory,'recording.wav');return this.registry?this.registry.recording(id):join(this.meeting!.directory,'recording.wav');}
  async openPendingStart(){const directory=this.settings.pendingStartDirectory;if(!directory){new Notice(i18nT('미완료 준비 기록이 없습니다.'));return;}const modal=new Modal(this.app);modal.setTitle(i18nT('미완료 회의록 준비'));let intent:NotePreparation|undefined;try{intent=JSON.parse(await readFile(join(directory,'note-preparation.json'),'utf8')) as NotePreparation;}catch{/* Missing optional metadata is handled by the caller. */}modal.contentEl.createEl('p',{text:intent?.path??directory});modal.contentEl.createEl('p',{text:i18nT('기존 문서와 일부 녹음은 삭제하지 않습니다. 준비한 문서를 확인한 뒤 새 회의를 시작할 수 있습니다.')});if(intent?.path)modal.contentEl.createEl('button',{text:i18nT('준비 문서 열기')}).addEventListener('click',()=>{const f=this.app.vault.getAbstractFileByPath(intent.path!);if(f instanceof TFile)void this.app.workspace.getLeaf(false).openFile(f);});modal.contentEl.createEl('button',{text:i18nT('준비 기록 보관하고 새 회의 허용')}).addEventListener('click',()=>{this.settings.pendingStartDirectory='';void this.saveData(this.settings).then(()=>modal.close());});modal.open();}
  async openSessionLocations(){const modal=new Modal(this.app);modal.setTitle(i18nT('회의 저장 위치 연결'));modal.contentEl.createEl('p',{text:i18nT('새 기본 폴더를 바꿔도 과거 회의는 원래 위치를 사용합니다. 이동한 회의 폴더는 기존 교정 정보와 녹음이 같은지 확인합니다.')});const scan=modal.contentEl.createEl('input',{type:'text',attr:{placeholder:i18nT('이전 오디오 저장 폴더의 절대 경로'),'aria-label':i18nT('이전 오디오 저장 폴더')}}),report=modal.contentEl.createEl('p');modal.contentEl.createEl('button',{text:i18nT('이전 저장 폴더 찾기')}).addEventListener('click',()=>{void this.registry!.importRoots([scan.value.trim()]).then(errors=>{report.setText(errors.length?errors.map(x=>x.path+': '+x.error).join('\n'):i18nT('가져오기를 마쳤습니다. 이 창을 다시 열면 확인할 수 있습니다. 원본 파일은 변경하지 않았습니다.'));}).catch(e=>report.setText(String(e)));});for(const [id,e] of Object.entries(this.registry?.entries()??{})){const row=modal.contentEl.createEl('details');row.createEl('summary',{text:e.notes.find(n=>n.role==='source')?.path??id});row.createEl('p',{text:e.directory});if(e.conflicts.length)row.createEl('p',{text:i18nT('같은 회의 ID의 다른 복사본: ')+e.conflicts.join(' · ')});const input=row.createEl('input',{type:'text',attr:{placeholder:i18nT('이동한 세션 폴더의 절대 경로'),'aria-label':i18nT('회의 폴더')}});const status=row.createEl('p');row.createEl('button',{text:i18nT('확인하고 연결')}).addEventListener('click',()=>{void Promise.resolve().then(()=>{if(this.bridge&&this.meeting?.id===id)throw new Error(i18nT('회의 종료 후 저장 위치를 연결하세요.'));return this.registry!.link(id,input.value.trim());}).then(async()=>{if(this.meeting?.id===id){this.meeting.directory=await this.registry!.directory(id);this.settings.lastSession=this.meeting.directory;await this.saveData(this.settings);}status.setText(i18nT('기존 녹음과 교정 정보를 확인해 연결했습니다.'));}).catch(e=>status.setText(String(e)));});}modal.open();}
  private localeDirectories(){
    const dirs:string[]=[];
    try{const adapter=this.app.vault.adapter as FileSystemAdapter;const plugin=join(adapter.getBasePath(),this.manifest.dir!);dirs.push(join(plugin,'locales'),join(plugin,'worker','locales'));}catch{/* Desktop adapter required for plugin-local locales. */}
    try{const worker=this.supportFile('worker/main.py');dirs.push(join(dirname(worker),'..','locales'),join(dirname(worker),'locales'));}catch{/* Support package may be absent; built-ins still work. */}
    return [...new Set(dirs)];
  }
  private localeDirectory(){const dirs=this.localeDirectories();return dirs.find(dir=>existsSync(join(dir,`${this.settings.locale}.json`)))??dirs[0];}
  private localeHelperArgs(){const dir=this.localeDirectory();return dir?['--locale-dir',dir]:[];}
  private async requestAudioPermissions(helper:string,mode:'microphone'|'system'|'app'):Promise<AudioPermissions|null>{
    try{
      const args=['--permissions','--language',this.settings.locale];
      if(mode==='microphone')args.push('--request-mic');
      else args.push('--request-audio','--request-mic');
      args.push(...this.localeHelperArgs());
      const {code,stdout}=await processSupervisor.run({command:helper,args,timeoutMs:120000,maxStdoutBytes:65536});
      if(code!==0)return null;
      return normalizeAudioPermissions(JSON.parse(stdout));
    }catch{return null;}
  }
  private async listAudioOptions(helper:string,requestScreen:boolean):Promise<AudioList>{
    try{
      const args=['--list','--structured','--language',this.settings.locale];
      if(requestScreen)args.push('--request-screen');
      args.push(...this.localeHelperArgs());
      const {code,stdout}=await processSupervisor.run({command:helper,args,timeoutMs:120000,maxStdoutBytes:4*1024*1024});
      if(code===0)return normalizeAudioList(JSON.parse(stdout));
    }catch{/* Missing optional metadata is handled by the caller. */}
    return {apps:[],permissions:null};
  }
  private supportFile(relative:string){const adapter=this.app.vault.adapter as FileSystemAdapter;return supportFile(join(adapter.getBasePath(),this.manifest.dir!),homedir(),this.manifest.version,relative,true);}
  get localSupportStatus(){const adapter=this.app.vault.adapter as FileSystemAdapter;return supportStatus(join(adapter.getBasePath(),this.manifest.dir!),homedir(),this.manifest.version,SUPPORT_REQUIRED);}
  get localSupportMissing(){return this.localSupportStatus.state!=='ok';}
  get localSupportMessage(){const status=this.localSupportStatus;if(status.state==='ok')return '';if(status.state==='outdated')return i18nT('로컬 지원 패키지 업데이트가 필요합니다 (현재 {installed}). 플러그인 {required}에 맞는 지원 패키지를 GitHub 릴리즈의 별도 설치 도구로 설치한 뒤 다시 연결하세요. 플러그인이 자동으로 설치하지는 않습니다.',{required:status.required,installed:status.installed??''});if(status.state==='incompatible')return i18nT('설치된 로컬 지원 패키지({installed})가 현재 플러그인({required})과 호환되지 않습니다. GitHub 릴리즈의 별도 설치 도구로 지원 패키지를 다시 설치한 뒤 시도하세요.',{required:status.required,installed:status.installed??''});return i18nT('로컬 지원 패키지가 없습니다. GitHub 설치 안내에 따라 별도 지원 패키지를 설치한 뒤 다시 시도하세요. 플러그인이 자동으로 설치하지는 않습니다.');}
  openSupportInstall(){void desktopShell().openExternal(BUNDLE_RELEASES_URL);}
  get localBundleStatus():BundleStatus{return resolveBundleStatus({pluginVersion:this.manifest.version,support:this.localSupportStatus,runtimeMissing:this.localRuntimeMissing,installed:readInstalledBundle(homedir()),latest:this.bundleManifest});}
  get localBundleNeedsInstall(){const state=this.localBundleStatus.state;return state==='missing'||state==='outdated'||state==='incompatible';}
  get localBundleMessage(){const support=this.localSupportStatus;if(support.state==='missing')return bundleMessage({state:'missing',required:support.required});if(this.localSupportMissing)return this.localSupportMessage;const missing=this.localRuntimeMissing;if(missing.length)return i18nT('ASR·화자 분석 실행 환경이 완료되지 않았습니다. 필요한 항목: {items}. 번들 설치 도구를 실행한 뒤 다시 연결하세요.',{items:missing.map(key=>runtimeLabels(this.settings.locale)[key]).join(' · ')});return bundleMessage(this.localBundleStatus);}
  get installActionVisible(){return showInstall(this.setupMissing?'missing':'installed',!!this.bridge||this.summaryBusy||this.transitioning);}
  openBundleInstall(){void this.checkBundleNotice(true);}
  async checkBundleNotice(force=false){
    if(this.checkingSetup)return;
    this.checkingSetup=true;
    try{
      let status=this.localBundleStatus;
      if(!this.bundleManifest||status.state==='installed'||status.state==='unknown'||status.state==='outdated'||status.state==='missing'){
        const fetched=await fetchBundleManifest(async url=>{const response=await requestUrl({url,method:'GET',throw:false});return {status:response.status,text:response.text};});
        if(fetched?.pluginVersion===this.manifest.version)this.bundleManifest=fetched;
        status=this.localBundleStatus;
      }
      if(!force&&(status.state==='installed'||status.state==='unknown'))return;
      const key=`${status.state}:${status.required}`;
      const storageKey='local-meeting.bundleNoticeDismissed';
      if(!force&&this.app.loadLocalStorage(storageKey)===key)return;
      const initialMode=this.settings.diarizationEnabled?'with-speakers':'transcription-only';
      openInstallWizard(this.app,{
        getStatus:()=>this.localBundleStatus,
        getInstalled:()=>readInstalledBundle(homedir()),
        getMessage:()=>this.localBundleMessage,
        openExternal:(url)=>{void desktopShell().openExternal(url).catch(()=>new Notice(i18nT('브라우저에서 GitHub 릴리스를 확인하세요.')));},
        openDownloads:async()=>{const error=await desktopShell().openPath(join(homedir(),'Downloads'));if(error)throw new Error(error);},
        openPrivacy:()=>desktopShell().openExternal(PRIVACY_SETTINGS),
        openMeeting:()=>{void this.openControls();},
        checkAndConnect:async()=>{
          const wasDiarization=this.settings.diarizationEnabled;
          await this.connectLocalRuntime();
          this.refresh(true);
          return {
            connected:!this.localBundleNeedsInstall,
            autoDisabledDiarization:wasDiarization&&!this.settings.diarizationEnabled,
            message:this.localBundleMessage,
          };
        },
        onDismiss:()=>{this.app.saveLocalStorage(storageKey,key);},
      },initialMode);
    }catch{if(force)new Notice(i18nT('설치 안내를 열지 못했습니다. 다시 시도해 주세요.'));}
    finally{this.checkingSetup=false;}
  }
  get localRuntimeMissing(){return missingRuntime(this.settings,{diarizationEnabled:this.settings.diarizationEnabled});}
  async connectLocalRuntime(){
    if(this.bridge||this.summaryBusy||this.transitioning)throw new Error(i18nT('진행 중인 회의 처리가 끝난 뒤 다시 연결하세요.'));
    const receipt=readInstalledBundle(homedir());
    if(receipt?.mode==='asr-only'&&this.settings.diarizationEnabled&&!this.settings.communityPython){
      this.settings.diarizationEnabled=false;
    }
    const adapter=this.app.vault.adapter as FileSystemAdapter;
    const opts={diarizationEnabled:this.settings.diarizationEnabled};
    const found=await discoverRuntime(this.settings,join(adapter.getBasePath(),this.manifest.dir! ),homedir(),opts);
    Object.assign(this.settings,found.runtime);
    if(!this.settings.storage)this.settings.storage=join(homedir(),'Library','Application Support','obsidian-local-meeting','recordings');
    if(!this.settings.qualityStorage)this.settings.qualityStorage=this.settings.storage;
    await this.saveData(this.settings);
    if(!found.missing.length)await rememberRuntime(found.sharedFile,this.settings,opts).catch(()=>new Notice(i18nT('실행환경은 연결됐지만 공용 연결 정보를 저장하지 못했습니다. 현재 Vault에서는 사용할 수 있습니다.')));
    this.setupMissing=this.localBundleStatus.state==='missing';
    if(this.overlay)this.refresh(true);
    this.settingsTab?.refreshSetup();
    return found.missing;
  }
  openRuntimeDiagnostics(){
    const modal=new Modal(this.app);modal.setTitle(i18nT('고급 문제 해결'));
    modal.contentEl.createEl('p',{text:i18nT('설치된 로컬 엔진은 자동 연결합니다. 아래 값은 별도 환경을 사용하거나 연결 문제를 해결할 때만 변경하세요. 기존 회의와 녹음은 이동하지 않습니다.'),cls:'lm-hint'});
    const fields:([keyof LocalRuntime|'testAudio'|'device'|'voiceAutoThreshold'|'voiceAutoMargin',string,string])[]=[['python',i18nT('음성 인식 Python'),i18nT('로컬 실행 파일의 절대 경로')],['model',i18nT('음성 인식 모델'),i18nT('Cohere Transcribe 2 MLX 모델 폴더')],['communityPython',i18nT('화자 분석 Python'),i18nT('pyannote.audio 전용 로컬 실행 파일')],['communityModel',i18nT('화자 분석 모델'),i18nT('내려받은 Community-1 모델 폴더')],['testAudio',i18nT('테스트 WAV 파일'),i18nT('16kHz mono PCM16 WAV 절대 경로')],['device',i18nT('입력 장치 번호'),i18nT('비우면 기본 마이크. 시스템 오디오 사용 시 비워 두세요.')],['voiceAutoThreshold',i18nT('자동 배정 최소 유사도'),i18nT('검증한 -1~1 값. 비우면 자동 배정 안 함')],['voiceAutoMargin',i18nT('자동 배정 후보 간 최소 차이'),i18nT('검증한 0~2 값. 비우면 자동 배정 안 함')]];
    for(const [key,name,desc] of fields)new Setting(modal.contentEl).setName(name).setDesc(desc).addText(t=>t.setValue(this.settings[key]).setDisabled(!!this.bridge||this.summaryBusy||this.transitioning).onChange(async value=>{this.settings[key]=value.trim();await this.saveData(this.settings);}));
    modal.open();
  }
  private root():string {
    if(!this.settings.storage || !isAbsolute(this.settings.storage)) throw new Error(i18nT('설정에서 Vault 외부의 절대 저장 경로를 지정하세요.'));
    const adapter=this.app.vault.adapter;
    if(!(adapter instanceof FileSystemAdapter)) throw new Error(i18nT('데스크톱 파일 시스템이 필요합니다.'));
    const vault=adapter.getBasePath();
    const storage=this.settings.storage.replace(/\/+$/,'');
    if(storage===vault||storage.startsWith(vault+'/')) throw new Error(i18nT('오디오와 모델은 Vault 외부에 보관하세요.'));
    return storage;
  }
  private validate(){
    if(this.bridge) throw new Error(i18nT('진행 중인 녹음이 끝날 때까지 기다리세요.'));
    if(this.localSupportMissing)throw new Error(this.localSupportMessage);
    const missing=this.localRuntimeMissing;if(missing.length)throw new Error(i18nT('음성 처리 엔진을 준비해 주세요. 설정의 자동 연결에서 다시 찾을 수 있습니다. 필요한 항목: ')+missing.map(key=>runtimeLabels(this.settings.locale)[key]).join(' · '));
    this.root();

  }
  async start(inputWav?:string){
    if(this.transitioning)return;
    this.validate();this.transitioning=true;
    try {
    await this.writes;
    if(inputWav!==undefined && !isAbsolute(inputWav))throw new Error(i18nT('설정에서 테스트 WAV 절대 경로를 지정하세요.'));
    let note=inputWav?this.app.workspace.getActiveFile():null;
    if(inputWav&&(!(note instanceof TFile)||note.extension!=='md')) throw new Error(i18nT('회의를 기록할 Markdown 노트를 먼저 여세요.'));
    const audioHelper=this.supportFile('native/Local Meeting Audio.app/Contents/MacOS/LocalMeetingAudio');
    const [darwinMajor=0,darwinMinor=0]=osRelease().split('.').map(Number);const audioAvailable=process.platform==='darwin'&&(darwinMajor>23||darwinMajor===23&&darwinMinor>=2)&&existsSync(audioHelper);
    if(!inputWav&&this.settings.pendingStartDirectory){await this.openPendingStart();return;}
    const audioHost=audioAvailable?{
      loadAudioList:(requestPermission:boolean)=>this.listAudioOptions(audioHelper,requestPermission),
      requestPermissions:(mode:'microphone'|'system'|'app')=>this.requestAudioPermissions(audioHelper,mode),
      openPermissionSettings:(key:Parameters<typeof permissionSettingsURL>[0])=>{void desktopShell().openExternal(permissionSettingsURL(key)).catch(()=>new Notice(i18nT('시스템 설정에서 개인정보 보호 및 보안을 여세요.')));},
    }:null;
    let audioOptions:AudioOption[]=[];
    if(!inputWav&&audioAvailable)audioOptions=(await this.listAudioOptions(audioHelper,false)).apps;
    const participantLimit=inputWav?{diarizationEnabled:this.settings.diarizationEnabled,count:this.settings.expectedSpeakers,mode:this.settings.speakerCountMode,audio:'microphone' as const,remoteCount:0,remoteMode:'maximum' as const,voiceProfiles:false,liveSpeakers:false,folder:''}:await MeetingSetupModal.ask(this.app,{diarizationEnabled:this.settings.diarizationEnabled,count:this.settings.expectedSpeakers,mode:this.settings.speakerCountMode,voiceProfiles:this.settings.voiceProfilesEnabled,folder:this.settings.meetingFolder},audioOptions,audioAvailable,audioHost);
    if(!participantLimit)return;
    const diarizationEnabled=participantLimit.diarizationEnabled!==false;
    if(diarizationEnabled&&!this.settings.diarizationEnabled){
      const diarizationMissing=missingRuntime(this.settings,{diarizationEnabled:true});
      if(diarizationMissing.length)throw new Error(i18nT('화자 구분을 켜려면 화자 분석 엔진이 필요합니다. 화자 구분을 끄고 시작하거나 설정에서 엔진을 연결해 주세요. 필요한 항목: ')+diarizationMissing.map(key=>runtimeLabels(this.settings.locale)[key]).join(' · '));
    }
    if(participantLimit.audio!=='microphone'&&this.settings.device.trim())throw new Error(i18nT('시스템 오디오는 현재 기본 마이크에서만 지원합니다. 설정의 입력 장치 번호를 비워 주세요.'));
    if(!inputWav&&audioAvailable&&participantLimit.audio!=='microphone'){
      const permissions=await this.requestAudioPermissions(audioHelper,participantLimit.audio);
      const blocking=blockingPermissions(participantLimit.audio,permissions);
      if(blocking.length)throw new Error(permissionWarningText(blocking));
    }
    if(participantLimit.audio==='app'){
      const pids=participantLimit.audioPids;
      if(!participantLimit.audioApp||!pids?.length||pids.some(pid=>!Number.isSafeInteger(pid)||pid<=0))throw new Error(i18nT('녹음할 앱을 다시 선택하세요.'));
      const fresh=await this.listAudioOptions(audioHelper,false);
      const selected=participantLimit.audioApp;
      const match=fresh.apps.find(option=>
        (selected.bundleId&&option.bundleId===selected.bundleId)||
        (selected.appPid&&option.appPid===selected.appPid)||
        selected.pids.some(pid=>option.pids.includes(pid)));
      if(match){
        participantLimit.audioPids=[...match.pids];
        participantLimit.audioPid=match.pids[0];
        participantLimit.audioApp=match;
      }
    }
    this.sessionAudio=participantLimit.audio==='microphone'?undefined:{helper:audioHelper,...(participantLimit.audio==='app'?{pids:[...(participantLimit.audioPids??[])],...(participantLimit.audioApp?.appPid?{watchAppPid:participantLimit.audioApp.appPid}:{})}:{})};
    const sourceSeparated=participantLimit.audio!=='microphone';
    const id=randomUUID(),started=new Date().toISOString(),directory=join(this.root(),id);
    await mkdir(directory,{recursive:true});
    const dictionary=await this.dictionary().request({type:'snapshot',project:this.settings.dictionaryProject,meeting:id,enabled:this.settings.dictionaryEnabled});
    const modelConfig=await readFile(join(this.settings.model,'config.json'),'utf8');
    await writeFile(join(directory,'pipeline.json'),JSON.stringify({schemaVersion:3,workflow:'text-then-community',diarizationEnabled,streamingSTT:true,retranscribeAfterStop:true,transcriptMode:this.settings.transcriptStyle,audioMode:participantLimit.audio,sourceSeparated,voiceProfiles:diarizationEnabled&&participantLimit.voiceProfiles,liveSpeakers:diarizationEnabled&&participantLimit.liveSpeakers,dictionary:dictionary.snapshot,speakerCount:participantLimit.count,speakerCountMode:participantLimit.mode,remoteSpeakerCount:participantLimit.remoteCount,remoteSpeakerCountMode:participantLimit.remoteMode,asrConfigHash:createHash('sha256').update(modelConfig).digest('hex'),pluginVersion:this.manifest.version,language:this.settings.locale},null,2));
    if(!inputWav){this.settings.meetingFolder=meetingFolder(participantLimit.folder);this.settings.pendingStartDirectory=directory;await this.saveData(this.settings);const intent:NotePreparation={folder:this.settings.meetingFolder,started,metadata:{speakerCount:participantLimit.count,speakerCountMode:participantLimit.mode,audio:participantLimit.audio,remoteSpeakerCount:participantLimit.remoteCount,remoteSpeakerCountMode:participantLimit.remoteMode,sourceSeparated}};const path=await createMeetingNote({kind:p=>{const f=this.app.vault.getAbstractFileByPath(p);return f instanceof TFolder?'folder':f instanceof TFile?'file':undefined;},mkdir:p=>this.app.vault.createFolder(p),create:(p,t)=>this.app.vault.create(p,t)},intent,()=>writeFile(join(directory,'note-preparation.json'),JSON.stringify(intent,null,2)),this.settings.locale);const created=this.app.vault.getAbstractFileByPath(path);note=created instanceof TFile?created:null;}
    if(!(note instanceof TFile))throw new Error(i18nT('새 회의록 문서를 확인하지 못했습니다. 준비 기록을 확인하세요.'));
    if(!inputWav&&diarizationEnabled)this.settings.voiceProfilesEnabled=participantLimit.voiceProfiles;
    this.meeting={id,note:note.path,directory,started,...(!inputWav?{filesInMeetingFolder:true}:{}),diarizationEnabled,speakers:{},segments:[],rendered:{},paragraphPauseMs:this.settings.paragraphPauseSeconds*1000,pipelineVersion:3,transcriptMode:'text-only',presentation:'ghost',speakerCount:participantLimit.count,speakerCountMode:participantLimit.mode,remoteSpeakerCount:participantLimit.remoteCount,remoteSpeakerCountMode:participantLimit.remoteMode,sourceSeparated,dictionaryRevision:dictionary.snapshot.revision};
    await this.saveMeeting();
    this.settings.lastSession=directory;this.settings.pendingStartDirectory='';await this.saveData(this.settings);if(!inputWav)await this.app.workspace.getLeaf(false).openFile(note);
    this.meeting.noteSnapshot=await this.app.vault.read(note);
    this.summaryAudio?.stop();this.silenceWarning='';this.silenceMonitor=inputWav?undefined:new SilenceMonitor(participantLimit.audio);this.showPreview();this.launch(false,inputWav);
    } finally {this.transitioning=false;}
  }
  async recover(){
    if(this.transitioning)return;
    this.validate();this.transitioning=true;
    try {
    await this.writes;
    if(!this.settings.lastSession) throw new Error(i18nT('복구할 세션이 없습니다.'));
    const directory=this.settings.lastSession,id=basename(directory);const resolved=this.registry&&validSession(id)?await this.registry.directory(id):directory;
    const data=JSON.parse(await readFile(join(resolved,'meeting.json'),'utf8')) as Meeting;data.directory=resolved;data.note=this.registry?.resolveNote(data.id,data.note)??data.note;
    if(!data.id||!data.note||!Array.isArray(data.segments)||data.directory!==resolved) throw new Error(i18nT('잘못된 세션 파일'));
    if(this.postprocessQueue.isSessionQueued(data.id))throw new Error(i18nT('이 회의의 백그라운드 후처리가 진행 또는 대기 중입니다.'));
    if(!(this.app.vault.getAbstractFileByPath(data.note) instanceof TFile)) throw new Error(i18nT('원래 회의 노트를 찾을 수 없습니다.'));
    this.meeting=data;await this.migrateCurrentNote();this.launch(true);
    } finally {this.transitioning=false;}
  }
  async numberUnknownSpeakers(){await this.reviewWrite(async()=>{const m=this.meeting;if(!m||this.bridge)throw new Error(i18nT('회의 종료 후 실행하세요.'));if(!await this.editors.ready(m.note))throw new Error(i18nT('편집기가 사용 중입니다. 입력을 마친 뒤 다시 시도하세요.'));const file=this.app.vault.getAbstractFileByPath(m.note);if(!(file instanceof TFile))throw new Error(i18nT('회의 노트를 찾을 수 없습니다.'));const doc=this.editors.find(m.note)?.state.doc.toString()??await this.app.vault.read(file);if(m.noteSnapshot!==undefined)rebaseAnchors(m,m.noteSnapshot,doc);const backup=structuredClone(m),ids=numberCandidateGroups(m);try{if(ids.length)await this.renderSegments(ids,'speaker');else await this.saveMeeting();}catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted)this.meeting=backup;throw e;}this.refresh(true);new Notice(ids.length?i18nTf`${ids.length}개 발언에 음성 그룹별 화자 번호를 표시했습니다.`:i18nT('번호를 표시할 미확정 음성 그룹이 없습니다.'));});}
  async reanalyseSpeakers(){
    if(this.bridge||this.transitioning||this.summaryBusy)throw new Error(i18nT('진행 중인 녹음과 처리가 끝난 뒤 실행하세요.'));
    if(!this.meeting)throw new Error(i18nT('불러온 회의가 없습니다.'));
    const diarizationMissing=missingRuntime(this.settings,{diarizationEnabled:true});
    if(diarizationMissing.length)throw new Error(i18nT('화자 재분석을 실행하려면 화자 분석 엔진이 필요합니다: ')+diarizationMissing.map(key=>runtimeLabels(this.settings.locale)[key]).join(' · '));
    if(this.postprocessQueue.isSessionQueued(this.meeting.id))throw new Error(i18nT('이 회의의 백그라운드 후처리가 진행 또는 대기 중입니다.'));
    if(this.registry)this.meeting.directory=await this.registry.directory(this.meeting.id);
    if(!existsSync(join(this.meeting.directory,'recording.wav')))throw new Error(i18nT('회의 전체 WAV가 없습니다.'));
    this.transitioning=true;
    try{await this.writes;await this.saveMeeting();this.launch(true,undefined,true);}finally{this.transitioning=false;}
  }
  private sessionLanguage(meeting:{directory:string}):Locale{try{const config=jsonObject(readFileSync(join(meeting.directory,'pipeline.json'),'utf8'));return isLocale(config.language)?config.language:DEFAULT_LOCALE;}catch{return this.settings.locale;}}
  private launch(resume:boolean,inputWav?:string,refineOnly=false,retryStage?:string,targetMeeting?:Meeting){
    const meeting=targetMeeting??this.meeting!;
    const script=this.supportFile('worker/main.py');
    const captureOnly=!resume&&!refineOnly&&!retryStage&&meeting.pipelineVersion===3;
    this.error='';this.state=resume?i18nT('복구 중'):i18nT('녹음 시작 중');this.closing=refineOnly;
    this.recordingMeetingId=!resume&&!inputWav&&!refineOnly&&!retryStage?meeting.id:undefined;
    this.protocol=0;this.diagnostics={};this.inputErrorNoticeShown=false;this.captureAsrSucceeded=false;this.captureWorkerFailed=false;
    if(captureOnly)this.postprocessQueue.setCaptureActive(true);
    const bridge=new WorkerBridge(event=>{if(this.bridge===bridge)this.receive(event,meeting.id);},code=>{
      if(this.meeting?.id!==meeting.id||this.bridge!==bridge)return;
      if(code&&code!==0)this.captureWorkerFailed=true;
      const noteExists=this.app.vault.getAbstractFileByPath(meeting.note) instanceof TFile;
      const shouldEnqueue=captureOnly&&this.captureAsrSucceeded&&!this.captureWorkerFailed&&noteExists&&meeting.diarizationEnabled!==false;
      const shouldCommitDirectly=captureOnly&&this.captureAsrSucceeded&&!this.captureWorkerFailed&&noteExists&&meeting.diarizationEnabled===false;
      this.bridge=undefined;this.closing=false;this.silenceMonitor=undefined;this.silenceWarning='';this.clearWorkerStages(meeting.id);this.displayTrace.end(meeting.id);
      if(captureOnly)this.postprocessQueue.setCaptureActive(false);
      this.state=!noteExists?i18nT('원본 노트 삭제됨 · 복원 가능'):shouldEnqueue?i18nT('녹음 종료 · 백그라운드 화자 분석 대기'):shouldCommitDirectly?i18nT('전사 확정 중'):i18nT('종료');
      this.refresh(true);
      this.writes=this.writes.then(async()=>{await this.markInputWarnings(meeting).catch(error=>this.logError('input-warning',error,{sessionId:meeting.id},'warn'));await this.saveMeeting(meeting);}).catch(error=>this.showError(error,'save-after-stop'));
      if(!noteExists)return;
      if(shouldEnqueue){
        const snapshot:PostprocessJob={sessionId:meeting.id,directory:meeting.directory,notePath:meeting.note,speakerCount:meeting.speakerCount??this.settings.expectedSpeakers,speakerCountMode:meeting.speakerCountMode??this.settings.speakerCountMode,runRescan:true,runSummary:this.settings.aiAutoSummary};
        void this.writes.then(()=>{this.postprocessQueue.enqueue(snapshot);}).catch(error=>this.showError(error,'postprocess-enqueue'));
        return;
      }
      if(shouldCommitDirectly){
        void this.writes.then(async()=>{
          await this.finishPreview(meeting);
          if((meeting.presentation as string)==='document'&&this.settings.aiAutoSummary&&!this.captureWorkerFailed)await this.generateSummaryFor(meeting,true);
          await this.cleanupRecordingAfterProcessing(meeting).catch(error=>this.logError('recording-auto-delete',error,{sessionId:meeting.id},'warn'));
        }).catch(error=>this.showError(error,'direct-commit'));
        return;
      }
      void this.writes.then(async()=>{
        if(this.meeting?.id===meeting.id&&!retryStage&&meeting.pipelineVersion===3&&!this.captureWorkerFailed){
          if(meeting.diarizationEnabled===false&&meeting.presentation&&meeting.presentation!=='document')await this.finishPreview(meeting);
          if((meeting.speakerPassId||meeting.diarizationEnabled===false)&&(meeting.presentation==='document'||!meeting.presentation)&&this.settings.aiAutoSummary)await this.generateSummaryFor(meeting,true);
          await this.cleanupRecordingAfterProcessing(meeting).catch(error=>this.logError('recording-auto-delete',error,{sessionId:meeting.id},'warn'));
        }
      }).catch(error=>this.showError(error,'post-worker'));
    });
    this.bridge=bridge;
    this.clearWorkerStages(meeting.id);
    if(retryStage==='rescan')this.setWorkerStage(meeting.id,'rescan','running');
    else if(refineOnly)this.setWorkerStage(meeting.id,'diarization','running');
    else if(!resume&&!retryStage)this.setWorkerStage(meeting.id,'asr','running');
    const communityConfig=refineOnly||(meeting.diarizationEnabled!==false&&this.settings.communityPython&&this.settings.communityModel)?{python:this.settings.communityPython,model:this.settings.communityModel,...(refineOnly?{count:meeting.speakerCount??this.settings.expectedSpeakers,mode:meeting.speakerCountMode??this.settings.speakerCountMode}:{})}:undefined;
    try {bridge.start(this.settings.python,script,this.settings.model,meeting.directory,resume,this.settings.device,inputWav,resume&&!refineOnly&&(meeting.pipelineVersion??0)<3,refineOnly,communityConfig,resume||inputWav?undefined:this.sessionAudio,retryStage,captureOnly,this.sessionLanguage(meeting),this.localeDirectories());}
    catch(error){this.bridge=undefined;this.clearWorkerStages(meeting.id);if(captureOnly)this.postprocessQueue.setCaptureActive(false);this.state=i18nT('오류');throw error;}
    this.refresh();
  }
  private async loadQueuedMeeting(job:PostprocessJob):Promise<Meeting>{
    if(this.meeting?.id===job.sessionId)return this.meeting;
    const directory=this.registry?await this.registry.directory(job.sessionId):job.directory;
    const loaded=JSON.parse(await readFile(join(directory,'meeting.json'),'utf8')) as Meeting;
    loaded.directory=directory;
    loaded.note=this.registry?.resolveNote(loaded.id,job.notePath)??job.notePath;
    return loaded;
  }
  private async runBackgroundRefine(job:PostprocessJob,signal:AbortSignal){
    if(signal.aborted)return;
    const script=this.supportFile('worker/main.py');
    let refinement:SpeakerRefinement|undefined;
    let workerError='';
    await new Promise<void>((resolve,reject)=>{
      const bg=new WorkerBridge(event=>{
        if(event.type==='postprocess_stage'){
          this.setWorkerStage(job.sessionId,event.stage,event.status);
          this.writes=this.writes.then(()=>this.ledgerFor(job.directory).mark(event.stage,{inputKey:event.inputKey,status:event.status,artifact:event.artifact,message:event.message,cached:event.cached})).catch(e=>this.showError(String(e)));
        }else if(event.type==='speaker_refinement'){
          refinement=event;
        }else if(event.type==='error'){
          workerError=event.message;
        }
      },code=>{
        signal.removeEventListener('abort',onAbort);
        this.clearWorkerStages(job.sessionId);
        if(signal.aborted){resolve();return;}
        if(code!==0||workerError){reject(new Error(workerError||i18nTf`화자 분석 워커 종료(${String(code)})`));return;}
        resolve();
      });
      const onAbort=()=>{bg.abort();};
      signal.addEventListener('abort',onAbort,{once:true});
      try{
        this.clearWorkerStages(job.sessionId);this.setWorkerStage(job.sessionId,'diarization','running');
        bg.start(this.settings.python,script,this.settings.model,job.directory,true,'',undefined,false,true,{python:this.settings.communityPython,model:this.settings.communityModel,count:job.speakerCount??this.settings.expectedSpeakers,mode:job.speakerCountMode??this.settings.speakerCountMode},undefined,undefined,false,this.sessionLanguage(job),this.localeDirectories());
      }catch(error){
        signal.removeEventListener('abort',onAbort);
        this.clearWorkerStages(job.sessionId);
        reject(error instanceof Error?error:new Error(String(error)));
      }
    });
    if(signal.aborted||!refinement)return;
    let targetMeeting:Meeting|undefined;
    await this.reviewWrite(async()=>{
      const meeting=await this.loadQueuedMeeting(job);
      await this.applySpeakerRefinement(meeting,refinement!);
      targetMeeting=meeting;
    });
    if(signal.aborted||!targetMeeting)return;
    if(job.runSummary&&this.settings.aiAutoSummary&&targetMeeting.pipelineVersion===3&&targetMeeting.speakerPassId&&targetMeeting.presentation==='document'){
      await this.generateSummaryFor(targetMeeting,true);
    }
    // Rescan still needs the audio, so defer cleanup until that queued step finishes.
    const completed=targetMeeting;
    if(!job.runRescan)await this.cleanupRecordingAfterProcessing(completed).catch(error=>this.logError('recording-auto-delete',error,{sessionId:completed.id},'warn'));
  }
  private async runBackgroundRescan(job:PostprocessJob,signal:AbortSignal){
    if(signal.aborted)return;
    const script=this.supportFile('worker/main.py');
    let candidateArtifact='';
    let workerError='';
    await new Promise<void>((resolve,reject)=>{
      const bg=new WorkerBridge(event=>{
        if(event.type==='postprocess_stage'){
          this.setWorkerStage(job.sessionId,event.stage,event.status);
          if(event.stage==='rescan'&&event.artifact&&['succeeded','waiting_input'].includes(event.status))candidateArtifact=event.artifact;
          this.writes=this.writes.then(()=>this.ledgerFor(job.directory).mark(event.stage,{inputKey:event.inputKey,status:event.status,artifact:event.artifact,message:event.message,cached:event.cached})).catch(e=>this.showError(String(e)));
        }else if(event.type==='error'){
          workerError=event.message;
        }
      },code=>{
        signal.removeEventListener('abort',onAbort);
        this.clearWorkerStages(job.sessionId);
        if(signal.aborted){resolve();return;}
        if(code!==0||workerError){reject(new Error(workerError||i18nTf`재전사 후보 워커 종료(${String(code)})`));return;}
        resolve();
      });
      const onAbort=()=>{bg.abort();};
      signal.addEventListener('abort',onAbort,{once:true});
      try{
        this.clearWorkerStages(job.sessionId);this.setWorkerStage(job.sessionId,'rescan','running');
        bg.start(this.settings.python,script,this.settings.model,job.directory,true,'',undefined,false,false,{python:this.settings.communityPython,model:this.settings.communityModel},undefined,'rescan',false,this.sessionLanguage(job),this.localeDirectories());
      }catch(error){
        signal.removeEventListener('abort',onAbort);
        this.clearWorkerStages(job.sessionId);
        reject(error instanceof Error?error:new Error(String(error)));
      }
    });
    if(signal.aborted)return;
    if(candidateArtifact){
      await this.reviewWrite(async()=>{
        const meeting=await this.loadQueuedMeeting(job);
        const data=jsonObject(await readFile(join(meeting.directory,candidateArtifact),'utf8'));
        if(typeof data.candidateFile==='string'&&data.candidateFile.startsWith('postprocess/artifacts/')&&!data.candidateFile.split('/').includes('..')){
          meeting.retranscriptionFiles=[...new Set([...(meeting.retranscriptionFiles??[]),data.candidateFile])];
          await this.loadRetranscriptions(meeting);
          await this.saveMeeting(meeting);
        }
      });
    }
    const meeting=await this.loadQueuedMeeting(job).catch(()=>undefined);
    if(meeting)await this.cleanupRecordingAfterProcessing(meeting).catch(error=>this.logError('recording-auto-delete',error,{sessionId:job.sessionId},'warn'));
  }
  private async applySpeakerRefinement(meeting:Meeting,event:SpeakerRefinement){
    if((meeting.refinementApplicationId??meeting.speakerPassId)===(event.applicationId??event.passId)){
      if(this.persistFailed)await this.saveMeeting(meeting);
      if(meeting.presentation&&meeting.presentation!=='document')await this.finishPreview(meeting);
      return;
    }
    meeting.diarizationEnabled=true;
    meeting.voiceFeaturesArtifact=event.voiceFeaturesArtifact;
    if(!await this.editors.ready(meeting.note))throw new Error(i18nT('편집기가 종료되어 화자 적용을 보류했습니다. 세션 복구로 재시도하세요.'));
    const file=this.app.vault.getAbstractFileByPath(meeting.note);if(!(file instanceof TFile))throw new Error(i18nTf`회의 노트가 삭제되었거나 찾을 수 없습니다: ${meeting.note} (‘삭제된 회의록 복원’으로 복구 가능)`);
    const doc=this.editors.find(meeting.note)?.state.doc.toString()??await this.app.vault.read(file);
    if(meeting.noteSnapshot!==undefined)rebaseAnchors(meeting,meeting.noteSnapshot,doc);
    const backup=structuredClone(meeting);
    const backupPath=join(meeting.directory,`meeting.pre-speaker-${event.passId.slice(0,8)}.json`);
    if(!existsSync(backupPath))await writeFile(backupPath,JSON.stringify(backup,null,2),{flag:'wx'});
    const expected=(meeting.speakerCount??this.settings.expectedSpeakers)||Object.keys(meeting.speakers).filter(id=>!['unknown','overlap'].includes(id)&&!id.startsWith('final_')).length;
    if(meeting.presentation&&meeting.presentation!=='document'){
      refinePreview(meeting,event,expected);
      await this.loadRetranscriptions(meeting);
      await this.applyVoiceAutoMatches(meeting).catch(e=>{new Notice(i18nT('프로필 비교를 보류했습니다. ')+String(e),8000);return [];});
      await this.saveMeeting(meeting);
      await this.finishPreview(meeting);
      if((meeting.presentation as string)==='document'){
        await this.collectConfirmedVoice(meeting);
        await this.collectAutoVoice(meeting).catch(e=>new Notice(i18nT('음성 특징 자동 수집을 보류했습니다. ')+String(e),8000));
      }
      this.refresh(true);
      return;
    }
    splitAlignedSpeakers(meeting,event,doc);
    const ids=refineSpeakers(meeting,event,expected);
    await this.loadRetranscriptions(meeting);
    ids.push(...await this.applyVoiceAutoMatches(meeting).catch(e=>{new Notice(i18nT('프로필 비교를 보류했습니다. ')+String(e),8000);return [];}));
    try{await this.ledgerFor(meeting.directory).lock(()=>this.ledgerFor(meeting.directory).track('commit',[meeting.id,event.applicationId??event.passId],()=>this.renderSegments(ids,'speaker',true,meeting)));}
    catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted&&this.meeting?.id===meeting.id)this.meeting=backup;throw e;}
    await this.collectConfirmedVoice(meeting);
    await this.collectAutoVoice(meeting).catch(e=>new Notice(i18nT('음성 특징 자동 수집을 보류했습니다. ')+String(e),8000));
    this.refresh(true);
  }
  receive(event:WorkerEvent,expectedSession=this.meeting?.id){
    if(!this.meeting||this.meeting.id!==expectedSession)return;
    if('session'in event&&event.session&&event.session!==expectedSession)return;
    if(event.type==='postprocess_stage'){
      this.setWorkerStage(expectedSession,event.stage,event.status);
      if(event.stage==='asr'&&event.status==='succeeded')this.captureAsrSucceeded=true;
      this.writes=this.writes.then(async()=>{if(this.meeting?.id!==expectedSession)return;await this.ledger().mark(event.stage,{inputKey:event.inputKey,status:event.status,artifact:event.artifact,message:event.message,cached:event.cached});if(event.stage==='rescan'&&event.artifact&&['succeeded','waiting_input'].includes(event.status)){const data=jsonObject(await readFile(join(this.meeting.directory,event.artifact),'utf8'));if(typeof data.candidateFile==='string'&&data.candidateFile.startsWith('postprocess/artifacts/')&&!data.candidateFile.split('/').includes('..')){this.meeting.retranscriptionFiles=[...new Set([...(this.meeting.retranscriptionFiles??[]),data.candidateFile])];await this.loadRetranscriptions();await this.saveMeeting();}}}).catch(e=>this.showError(String(e)));
    }
    if(event.type==='error'){this.captureWorkerFailed=true;this.showError(event.message,'worker');return;}
    if(event.type==='capture_clock'){this.diagnostics={...this.diagnostics,samples:event.samples,sampleRate:event.rate,captureWallTimeMs:event.wallTimeMs};}
    if(event.type==='hello'){this.protocol=event.protocol;}
    if(event.type==='config_applied'){this.meeting.dictionaryRevision=event.revision;this.writes=this.writes.then(()=>this.saveMeeting()).catch(e=>this.showError(String(e)));}
    if(event.type==='status'){const inputErrors=Number(event.diagnostics?.inputErrors??0),previousInputErrors=Number(this.diagnostics.inputErrors??0);if(inputErrors>previousInputErrors&&!this.inputErrorNoticeShown){this.inputErrorNoticeShown=true;new Notice(i18nT('오디오 입력 오류가 발생했지만 녹음은 계속합니다. 해당 구간은 노트에 확인 필요로 표시됩니다.'),10000);}const inputRanges=parseInputErrorRanges(event.diagnostics?.inputErrorRanges);if(inputRanges.length)this.meeting.inputErrorRanges=mergeInputErrorRanges(this.meeting.inputErrorRanges??[],inputRanges);if((event.state.includes(tLocale('ko','종료 후 화자'))||event.state.includes(tLocale('en','종료 후 화자'))))this.closing=true;this.state=event.state;this.pending=event.pending;this.lag=event.pendingAudioSeconds??event.lag;if(event.diagnostics){const old=Number(this.diagnostics.captureWallTimeMs??0);this.diagnostics={...this.diagnostics,...event.diagnostics,...(old>Number(event.diagnostics.captureWallTimeMs??0)?{samples:this.diagnostics.samples,sampleRate:this.diagnostics.sampleRate,captureWallTimeMs:old}:{})};const rms=Number(this.diagnostics.rmsDbfs);if(Number.isFinite(rms)&&rms>-50)this.displayTrace.markFirstVoiced(expectedSession);if(this.silenceMonitor&&!this.closing){const verdict=this.silenceMonitor.observe(this.diagnostics);if(verdict==='silent'){this.silenceWarning=this.silenceMonitor.warningMessage();new Notice(this.silenceWarning,12000);}else if(verdict==='recovered'){this.silenceWarning='';}}}}
    if(event.type==='ready'){if((this.meeting.pipelineVersion??0)>=2&&this.protocol!==2){this.showError(i18nT('워커 버전이 맞지 않습니다. 녹음을 중지합니다.'));this.stop();return;}this.state=i18nT('전사 준비 완료');}
    if(event.type==='speaker_refinement'){
      this.writes=this.writes.then(async()=>{
        const meeting=this.meeting;if(!meeting||meeting.id!==expectedSession)return;
        await this.applySpeakerRefinement(meeting,event);
      }).catch(error=>this.showError(String(error)));
    }
    if(event.type==='segment'){
      this.writes=this.writes.then(async()=>{
        const meeting=this.meeting;if(!meeting||meeting.id!==expectedSession)return;
        const view=this.editors.find(meeting.note);if(view&&meeting.noteSnapshot!==undefined)rebaseAnchors(meeting,meeting.noteSnapshot,view.state.doc.toString());
        if(meeting.pipelineVersion===3&&meeting.speakerPassId){if(event.segment.revision)this.bridge?.command({type:'ack',id:event.segment.id,revision:event.segment.revision});return;}
        const index=meeting.segments.findIndex(s=>s.id===event.segment.id);
        if(index<0&&!event.segment.text.trim()){if(event.segment.revision)this.bridge?.command({type:'ack',id:event.segment.id,revision:event.segment.revision});return;}
        const accepted=acceptRevision(meeting,event.segment),previous=index>=0?meeting.segments[index]:undefined;
        if(accepted){
          if(/^live_\d+$/.test(accepted.segment.speaker))meeting.speakers[accepted.segment.speaker]??=i18nT('잠정 화자 ')+accepted.segment.speaker.slice(5);
          if(index>=0)meeting.segments[index]=accepted.segment;else{const at=meeting.segments.findIndex(s=>s.start>accepted.segment.start||(s.start===accepted.segment.start&&s.id>accepted.segment.id));if(at<0)meeting.segments.push(accepted.segment);else meeting.segments.splice(at,0,accepted.segment);}
          try{await this.renderSegments([event.segment.id],accepted.mode,false);}catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted){if(previous)meeting.segments[index]=previous;else meeting.segments=meeting.segments.filter(s=>s.id!==event.segment.id);}throw e;}
        }else if(this.persistFailed)await this.saveMeeting();
        if(event.segment.revision)this.bridge?.command({type:'ack',id:event.segment.id,revision:event.segment.revision});
      }).catch(error=>this.showError(String(error)));
    }
    this.refresh();
  }
  private async registerSummaryAudio(meeting:Meeting){
    this.audioIndex?.register(meeting.aiSummary?.note,meeting.id);
    // Earlier hash-named summaries can be linked reliably through this session's saved result files.
    try{for(const name of await readdir(meeting.directory)){const match=name.match(/^ai-summary-([a-f0-9]{64})-([a-f0-9]{8})\.json$/);if(!match)continue;const note=normalizePath(join(dirname(meeting.note),i18nTf`${basename(meeting.note,'.md')} - AI 정리 (${match[1]!.slice(0,8)} ${match[2]!.slice(0,4)}).md`));if(this.app.vault.getAbstractFileByPath(note) instanceof TFile)this.audioIndex?.register(note,meeting.id);}}catch{/* Missing optional metadata is handled by the caller. */}
    await this.audioIndex?.flush();
  }
  private async markInputWarnings(m:Meeting,ranges:readonly {startMs:number;endMs:number;status?:string}[]=m.inputErrorRanges??[]){
    if(!ranges.length)return;
    m.inputErrorRanges=mergeInputErrorRanges(m.inputErrorRanges??[],ranges);
    const file=this.app.vault.getAbstractFileByPath(m.note);if(!(file instanceof TFile))return;
    if(!await this.editors.ready(m.note))return;
    const view=this.editors.find(m.note);
    if(view){
      const before=view.state.doc.toString(),after=appendInputWarning(before,m.inputErrorRanges);
      if(after!==before){const change=textChange(before,after);if(change)this.editors.apply(view,ChangeSet.of(change,before.length));}
      m.noteSnapshot=after;
    }else{
      let after='';
      await this.app.vault.process(file,text=>{after=appendInputWarning(text,m.inputErrorRanges!);return after;});
      m.noteSnapshot=after;
    }
  }
  private async saveMeeting(meeting=this.meeting){
    if(!meeting)return;
    if(!await this.editors.ready(meeting.note))throw new Error(i18nT('회의 편집기가 준비되지 않았습니다. 노트를 연 뒤 다시 시도하세요.'));
    const cm=this.editors.find(meeting.note),info=cm?.state.field(editorInfoField,false);
    const editorView=this.app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view).find(view=>view instanceof MarkdownView&&view.file?.path===meeting.note&&view.editor===info?.editor);
    // Persist the editor before its matching metadata, without reading/writing a stale disk copy.
    const snapshot=JSON.stringify(meeting,null,2);
    try{if(editorView instanceof MarkdownView)await editorView.save();const file=join(meeting.directory,'meeting.json');await writeFile(file+'.tmp',snapshot);await rename(file+'.tmp',file);this.audioIndex?.register(meeting.aiSummary?.note,meeting.id);await this.audioIndex?.flush();await this.registry?.register(meeting);this.persistFailed=false;}catch(e){this.persistFailed=true;throw e;}
  }
  private async renderSegments(ids:string[],mode:'normal'|'time'|'speaker'='normal',checkpoint=true,meeting=this.meeting){
    if(!meeting)return;
    if(meeting.presentation&&meeting.presentation!=='document'){this.showPreview(meeting);if(checkpoint||this.persistFailed)await this.saveMeeting(meeting);else if(!this.checkpointTimer){const id=meeting.id;this.checkpointTimer=setTimeout(()=>{this.checkpointTimer=undefined;if(this.meeting?.id===id)this.writes=this.writes.then(()=>this.saveMeeting()).catch(e=>this.showError(String(e)));},3000);}this.refresh();return;}
    const file=this.app.vault.getAbstractFileByPath(normalizePath(meeting.note));
    if(!(file instanceof TFile))throw new Error(i18nTf`회의 대상 노트가 삭제되었거나 찾을 수 없습니다: ${meeting.note}. 원본 오디오와 전사는 보관되어 있으며 ‘삭제된 회의록 복원’으로 복구할 수 있습니다.`);
    if(!await this.editors.ready(meeting.note))throw new Error(i18nT('회의 편집기가 준비되지 않았습니다. 노트를 연 뒤 다시 시도하세요.'));
    const old={...meeting.rendered};const oldAnchors=structuredClone(meeting.anchors);const oldSnapshot=meeting.noteSnapshot;let committed=false;
    try {
      const view=this.editors.find(meeting.note);
      if(view){const plan=transcriptChanges(view.state.doc.toString(),meeting,ids,this.settings.showTime,mode,true);this.editors.apply(view,plan.changes);}
      else {let opened=false;await this.app.vault.process(file,text=>{if(this.editors.find(meeting.note)){opened=true;return text;}return transcriptChanges(text,meeting,ids,this.settings.showTime,mode).text;});if(opened){await this.renderSegments(ids,mode,checkpoint,meeting);return;}}
      committed=true;await this.saveMeeting(meeting);
    }catch(error){if(!committed){meeting.rendered=old;meeting.anchors=oldAnchors;meeting.noteSnapshot=oldSnapshot;}throw Object.assign(error instanceof Error?error:new Error(String(error)),{noteCommitted:committed});}
    this.refresh();
  }
  private previewRendered(sample:{key:string;visibleText:string;at:number;hidden:boolean;manualScroll:boolean}){this.displayTrace.rendered(sample.key,sample.visibleText,{at:sample.at,hidden:sample.hidden,manualScroll:sample.manualScroll});}
  private showPreview(m=this.meeting,trace=true){
    if(!m||!m.presentation||m.presentation==='document')return;
    const text=previewText(m,this.settings.showTime),final=m.presentation==='committing';
    if(trace){const clock=noteClock(this.diagnostics,Date.now());this.displayTrace.request(m.id,text,{audioMs:m.segments.length?m.segments.at(-1)!.end:undefined,recordingMs:clock?.audioMs,final});}
    this.editors.preview(m.note,m.id,text,final);
  }
  private async finishPreview(m=this.meeting){if(!m?.presentation||m.presentation==='document')return;const ledger=this.ledgerFor(m.directory);await ledger.lock(()=>ledger.track('commit',[m.id,m.refinementApplicationId,m.segments.map(s=>[s.id,s.revision,s.userRevision])],()=>this.finishPreviewBody(m)));}
  private async finishPreviewBody(m=this.meeting){
    if(!m?.presentation||m.presentation==='document')return;
    const file=this.app.vault.getAbstractFileByPath(m.note);if(!(file instanceof TFile))throw new Error(i18nTf`회의 노트가 삭제되었거나 찾을 수 없습니다: ${m.note}. 임시 전사는 보관되어 있으며 ‘삭제된 회의록 복원’으로 복구할 수 있습니다.`);
    const isCurrent=()=>this.meeting?.id===m.id;
    m.presentation='committing';await this.saveMeeting(m);if(isCurrent()){this.state=i18nT('확정 기록 작성 중');this.refresh();}
    if(!await this.editors.finalPreview(m.note,m.id,previewText(m,this.settings.showTime)))return;
    // Write ahead the exact document change; recovery can distinguish an applied write from a pending one.
    for(;;){
      if(!await this.editors.ready(m.note))return;
      const view=this.editors.find(m.note),before=view?.state.doc.toString()??await this.app.vault.read(file),plan=planPreviewCommit(m,before,this.settings.showTime);
      m.previewCommit={before,after:plan.after,rendered:plan.rendered,anchors:plan.anchors};await this.saveMeeting(m);
      const current=this.editors.find(m.note);if(current){if(current.state.doc.toString()!==before)continue;this.editors.apply(current,plan.changes);}
      else {let applied=false;await this.app.vault.process(file,text=>{if(text!==before||this.editors.find(m.note))return text;applied=true;return plan.after;});if(!applied)continue;}
      m.rendered=plan.rendered;m.anchors=plan.anchors;m.noteSnapshot=plan.after;m.presentation='document';delete m.previewCommit;
      this.editors.clearPreview(m.note);await this.markInputWarnings(m).catch(error=>this.logError('input-warning',error,{sessionId:m.id},'warn'));await this.saveMeeting(m);if(isCurrent())this.state=i18nT('전사 확정 완료');this.refresh(true);return;
    }
  }
  async updateSpeaker(id:string,name:string){
    await this.reviewWrite(async()=>{const m=this.meeting;if(!m)throw new Error(i18nT('회의를 먼저 선택하세요.'));const next=name.trim();if(!next||next.length>60)throw new Error(i18nT('이름은 1~60자로 입력하세요.'));const backup=structuredClone(m),previous=m.speakers[id];m.speakers[id]=next;if(m.speakerCandidates?.[id]&&!isGeneratedSpeakerName(next))delete m.speakerCandidates[id];m.voiceConfirmedSpeakers=[...new Set([...(m.voiceConfirmedSpeakers??[]),id])];try{await this.renderSegments(m.segments.filter(s=>s.speaker===id).map(s=>s.id),'speaker');}catch(error){if(!(error as {noteCommitted?:boolean}).noteCommitted)this.meeting=backup;throw error;}if(previous&&previous!==next&&!isGeneratedSpeakerName(previous))await this.invalidateVoiceForSpeaker(m,id,false);await this.enrollVoiceSpeaker(m,id).catch(e=>new Notice(i18nT('음성 프로필 수집을 보류했습니다. ')+String(e),8000));this.refresh(true);});
  }
  assignSpeaker(segmentId:string,speaker:string){
    this.writes=this.writes.then(async()=>{const m=this.meeting,s=m?.segments.find(s=>s.id===segmentId);if(!m||!s)return;const before=structuredClone(s),next=speaker.trim()||'unknown';if(before.speaker!==next)await this.invalidateVoiceForSegment(m,before);const userRevision=(s.userRevision??0)+1;s.history=[...(s.history??[]),{at:new Date().toISOString(),before:{text:s.text,speaker:s.speaker,textLocked:s.textLocked,speakerLocked:s.speakerLocked,speakerState:s.speakerState,suggestions:structuredClone(s.suggestions),reviewedRevision:s.reviewedRevision},afterText:s.text,afterSpeaker:next,userRevision}];s.userRevision=userRevision;s.speaker=next;s.speakerLocked=true;s.speakerState='manual';await this.renderSegments([s.id],'speaker');this.refresh(true);}).catch(error=>this.showError(String(error)));
  }
  async restoreRemovedGroups(){await this.reviewWrite(async()=>{const m=this.meeting;if(!m||this.bridge)throw new Error(i18nT('회의 종료 후 실행하세요.'));if(!await this.editors.ready(m.note))throw new Error(i18nT('편집이 끝난 뒤 다시 시도하세요.'));const f=this.app.vault.getAbstractFileByPath(m.note);if(!(f instanceof TFile))throw new Error(i18nT('회의 원문을 찾을 수 없습니다.'));const doc=this.editors.find(m.note)?.state.doc.toString()??await this.app.vault.read(f);if(m.noteSnapshot!==undefined)rebaseAnchors(m,m.noteSnapshot,doc);const backup=structuredClone(m),preview=structuredClone(m);if(!restoreDeletedGroups(preview).length){new Notice(i18nT('복구할 수 있는 미연결 음성 그룹이 없습니다.'));return;}const base=join(m.directory,`before-speaker-recovery-${Date.now()}`);await writeFile(base+'.note.md',doc,{mode:0o600,flag:'wx'});await writeFile(base+'.meeting.json',JSON.stringify(backup),{mode:0o600,flag:'wx'});const ids=restoreDeletedGroups(m);try{await this.renderSegments(ids,'speaker');}catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted)this.meeting=backup;throw e;}new Notice(i18nTf`${ids.length}개 발언의 음성 그룹을 복구했습니다. 이름 연결은 직접 선택해 주세요.`,10000);this.refresh(true);});}
  async deleteParticipant(id:string,target:string){await this.reviewWrite(async()=>{const m=this.meeting;if(!m||this.bridge)throw new Error(i18nT('녹음과 후처리가 끝난 뒤 삭제하세요.'));if(!await this.editors.ready(m.note))throw new Error(i18nT('입력을 마친 뒤 다시 시도하세요.'));const f=this.app.vault.getAbstractFileByPath(m.note);if(!(f instanceof TFile))throw new Error(i18nT('회의 노트를 찾을 수 없습니다.'));const doc=this.editors.find(m.note)?.state.doc.toString()??await this.app.vault.read(f);if(m.noteSnapshot!==undefined)rebaseAnchors(m,m.noteSnapshot,doc);const preview=structuredClone(m);removeParticipant(preview,id,target);const backup=structuredClone(m);await this.invalidateVoiceForSpeaker(m,id);const ids=removeParticipant(m,id,target);try{if(ids.length)await this.renderSegments(ids,'speaker');else await this.saveMeeting();}catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted)this.meeting=backup;throw e;}this.refresh(true);});}
  async connectCandidate(candidate:string,target:string){await this.reviewWrite(async()=>{
    const m=this.meeting;if(!m||this.bridge)throw new Error(i18nT('후처리가 끝난 뒤 연결하세요.'));const group=candidateGroups(m).find(c=>c.id===candidate);if(!group)throw new Error(i18nT('연결할 음성 그룹이 없습니다.'));
    if(!target)throw new Error(i18nT('참여자를 선택하거나 새 이름을 입력하세요.'));if(!group.segments.some(s=>!s.speakerLocked&&!m.anchors?.[s.id]?.locked&&!m.anchors?.[s.id]?.deleted))throw new Error(i18nT('직접 수정·지정한 발언만 남아 있습니다. 개별 발언에서 확인해 주세요.'));const backup=structuredClone(m);let id=target;
    if(target.startsWith('name:')){const name=target.slice(5).trim();if(!name||name.length>60)throw new Error(i18nT('이름은 1~60자로 입력하세요.'));id='manual_'+randomUUID();m.speakers[id]=name;}
    else if(!participantIds(m).includes(id))throw new Error(i18nT('기존 참여자를 선택하세요.'));
    m.voiceConfirmedSpeakers=[...new Set([...(m.voiceConfirmedSpeakers??[]),id])];
    const ids:string[]=[];for(const segment of group.segments){const a=m.anchors?.[segment.id];if(segment.speakerLocked||a?.locked||a?.deleted)continue;segment.speaker=id;segment.speakerLocked=true;segment.speakerState='manual';segment.reviewReasons=segment.reviewReasons?.filter(r=>!/화자|음성 그룹|speaker|voice group/i.test(r));ids.push(segment.id);}
    for(const [cluster,local] of Object.entries(m.speakerClusters??{}))if(local===candidate)m.speakerClusters![cluster]=id;
    if(!m.segments.some(s=>s.speaker===candidate)){delete m.speakerCandidates?.[candidate];delete m.speakers[candidate];}
    try{await this.renderSegments(ids,'speaker');}catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted)this.meeting=backup;throw e;}await this.enrollVoiceSpeaker(m,id).catch(e=>new Notice(i18nT('음성 프로필 수집을 보류했습니다. ')+String(e),8000));this.refresh(true);
  });}
  voiceProfiles(){const root=this.qualityRoot();if(this.voiceRoot!==root){this.voiceRoot=root;this.voiceStore=new VoiceProfiles(root);}return this.voiceStore!;}
  async voiceFeatures(m=this.meeting):Promise<VoiceFeatures|null>{if(!m||!m.speakerPassId)return null;try{const config=jsonObject(await readFile(join(m.directory,'pipeline.json'),'utf8'));if(config.voiceProfiles!==true)return null;return validateFeatures(JSON.parse(await readFile(join(m.directory,m.voiceFeaturesArtifact??'voice-features.json'),'utf8')),m.id,m.speakerPassId);}catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}}
  private async applyVoiceAutoMatches(m:Meeting):Promise<string[]>{
    if(!this.settings.voiceAutoThreshold.trim()||!this.settings.voiceAutoMargin.trim())return [];
    const features=await this.voiceFeatures(m);if(!features)return [];const store=this.voiceProfiles(),choices=[];
    for(const f of features.items){const local=m.speakerClusters?.[f.cluster];if(!local||m.speakerClusterConflicts?.includes(f.cluster))continue;const name=m.speakers[local];if(name&&!isGeneratedSpeakerName(name))continue;const matches=await store.match(features,f.cluster),best=autoMatch(matches,f.speechMs,this.settings.voiceAutoThreshold,this.settings.voiceAutoMargin);if(best)choices.push({feature:f,local,best});}
    const changed:string[]=[];for(const choice of choices){if(choices.filter(x=>x.best.profileId===choice.best.profileId).length!==1)continue;const {feature,local,best}=choice,affected=m.segments.filter(s=>s.speaker===local||s.speaker==='unknown'&&s.candidates?.some(c=>c.speaker===local&&c.activity>=.85));if(affected.some(s=>s.speakerLocked&&s.speaker!==local)||!affected.some(s=>!s.speakerLocked&&!m.anchors?.[s.id]?.locked&&!m.anchors?.[s.id]?.deleted))continue;m.speakers[local]=best.name;delete m.speakerCandidates?.[local];m.voiceAutoAssignments??={};m.voiceAutoAssignments[feature.cluster]={profileId:best.profileId,name:best.name,score:best.score,passId:features.passId};for(const s of affected){const anchor=m.anchors?.[s.id];if(s.speakerLocked||anchor?.locked||anchor?.deleted)continue;s.speaker=local;s.speakerState='single';changed.push(s.id);}}
    return changed;
  }
  private async collectAutoVoice(m:Meeting){const features=await this.voiceFeatures(m);if(!features)return;for(const [cluster,match] of Object.entries(m.voiceAutoAssignments??{}))if(match.passId===features.passId&&!m.speakerClusterConflicts?.includes(cluster))await this.voiceProfiles().observe(match.profileId,features,cluster);}
  private async collectConfirmedVoice(m:Meeting){for(const id of m.voiceConfirmedSpeakers??[])await this.enrollVoiceSpeaker(m,id).catch(e=>new Notice(i18nT('음성 프로필 수집을 보류했습니다. ')+String(e),8000));}
  private async enrollVoiceSpeaker(m:Meeting,id:string,profileId?:string){const features=await this.voiceFeatures(m);if(!features)return;const names=Object.entries(m.speakerClusters??{}).filter(([,local])=>local===id).map(([cluster])=>cluster).filter(cluster=>!m.speakerClusterConflicts?.includes(cluster));if(names.length!==1)return;const cluster=names[0]!;const linked=m.segments.filter(s=>s.speaker===id||s.candidates?.some(c=>c.speaker===id&&c.activity>=.85));if(linked.some(s=>s.speakerLocked&&s.speaker!==id))return;const name=m.speakers[id];if(!name||isGeneratedSpeakerName(name))return;await this.voiceProfiles().enroll(name,features,cluster,profileId);}
  private async invalidateVoiceForSpeaker(m:Meeting,id:string,markConflict=true){if(!m.speakerPassId)return;const clusters=Object.entries(m.speakerClusters??{}).filter(([,local])=>local===id).map(([cluster])=>cluster);if(!clusters.length)return;for(const cluster of clusters)delete m.voiceAutoAssignments?.[cluster];if(markConflict)m.speakerClusterConflicts=[...new Set([...(m.speakerClusterConflicts??[]),...clusters])];await this.saveMeeting();for(const cluster of clusters)await this.voiceProfiles().invalidate(m.id,m.speakerPassId,cluster,markConflict);}
  private async invalidateVoiceForSegment(m:Meeting,segment:import('./model').Segment){const ids=new Set([segment.speaker,...(segment.candidates??[]).filter(c=>c.activity>=.85).map(c=>c.speaker)]);for(const id of ids)await this.invalidateVoiceForSpeaker(m,id);}
  async confirmVoiceCluster(cluster:string,profileId:string){await this.reviewWrite(async()=>{const m=this.meeting;if(!m||this.bridge)throw new Error(i18nT('회의 후처리가 끝난 뒤 연결하세요.'));const local=m.speakerClusters?.[cluster];if(!local||m.speakerClusterConflicts?.includes(cluster))throw new Error(i18nT('충돌이 있는 음성 그룹은 개별 발언부터 수정해 주세요.'));const profile=(await this.voiceProfiles().list()).find(p=>p.id===profileId&&p.enabled);if(!profile)throw new Error(i18nT('사용 가능한 음성 프로필이 없습니다.'));const prior=m.speakers[local];if(prior&&!isGeneratedSpeakerName(prior)&&prior!==profile.name)throw new Error(i18nT('사용자가 이름을 지정한 그룹입니다. 기존 이름을 먼저 확인하세요.'));const affected=m.segments.filter(s=>s.speaker===local||s.speaker==='unknown'&&s.candidates?.some(c=>c.speaker===local&&c.activity>=.85));if(affected.some(s=>s.speakerLocked&&s.speaker!==local))throw new Error(i18nT('서로 다른 수동 화자가 있는 그룹입니다. 개별 발언을 확인해 주세요.'));const backup=structuredClone(m);m.speakers[local]=profile.name;m.voiceConfirmedSpeakers=[...new Set([...(m.voiceConfirmedSpeakers??[]),local])];delete m.speakerCandidates?.[local];for(const s of affected){if(s.speakerLocked||m.anchors?.[s.id]?.locked||m.anchors?.[s.id]?.deleted)continue;s.speaker=local;s.speakerLocked=true;s.speakerState='manual';}try{await this.renderSegments(affected.map(s=>s.id),'speaker');}catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted)this.meeting=backup;throw e;}await this.enrollVoiceSpeaker(m,local,profileId);this.refresh(true);});}
  dictionary(){const adapter=this.app.vault.adapter as FileSystemAdapter;return new LocalDictionary(this.settings.python,this.supportFile('worker/dictionary.py'),this.qualityRoot(),createHash('sha256').update(adapter.getBasePath()).digest('hex').slice(0,20),this.settings.locale,this.localeDirectories());}
  async dictionaryChanged(){
    this.dictionaryUpdates=this.dictionaryUpdates.catch(()=>undefined).then(async()=>{await this.saveData(this.settings);const data=await this.dictionary().request({type:'snapshot',project:this.settings.dictionaryProject,meeting:this.meeting?.id??'',enabled:this.settings.dictionaryEnabled});
      if(this.bridge&&this.protocol===2)this.bridge.command({type:'dictionary',snapshot:data.snapshot});
      else new Notice(this.settings.dictionaryEnabled?i18nT('사전 설정을 저장했습니다. 새 회의부터 적용됩니다.'):i18nT('사전 사용을 껐습니다.'));this.refresh(true);
    });await this.dictionaryUpdates;
  }
  async exportDictionary(format:'json'|'csv'){const data=await this.dictionary().request({type:'export'});const folder=join(this.qualityRoot(),'.local-meeting-quality','exports');await mkdir(folder,{recursive:true});const target=join(folder,`dictionary-${Date.now()}.${format}`);await writeFile(target,format==='json'?JSON.stringify({schemaVersion:1,terms:data.terms},null,2):dictionaryCsv(data.terms));desktopShell().showItemInFolder(target);}
  private correctionCandidates(){const root=this.qualityRoot(),vault=(this.app.vault.adapter as FileSystemAdapter).getBasePath();const key=root+vault;if(this.candidatesRoot!==key){this.candidatesRoot=key;this.candidatesStore=new CorrectionCandidates(join(root,'.local-meeting-quality','correction-candidates-'+createHash('sha256').update(vault).digest('hex').slice(0,16)+'.json'));}return this.candidatesStore!;}
  async openCorrectionCandidates(){
    const m=this.meeting,store=this.correctionCandidates();if(m)for(const s of m.segments)if(s.history?.length)await store.observe(m.id,s);
    const candidates=await store.list(),modal=new Modal(this.app);modal.setTitle(i18nT('반복 오인식 사전 후보'));modal.contentEl.createEl('p',{text:i18nT('서로 다른 발언에서 2회 이상 확인된 교정을 모았습니다. 의미 수정일 수도 있으므로 확인 전에는 인식 규칙에 사용하지 않습니다.'),cls:'lm-hint'});
    const visible=candidates.filter(c=>c.status==='pending');if(!visible.length)modal.contentEl.createEl('p',{text:i18nT('반복된 교정 후보가 없습니다. 발언 검토에서 대사를 교정하면 수집됩니다.')});
    for(const c of visible){const row=modal.contentEl.createEl('details');row.createEl('summary',{text:i18nTf`${c.before} → ${c.after} · ${c.count}개 발언${c.conflict?i18nT(' · 서로 다른 교정 있음'):''}`});row.createEl('p',{text:i18nT('확인한 뒤 인식 힌트 또는 교정 제안으로 등록하세요.')});row.createEl('button',{text:i18nT('사전 등록 검토')}).addEventListener('click',()=>{void this.dictionary().request({type:'list'}).then(data=>new TermModal(this.app,this,data,undefined,async()=>{await store.status(c.id,'accepted');modal.close();},'',{canonical:c.after,observedErrors:[c.before]}).open()).catch(e=>new Notice(String(e)));});row.createEl('button',{text:i18nT('후보에서 제외')}).addEventListener('click',()=>{void store.status(c.id,'dismissed').then(()=>{row.remove();}).catch(e=>new Notice(String(e)));});}modal.open();
  }
  async markSuspect(id:string){await this.reviewWrite(async()=>{const s=this.meeting?.segments.find(s=>s.id===id);if(!s)throw new Error(i18nT('발언이 없습니다.'));s.suspect=true;this.bridge?.command({type:'suspect',id});await this.saveMeeting();new Notice(i18nT('종료 후 재전사할 의심 구간으로 표시했습니다.'));});}
  private async retranscriptionData(m=this.meeting){if(!m)return {items:{},pending:[]};const data:{items:Record<string,import('./model').Retranscription>;pending:string[]}={items:{},pending:[]};for(const path of ['retranscription.json',...(m.retranscriptionFiles??[])]){if(path!=='retranscription.json'&&(!path.startsWith('postprocess/')||path.split('/').includes('..')))throw new Error(i18nT('잘못된 재전사 결과 경로'));try{const next=JSON.parse(await readFile(join(m.directory,path),'utf8')) as {items?:Record<string,import('./model').Retranscription>;pending?:string[]};Object.assign(data.items,next.items??{});data.pending=next.pending??[];}catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}}return data;}
  private async loadRetranscriptions(m=this.meeting){if(!m)return;const data=await this.retranscriptionData(m);for(const s of m.segments){const candidate=data.items[s.id];if(candidate&&candidate.kind!=='gap'&&typeof candidate.text==='string'&&candidate.text.length<=10000&&candidate.start===s.start&&candidate.end===s.end){const state=s.retranscription?.text===candidate.text?s.retranscription.state:'candidate';s.retranscription={...candidate,state};}}m.missedCandidates=gapCandidates(data.items,m);}
  async applyMissedCandidate(id:string){
    await this.reviewWrite(async()=>{
      const m=this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));
      const candidate=m.missedCandidates?.find(item=>item.id===id);if(!candidate)throw new Error(i18nT('누락 후보를 찾을 수 없습니다.'));
      const backup=structuredClone(m),segment=applyMissedSegment(m,candidate);
      try{m.retranscriptionDecisions={...(m.retranscriptionDecisions??{}),[segment.id]:'applied'};m.missedCandidates=m.missedCandidates?.filter(item=>item.id!==id);await this.renderSegments([segment.id],'normal');}
      catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted)this.meeting=backup;throw e;}
      this.refresh(true);new Notice(i18nT('누락 후보를 회의록에 반영했습니다.'));
    });
  }
  async dismissMissedCandidate(id:string){
    await this.reviewWrite(async()=>{
      const m=this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));
      const candidate=m.missedCandidates?.find(item=>item.id===id);if(!candidate)return;
      candidate.state='dismissed';m.retranscriptionDecisions={...(m.retranscriptionDecisions??{}),[id]:'dismissed'};
      await this.saveMeeting();this.refresh(true);
    });
  }
  async retranscribeSegment(id:string){
    const m=this.meeting;if(!m||this.bridge||this.summaryBusy)throw new Error(i18nT('회의와 후처리가 끝난 뒤 실행하세요.'));if(!m.segments.some(s=>s.id===id))throw new Error(i18nT('발언이 없습니다.'));
    const session=m.id;this.summaryBusy=true;this.state=i18nT('선택 구간 재전사 중');this.refresh(true);
    const outputRelative='postprocess/manual-rescan/'+randomUUID(),output=join(m.directory,outputRelative);const target=m.segments.find(s=>s.id===id)!,request=join(m.directory,'retranscription-request-'+randomUUID()+'.json');
    try{await this.writes;await writeFile(request,JSON.stringify({id,start:target.start,end:target.end,text:target.text,rawText:target.rawText}),{mode:0o600});const {code,stdout,stderr}=await processSupervisor.run({command:this.settings.python,args:['-u',this.supportFile('worker/retranscribe.py'),'--session',m.directory,'--model',this.settings.model,'--id',id,'--request',request,'--output-root',output,'--language',this.sessionLanguage(m),...this.localeDirectories().flatMap(dir=>['--locale-dir',dir])],timeoutMs:180000,maxStdoutBytes:8000000,env:{...process.env,HF_HUB_OFFLINE:'1',TRANSFORMERS_OFFLINE:'1'}});if(code!==0)throw new Error(stderr||i18nT('재전사 후보를 만들지 못했습니다. 원음과 교정은 보존됩니다.'));const result=JSON.parse(stdout) as {errors?:Record<string,string>;items?:Record<string,unknown>};if(result.errors?.[id]||!result.items?.[id])throw new Error(i18nT('재전사 후보를 만들지 못했습니다. 원음과 교정은 보존됩니다.'));if(this.meeting?.id!==session)return;delete target.retranscription;m.retranscriptionFiles=[...(m.retranscriptionFiles??[]),outputRelative+'/retranscription.json'];await this.loadRetranscriptions();await this.saveMeeting();this.state=i18nT('선택 구간 재전사 완료');new Notice(i18nT('재전사 후보를 만들었습니다. 원문과 화자 지정은 유지됩니다.'));}catch(e){this.state=i18nT('선택 구간 재전사 중단');throw e;}finally{await unlink(request).catch(()=>{});this.summaryBusy=false;this.refresh(true);}
  }
  async openRetranscriptionCandidates(){
    await this.loadRetranscriptions();const m=this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));
    const modal=new Modal(this.app);modal.setTitle(i18nT('종료 후 재전사 후보'));
    let audio:HTMLAudioElement|undefined,url:string|undefined;modal.onClose=()=>{audio?.pause();if(url)URL.revokeObjectURL(url);};
    const action=(parent:HTMLElement,text:string,fn:()=>Promise<void>|void,cls='')=>{const b=parent.createEl('button',{text,cls,attr:{type:'button'}});b.addEventListener('click',()=>{if(b.disabled)return;b.disabled=true;Promise.resolve().then(fn).catch(e=>new Notice(String(e))).finally(()=>{b.disabled=false;});});return b;};
    const playCandidate=async(c:Retranscription)=>{audio?.pause();if(url){URL.revokeObjectURL(url);url=undefined;}const range=segmentPlaybackRange({id:c.id??'',speaker:c.speaker??'unknown',start:c.start,end:c.end,text:c.text},m.segments);const pcm=await audioRange(await this.recordingFile(),range.start,range.end,{paddingMs:0,maxDurationMs:Math.max(1,range.end-range.start)});url=URL.createObjectURL(new Blob([pcm as BlobPart],{type:'audio/wav'}));audio??=modal.contentEl.createEl('audio',{attr:{controls:'true','aria-label':i18nT('선택 구간 녹음')}});audio.src=url;await audio.play();};
    try{
      const data=await this.retranscriptionData(),gaps=(m.missedCandidates??[]).filter(c=>c.state==='candidate');
      if(!Object.keys(data.items).length&&!gaps.length)modal.contentEl.createEl('p',{text:i18nT('생성된 후보가 없습니다. 발언 검토에서 의심 구간을 표시하거나 종료 후 다시 전사할 수 있습니다.')});
      for(const [id,value] of Object.entries(data.items??{})){if(value.kind==='gap')continue;const c=value,row=modal.contentEl.createEl('details');row.createEl('summary',{text:`${timestamp(c.start)}–${timestamp(c.end)} · ${i18nT(c.reason)}`});row.createEl('p',{text:i18nT('기존 인식: ')+c.sourceText});row.createEl('p',{text:i18nT('동일 구간 재전사: ')+c.text});if(c.contextText)row.createEl('p',{text:i18nT('전후 음성을 포함한 참고 후보 (인접 발언 포함): ')+c.contextText});row.createEl('p',{text:m.segments.some(s=>s.id===id&&s.start===c.start&&s.end===c.end)?i18nT('발언 검토에서 후보를 확인·편집해 적용할 수 있습니다.'):i18nT('최종 화자 분석으로 나뉜 원본 구간입니다. 각 발언을 직접 검토해 주세요.'),cls:'lm-hint'});}
      if(gaps.length){
        modal.contentEl.createEl('h4',{text:i18nTf`누락 발언 후보 ${gaps.length}개`});modal.contentEl.createEl('p',{text:i18nT('전사되지 않은 음성 구간에서 찾은 후보입니다. 원음을 듣고 회의록 반영 여부를 정하세요.'),cls:'lm-hint'});
        for(const c of gaps){const row=modal.contentEl.createEl('details');row.createEl('summary',{text:`${timestamp(c.start)}–${timestamp(c.end)} · ${i18nT(c.reason)}`});row.createEl('p',{text:i18nT('누락 구간 재전사: ')+c.text});if(c.sourceText)row.createEl('p',{text:i18nT('기존 인식: ')+c.sourceText});if(c.contextText)row.createEl('p',{text:i18nT('전후 음성을 포함한 참고 후보 (인접 발언 포함): ')+c.contextText});const speakerLabel=missedSpeakerLabel(c,m);if(speakerLabel)row.createEl('p',{text:i18nT('화자 추정: ')+speakerLabel,cls:'lm-hint'});const actions=row.createDiv({cls:'lm-form-actions'});action(actions,i18nT('원음 재생'),()=>playCandidate(c));action(actions,i18nT('회의록에 반영'),async()=>{await this.applyMissedCandidate(c.id!);modal.close();},'mod-cta');action(actions,i18nT('무시'),async()=>{await this.dismissMissedCandidate(c.id!);row.remove();});}
      }
      if(data.pending?.length)modal.contentEl.createEl('p',{text:i18nTf`이번 처리 한도를 넘긴 후보 ${data.pending.length}개는 보류됐습니다.`});
    }catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;modal.contentEl.createEl('p',{text:i18nT('생성된 후보가 없습니다. 발언 검토에서 의심 구간을 표시하거나 종료 후 다시 전사할 수 있습니다.')});}
    modal.open();
  }
  private async reviewWrite(action:()=>Promise<void>){const next=this.writes.then(action);this.writes=next.catch(e=>this.showError(String(e)));await next;}
  async reviewApply(id:string,revision:number,before:string,text:string,speaker:string){await this.reviewWrite(async()=>{
    const m=this.meeting,s=m?.segments.find(x=>x.id===id);if(!m||!s)throw new Error(i18nT('현재 회의에 없는 발언입니다.'));
    await this.editors.ready(m.note);const file=this.app.vault.getAbstractFileByPath(m.note);if(!(file instanceof TFile))throw new Error(i18nT('회의 노트가 없습니다.'));
    const doc=this.editors.find(m.note)?.state.doc.toString()??await this.app.vault.read(file);if(m.noteSnapshot!==undefined)rebaseAnchors(m,m.noteSnapshot,doc);
    if(m.anchors?.[id]?.locked||m.anchors?.[id]?.deleted)throw new Error(i18nT('본문에서 직접 수정하거나 삭제한 발언입니다. 노트에서 확인해 주세요.'));
    if(!['unknown','overlap',...m.segments.map(x=>x.speaker),...Object.keys(m.speakers)].includes(speaker))throw new Error(i18nT('현재 회의의 참여자를 선택해 주세요.'));
    const backup=structuredClone(s);reviewEdit(structuredClone(s),revision,before,text,speaker);if(backup.speaker!==speaker)await this.invalidateVoiceForSegment(m,backup);try{reviewEdit(s,revision,before,text,speaker);await this.renderSegments([id]);await this.correctionCandidates().observe(m.id,s).catch(e=>new Notice(i18nT('교정 후보 수집 보류: ')+String(e)));}catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted)m.segments[m.segments.indexOf(s)]=backup;throw e;}this.refresh(true);
  });}
  async reviewKeep(id:string,revision:number){await this.reviewWrite(async()=>{const s=this.meeting?.segments.find(x=>x.id===id);if(!s||(s.revision??0)!==revision)throw new Error(i18nT('발언이 변경되었습니다. 새로고침해 주세요.'));s.reviewedRevision=revision;if(s.retranscription)s.retranscription.state='dismissed';await this.saveMeeting();this.refresh(true);});}
  async reviewUndo(id:string){await this.reviewWrite(async()=>{const m=this.meeting,s=m?.segments.find(x=>x.id===id);if(!m||!s)throw new Error(i18nT('발언이 없습니다.'));await this.editors.ready(m.note);const file=this.app.vault.getAbstractFileByPath(m.note);if(!(file instanceof TFile))throw new Error(i18nT('회의 노트가 없습니다.'));const doc=this.editors.find(m.note)?.state.doc.toString()??await this.app.vault.read(file);if(m.noteSnapshot!==undefined)rebaseAnchors(m,m.noteSnapshot,doc);if(m.anchors?.[id]?.locked||m.anchors?.[id]?.deleted)throw new Error(i18nT('본문 수정이 있어 자동으로 되돌릴 수 없습니다.'));const backup=structuredClone(s),removedName=s.history?.at(-1)?.speakerNameBefore;try{undoReview(s);if(removedName&&!m.speakers[s.speaker])m.speakers[s.speaker]=removedName;await this.renderSegments([id]);await this.correctionCandidates().observe(m.id,s).catch(e=>new Notice(i18nT('교정 후보 수집 보류: ')+String(e)));}catch(e){if(!(e as {noteCommitted?:boolean}).noteCommitted)m.segments[m.segments.indexOf(s)]=backup;throw e;}this.refresh(true);});}
  async exportDiagnostics(){const m=this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));const target=join(m.directory,'diagnostics.json');await writeFile(target,JSON.stringify({schemaVersion:1,pluginVersion:this.manifest.version,pipelineVersion:m.pipelineVersion??1,session:m.id,diagnostics:this.diagnostics,previewTiming:this.displayTrace.export(m.id),segments:m.segments.length,review:m.segments.filter(needsReview).length,speakerCounts:m.segments.reduce<Record<string,number>>((counts,s)=>{counts[s.speaker]=(counts[s.speaker]??0)+1;return counts;},{})},null,2));desktopShell().showItemInFolder(target);}
  async exportEvaluation(){const m=this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));const target=join(m.directory,'reference-template.json');if(existsSync(target))throw new Error(i18nT('기존 정답 양식을 덮어쓰지 않습니다. 파일명을 바꾼 뒤 다시 내보내세요.'));await writeFile(target,JSON.stringify({schemaVersion:1,instructions:i18nT('원음을 듣고 referenceText와 referenceSpeakers를 채우세요. 비어 있는 양식은 정확도 점수를 계산하지 않습니다.'),segments:m.segments.map(s=>({id:s.id,start:s.start,end:s.end,hypothesis:s.rawText??s.text,referenceText:null,referenceSpeakers:null}))},null,2),{flag:'wx'});desktopShell().showItemInFolder(target);}
  aiStatus(){return this.auth.status();}
  aiModels(){return this.settings.aiProvider==='local'?fetchLocalLlmModels(this.settings.localLlmUrl):this.auth.models();}
  aiCancel(){this.auth.cancel();}
  async aiLogin(add=false){await this.auth.login(add);if(await this.auth.welcome())new ChatGPTWelcomeModal(this.app).open();this.refresh(true);}
  async aiSelect(id:string){if(this.summaryBusy)throw new Error(i18nT('AI 정리가 끝난 뒤 계정을 변경해 주세요.'));await this.auth.select(id);this.settings.aiModel='';await this.saveAISettings();}
  async aiLogout(){const revoked=await this.auth.logout();this.settings.aiModel='';await this.saveAISettings();if(!revoked)new Notice(i18nT('기기에서는 로그아웃했습니다. 원격 연결 해제를 확인하지 못했으므로 ChatGPT 설정에서 앱 접근을 해제할 수 있습니다.'),12000);}
  async saveAISettings(){await this.saveData(this.settings);}
  private registerLocalizedCommands(){
    if(typeof this.addCommand!=='function')return;
    this.removeCommand?.('install-voice-engine');
    this.addCommand({id:'install-voice-engine',name:i18nT('음성 엔진 설치하기'),checkCallback:checking=>{
      if(!this.installActionVisible)return false;
      if(!checking)this.openBundleInstall();
      return true;
    }});
    this.removeCommand?.('postprocess');this.addCommand({id:'postprocess',name:i18nT('회의 처리 단계와 이어서 처리'),callback:()=>{void this.guard(()=>this.openPostprocess());}});
    this.removeCommand?.('session-locations');this.addCommand({id:'session-locations',name:i18nT('회의 저장 위치 연결'),callback:()=>{void this.guard(()=>this.openSessionLocations());}});
    this.removeCommand?.('pending-note-start');this.addCommand({id:'pending-note-start',name:i18nT('미완료 회의록 준비 확인'),callback:()=>{void this.guard(()=>this.openPendingStart());}});
    this.removeCommand?.('toggle');this.addCommand({id:'toggle',name:i18nT('녹음 시작 / 중지'),callback:()=>this.toggleRecording()});
    this.removeCommand?.('timed-notes');this.addCommand({id:'timed-notes',name:i18nT('필기 시점과 주변 발언 검토'),callback:()=>{void this.guard(()=>this.openTimedNotes());}});
    this.removeCommand?.('confirm-preview');this.addCommand({id:'confirm-preview',name:i18nT('임시 전사를 본문으로 확정'),callback:()=>{void this.reviewWrite(async()=>{if(this.bridge)throw new Error(i18nT('녹음과 후처리가 끝난 뒤 확정하세요.'));if(this.meeting?.presentation&&this.meeting.presentation!=='document')await this.finishPreview();});}});
    this.removeCommand?.('timestamps');this.addCommand({id:'timestamps',name:i18nT('시간 표시 켜기 / 끄기'),callback:()=>{void this.guard(()=>this.toggleTime());}});
    this.removeCommand?.('calendar');this.addCommand({id:'calendar',name:i18nT('연결된 캘린더 열기'),callback:()=>this.openCalendar()});
    this.removeCommand?.('task');this.addCommand({id:'task',name:i18nT('현재 노트에 할 일 추가'),callback:()=>new TaskModal(this.app).open()});
    this.removeCommand?.('start');this.addCommand({id:'start',name:i18nT('새 회의록 만들고 녹음 시작'),callback:()=>{void this.guard(()=>this.start());}});
    this.removeCommand?.('stop');this.addCommand({id:'stop',name:i18nT('녹음 중지 및 남은 전사 처리'),callback:()=>this.stop()});
    this.removeCommand?.('recordings');this.addCommand({id:'recordings',name:i18nT('현재 회의 녹음 파일 보기'),callback:()=>{void this.guard(()=>this.openRecordingFolder());}});
    this.removeCommand?.('delete-meeting-recording');this.addCommand({id:'delete-meeting-recording',name:i18nT('현재 회의록과 녹음 함께 삭제'),callback:()=>this.openDeleteMeetingDialog()});
    this.removeCommand?.('number-unknown-speakers');this.addCommand({id:'number-unknown-speakers',name:i18nT('현재 회의의 미확정 음성 그룹에 화자 번호 표시'),callback:()=>{void this.guard(()=>this.numberUnknownSpeakers());}});
    this.removeCommand?.('recover');this.addCommand({id:'recover',name:i18nT('마지막 세션 복구 및 전사 재시도'),callback:()=>{void this.guard(()=>this.recover());}});
    this.removeCommand?.('test-audio');this.addCommand({id:'test-audio',name:i18nT('테스트 WAV를 현재 노트에 전사'),callback:()=>{void this.guard(()=>this.start(this.settings.testAudio));}});
    this.removeCommand?.('controls');this.addCommand({id:'controls',name:i18nT('상세 보기 / 최소화'),callback:()=>{void this.toggleControls();}});
    this.removeCommand?.('dictionary');this.addCommand({id:'dictionary',name:i18nT('회의 사전 열기'),callback:()=>new DictionaryModal(this.app,this).open()});
    this.removeCommand?.('voice-profiles');this.addCommand({id:'voice-profiles',name:i18nT('화자 음성 프로필 관리'),callback:()=>new VoiceProfilesModal(this.app,this).open()});
    this.removeCommand?.('dictionary-toggle');this.addCommand({id:'dictionary-toggle',name:i18nT('회의 사전 켜기 / 끄기'),callback:()=>{this.settings.dictionaryEnabled=!this.settings.dictionaryEnabled;void this.guard(()=>this.dictionaryChanged());}});
    this.removeCommand?.('dictionary-selection');this.addCommand({id:'dictionary-selection',name:i18nT('선택한 표현을 사전에 추가'),callback:()=>{void this.guard(async()=>{const selection=this.app.workspace.getActiveViewOfType(MarkdownView)?.editor.getSelection()??'';const data=await this.dictionary().request({type:'list'});new TermModal(this.app,this,data,undefined,undefined,selection).open();});}});
    this.removeCommand?.('correction-candidates');this.addCommand({id:'correction-candidates',name:i18nT('반복 오인식 사전 후보'),callback:()=>{void this.guard(()=>this.openCorrectionCandidates());}});
    this.removeCommand?.('retranscription-candidates');this.addCommand({id:'retranscription-candidates',name:i18nT('종료 후 재전사 후보'),callback:()=>{void this.guard(()=>this.openRetranscriptionCandidates());}});
    this.removeCommand?.('review');this.addCommand({id:'review',name:i18nT('확인 필요한 발언 검토'),callback:()=>new ReviewModal(this.app,this).open()});
    this.removeCommand?.('ai-summary');this.addCommand({id:'ai-summary',name:i18nT('AI 요약·할 일·일정 정리'),callback:()=>new AIControlsModal(this.app,this).open()});
    this.removeCommand?.('refine-speakers');this.addCommand({id:'refine-speakers',name:i18nT('현재 회의 종료 후 화자 재분석'),callback:()=>{void this.guard(()=>this.reanalyseSpeakers());}});
    this.removeCommand?.('diagnostics');this.addCommand({id:'diagnostics',name:i18nT('현재 회의 진단 내보내기'),callback:()=>{void this.guard(()=>this.exportDiagnostics(),'diagnostics');}});
    this.removeCommand?.('error-log');this.addCommand({id:'error-log',name:i18nT('오류 로그 보기'),callback:()=>{void this.guard(()=>this.openErrorLog(),'error-log');}});
    this.removeCommand?.('restore-deleted-note');this.addCommand({id:'restore-deleted-note',name:i18nT('삭제된 회의록 복원'),callback:()=>{void this.guard(()=>this.restoreDeletedMeetingNote(),'restore-note');}});
  }
  async setLocale(locale:Locale){applyLocale(locale);const active=getLocale();this.settings.locale=active;this.settings.aiPresets=localizeBuiltInPresets(this.settings.aiPresets,active);await this.saveData(this.settings);this.registerLocalizedCommands();this.ribbonIcon?.setAttr('aria-label',i18nT('로컬 회의록'));this.refresh(true);}
  async setAISkill(id:AISkillId,enabled:boolean){
    if(!AI_SKILL_IDS.includes(id)||typeof enabled!=='boolean')throw new Error(i18nT('알 수 없는 AI 스킬 설정입니다.'));
    const work=this.aiSkillWrites.then(async()=>{if(this.summaryBusy)throw new Error(i18nT('AI 정리가 끝난 뒤 스킬 설정을 변경하세요.'));const previous=normalizeAISkills(this.settings.aiSkills),next={...previous,[id]:enabled};this.settings.aiSkills=next;try{await this.saveAISettings();}catch(error){if(this.settings.aiSkills===next)this.settings.aiSkills=previous;throw error;}});this.aiSkillWrites=work.catch(()=>{});await work;
  }
  async syncMeetingToActiveFile():Promise<boolean>{
    if(this.bridge||this.summaryBusy||this.transitioning||!this.registry)return false;
    const active=this.app?.workspace?.getActiveFile?.();
    if(!(active instanceof TFile)||active.extension!=='md')return false;
    const match=this.registry.findByNote(active.path);
    if(!match||this.meeting?.id===match.id)return false;
    if(this.persistTimer){window.clearTimeout(this.persistTimer);this.persistTimer=undefined;const pending=this.meeting;if(pending)this.writes=this.writes.then(()=>this.saveMeeting(pending)).catch(e=>this.showError(e,'editor-save'));}
    await this.writes;
    if(this.bridge||this.summaryBusy||this.transitioning)return false;
    const currentActive=this.app?.workspace?.getActiveFile?.();
    if(!(currentActive instanceof TFile)||currentActive.path!==active.path)return false;
    const directory=await this.registry.directory(match.id);
    const loaded=JSON.parse(await readFile(join(directory,'meeting.json'),'utf8')) as Meeting;
    loaded.directory=directory;
    loaded.note=this.registry.resolveNote(loaded.id,loaded.note);
    if(loaded.aiSummary)loaded.aiSummary.note=this.registry.resolveNote(loaded.id,loaded.aiSummary.note);
    if(this.bridge||this.summaryBusy||this.transitioning)return false;
    this.meeting=loaded;
    this.editors?.refreshWriting(loaded.note);
    this.settings.lastSession=directory;
    await this.saveData(this.settings);
    await this.registerSummaryAudio(loaded);
    this.refresh();
    return true;
  }
  summaryTarget():SummaryTargetInfo{
    const sessionReady=(m:Meeting)=>m.diarizationEnabled===false?(!m.presentation||m.presentation==='document'):(Boolean(m.speakerPassId)&&(!m.presentation||m.presentation==='document'));
    const sessionReason=(m:Meeting)=>m.diarizationEnabled===false?i18nT('전사가 본문에 확정된 뒤 정리할 수 있습니다.'):i18nT('회의 종료 후 화자 구분이 완료된 뒤 정리할 수 있습니다.');
    if(this.bridge&&this.meeting){
      const exists=this.app?.vault?.getAbstractFileByPath(this.meeting.note) instanceof TFile;
      return {kind:'session-source',title:basename(this.meeting.note,'.md'),path:this.meeting.note,exists,sessionId:this.meeting.id,recordingActive:true,readyForSummary:false,reason:i18nT('녹음이 끝난 뒤 정리할 수 있습니다.')};
    }
    const active=this.app?.workspace?.getActiveFile?.();
    if(active instanceof TFile&&active.extension==='md'){
      const match=this.registry?.findByNote(active.path);
      if(match&&this.meeting?.id===match.id){
        const exists=this.app?.vault?.getAbstractFileByPath(this.meeting.note) instanceof TFile;
        const ready=sessionReady(this.meeting);
        return {kind:match.role==='summary'?'session-summary':'session-source',title:basename(this.meeting.note,'.md'),path:this.meeting.note,exists,activePath:active.path,sessionId:this.meeting.id,readyForSummary:exists&&ready,reason:exists&&!ready?sessionReason(this.meeting):undefined};
      }
      return {kind:'active-note',title:active.basename,path:active.path,exists:true,activePath:active.path,readyForSummary:true};
    }
    if(this.meeting){
      const exists=this.app?.vault?.getAbstractFileByPath(this.meeting.note) instanceof TFile;
      const ready=sessionReady(this.meeting);
      return {kind:'fallback-session',title:basename(this.meeting.note,'.md'),path:this.meeting.note,exists,sessionId:this.meeting.id,readyForSummary:exists&&ready,reason:exists&&!ready?sessionReason(this.meeting):undefined};
    }
    return {kind:'none',title:'',path:'',exists:false,readyForSummary:false};
  }
  async prepareSummaryTarget():Promise<SummaryTargetInfo>{await this.syncMeetingToActiveFile().catch(()=>false);return this.summaryTarget();}
  async openNotePath(path:string){const file=this.app.vault.getAbstractFileByPath(path);if(!(file instanceof TFile))throw new Error(i18nT('노트를 찾을 수 없습니다: ')+path);await this.app.workspace.getLeaf(false).openFile(file);}
  async restoreDeletedMeetingNote(targetMeeting=this.meeting){
    await this.reviewWrite(async()=>{
      const m=targetMeeting??this.meeting;
      if(!m)throw new Error(i18nT('복원할 회의 세션이 없습니다.'));
      if(this.bridge&&this.meeting?.id===m.id||this.summaryBusy||this.transitioning)throw new Error(i18nT('진행 중인 녹음과 처리가 끝난 뒤 회의록을 복원하세요.'));
      if(this.postprocessQueue.isSessionQueued(m.id))throw new Error(i18nT('이 회의의 백그라운드 후처리가 끝난 뒤 복원하세요.'));
      const notePath=normalizePath(m.note);
      const existing=this.app.vault.getAbstractFileByPath(notePath);
      if(existing instanceof TFile){
        await this.app.workspace.getLeaf(false).openFile(existing);
        new Notice(i18nT('회의록 파일이 이미 존재해 열었습니다.'));
        return;
      }
      if(existing)throw new Error(i18nTf`복원 경로에 폴더가 있습니다: ${notePath}`);
      const folder=dirname(notePath);
      if(folder&&folder!=='.'){
        let cur='';
        for(const part of folder.split('/')){
          cur=cur?`${cur}/${part}`:part;
          const entry=this.app.vault.getAbstractFileByPath(cur);
          if(entry instanceof TFile)throw new Error(i18nTf`폴더 위치에 같은 이름의 파일이 있습니다: ${cur}`);
          if(!entry)await this.app.vault.createFolder(cur);
        }
      }
      const header=meetingNoteHeader({started:m.started,folder:folder&&folder!=='.'?folder:i18nT('회의록'),metadata:{speakerCount:m.speakerCount??0,speakerCountMode:m.speakerCountMode??'maximum',audio:'microphone'}},this.settings.locale);
      const restored=buildRestoredMeetingNote(m,header,this.settings.showTime);
      const created=await this.app.vault.create(notePath,restored.text);
      m.rendered=restored.rendered;
      m.anchors=restored.anchors;
      m.noteSnapshot=restored.text;
      m.presentation='document';
      delete m.previewCommit;
      this.editors.clearPreview(notePath);
      await this.saveMeeting(m);
      if(this.meeting?.id===m.id){this.error='';this.state=i18nT('회의록 복원 완료');}
      this.refresh(true);
      await this.app.workspace.getLeaf(false).openFile(created);
      new Notice(i18nTf`삭제된 회의록을 복원했습니다: ${notePath}`,8000);
    });
  }
  meetingPresetMode():AIPresetMode|undefined{const target=this.summaryTarget();return target.kind==='active-note'?this.standalonePresetModes.get(target.path):this.meeting?.aiPresetMode;}
  effectivePresetMode(meeting=this.meeting):AIPresetMode{
    const raw=meeting?.aiPresetMode??this.settings.aiPresetMode;
    if(!raw||raw==='auto')return 'auto';
    return this.settings.aiPresets.some(p=>p.id===raw)?raw:'auto';
  }
  async saveAIPresets(presets:SummaryPreset[]){
    const work=this.aiSkillWrites.then(async()=>{
      if(this.summaryBusy)throw new Error(i18nT('AI 정리가 끝난 뒤 템플릿 설정을 변경하세요.'));
      const previousPresets=normalizeAIPresets(this.settings.aiPresets,this.settings.locale),previousMode=this.settings.aiPresetMode;
      const nextPresets=normalizeAIPresets(presets,this.settings.locale);
      const nextMode=previousMode==='auto'||nextPresets.some(p=>p.id===previousMode)?previousMode:'auto';
      this.settings.aiPresets=nextPresets;this.settings.aiPresetMode=nextMode;
      try{await this.saveAISettings();}catch(error){if(this.settings.aiPresets===nextPresets){this.settings.aiPresets=previousPresets;this.settings.aiPresetMode=previousMode;}throw error;}
    });this.aiSkillWrites=work.catch(()=>{});await work;
  }
  async setAIPresetMode(mode:AIPresetMode){
    const cleaned=typeof mode==='string'?mode.trim():'';
    if(!cleaned)throw new Error(i18nT('알 수 없는 AI 템플릿 설정입니다.'));
    const work=this.aiSkillWrites.then(async()=>{
      if(this.summaryBusy)throw new Error(i18nT('AI 정리가 끝난 뒤 템플릿 설정을 변경하세요.'));
      if(cleaned!=='auto'&&!this.settings.aiPresets.some(p=>p.id===cleaned))throw new Error(i18nT('알 수 없는 AI 템플릿 설정입니다.'));
      const previous=this.settings.aiPresetMode;this.settings.aiPresetMode=cleaned;
      try{await this.saveAISettings();}catch(error){if(this.settings.aiPresetMode===cleaned)this.settings.aiPresetMode=previous;throw error;}
    });this.aiSkillWrites=work.catch(()=>{});await work;
  }
  async setMeetingPresetMode(mode?:AIPresetMode){
    const cleaned=mode===undefined?undefined:(typeof mode==='string'?mode.trim():'');
    if(cleaned!==undefined&&!cleaned)throw new Error(i18nT('알 수 없는 AI 템플릿 설정입니다.'));
    const work=this.aiSkillWrites.then(async()=>{
      if(this.summaryBusy)throw new Error(i18nT('AI 정리가 끝난 뒤 템플릿 설정을 변경하세요.'));
      if(cleaned!==undefined&&cleaned!=='auto'&&!this.settings.aiPresets.some(p=>p.id===cleaned))throw new Error(i18nT('알 수 없는 AI 템플릿 설정입니다.'));
      const target=this.summaryTarget();
      if(target.kind==='active-note'){if(cleaned===undefined)this.standalonePresetModes.delete(target.path);else this.standalonePresetModes.set(target.path,cleaned);return;}
      const m=this.meeting;if(!m)throw new Error(i18nT('회의를 먼저 선택하세요.'));
      const previous=m.aiPresetMode;
      if(cleaned===undefined)delete m.aiPresetMode;else m.aiPresetMode=cleaned;
      try{await this.saveMeeting(m);}catch(error){if(previous===undefined)delete m.aiPresetMode;else m.aiPresetMode=previous;throw error;}
    });this.aiSkillWrites=work.catch(()=>{});await work;
  }
  async resetBuiltInPreset(id:string){
    if(!DEFAULT_AI_PRESETS.some(p=>p.id===id))throw new Error(i18nT('기본 제공 템플릿이 아닙니다.'));
    const work=this.aiSkillWrites.then(async()=>{
      if(this.summaryBusy)throw new Error(i18nT('AI 정리가 끝난 뒤 템플릿 설정을 변경하세요.'));
      const previous=normalizeAIPresets(this.settings.aiPresets,this.settings.locale),next=resetBuiltInPresetList(previous,id,this.settings.locale);
      this.settings.aiPresets=next;
      try{await this.saveAISettings();}catch(error){if(this.settings.aiPresets===next)this.settings.aiPresets=previous;throw error;}
    });this.aiSkillWrites=work.catch(()=>{});await work;
  }
  private summaryFile(directory:string,sourceHash:string,model:string){return join(directory,`ai-summary-${sourceHash}-${createHash('sha256').update(model).digest('hex').slice(0,8)}.json`);}
  private termsFile(directory:string,sourceHash:string,model:string){return join(directory,`ai-terms-${sourceHash}-${createHash('sha256').update(model).digest('hex').slice(0,8)}.json`);}
  private reviews(){const m=this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));if(this.reviewDirectory!==m.directory){this.reviewDirectory=m.directory;this.reviewStore=new SummaryReviewStore(m.directory);}return this.reviewStore!;}
  async reviewItems(){const result=await this.currentSummary();return result?this.reviews().list(result):[];}
  async updateReview(id:string,edited:ReviewItem['edited'],status:ReviewItem['status']){await this.reviews().update(id,item=>{if(item.calendar?.state==='saving')throw new Error(i18nT('일정 저장이 진행 중입니다.'));item.edited=edited;item.status=status;});}
  async saveTermCandidate(item:ReviewItem,canonical:string,scope:'meeting'|'project'|'vault'|'personal'){
    if(item.kind!=='term'||!canonical.trim())throw new Error(i18nT('용어를 확인해 주세요.'));
    const store=this.reviews(),meetingId=this.meeting?.id,dict=this.dictionary(),project=this.settings.dictionaryProject;
    const scopeId=scope==='meeting'?meetingId:scope==='project'?project:scope==='vault'?dict.vaultId:scope==='personal'?'shared':undefined;
    if(!scopeId)throw new Error(i18nT('사전 적용 범위를 먼저 선택하세요.'));
    const clean=canonical.normalize('NFC').trim(),candidate=item.edited as import('./ai-summary').MeetingTerm;
    const data=await dict.request({type:'list'});
    const prior=data.terms.find(t=>t.canonical.normalize('NFC').toLocaleLowerCase()===clean.toLocaleLowerCase()&&t.scope.kind===scope&&t.scope.id===scopeId);
    const termId=prior?.id??'ai_'+createHash('sha256').update(JSON.stringify([scope,scopeId,clean.toLocaleLowerCase()])).digest('hex').slice(0,48);
    if(!prior)await dict.request({type:'save',term:{id:termId,canonical:clean,category:candidate.category,scope:{kind:scope,id:scopeId},pronunciations:[],observedErrors:[],contextTags:[],recognitionHint:false,postprocess:'hint',confirmedByUser:true,enabled:true}});
    await store.update(item.id,i=>{i.edited={...candidate,canonicalCandidate:clean};i.dictionaryTermId=termId;i.dictionaryScope={kind:scope,id:scopeId};i.dictionaryEnabled=prior?.enabled??true;i.status='accepted';});
    // The dictionary write and receipt have succeeded even if propagation fails.
    try{await this.dictionaryChanged();}catch{new Notice(i18nT('사전에 저장됐습니다. 적용 상태 갱신은 회의 사전에서 다시 시도해 주세요.'),10000);}

  }
  async addReviewedTask(item:ReviewItem){
    const meeting=this.meeting;if(!meeting||item.kind!=='task')throw new Error(i18nT('회의와 할 일을 확인하세요.'));const store=this.reviews();
    const task=item.edited as import('./ai-summary').MeetingTask,clean=(s:string)=>s.replace(/[\r\n]+/g,' ').replace(/\\/g,'\\\\').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/([[\]!])/g,'\\$1');
    if(!task.title.trim())throw new Error(i18nT('할 일을 입력하세요.'));
    const line=`\n- [ ] ${clean(task.title.trim())}${task.assignee?i18nT(' · 담당: ')+clean(task.assignee):''}${task.due?i18nT(' · 기한: ')+clean(task.due):''}\n`;
    await store.update(item.id,i=>{if(i.noteWrite)throw new Error(i18nT('이미 처리했거나 기록 결과를 확인해야 합니다.'));i.noteWrite={state:'saving',path:meeting.note};});
    try{await this.reviewWrite(async()=>{if(this.meeting?.id!==meeting.id)throw new Error(i18nT('회의가 변경됐습니다.'));const file=this.app.vault.getAbstractFileByPath(meeting.note);if(!(file instanceof TFile))throw new Error(i18nT('회의 노트를 찾을 수 없습니다.'));if(!await this.editors.ready(meeting.note))throw new Error(i18nT('편집기가 종료됐습니다.'));if(this.meeting?.id!==meeting.id)throw new Error(i18nT('회의가 변경됐습니다.'));
      const view=this.editors.find(meeting.note);if(view){view.dispatch({changes:{from:view.state.doc.length,insert:line}});await this.saveMeeting();}
      else{let opened=false;await this.app.vault.process(file,text=>{if(this.editors.find(meeting.note)){opened=true;return text;}return text+line;});if(opened)throw new Error(i18nT('노트가 열렸습니다. 기록 결과를 확인해 주세요.'));}
    });
      await store.update(item.id,i=>{i.noteWrite={state:'saved',path:meeting.note};i.status='accepted';});
    }catch(e){await store.update(item.id,i=>{if(i.noteWrite)i.noteWrite.state='unknown';}).catch(()=>{});throw new Error(i18nT('할 일 기록 결과를 확인해 주세요. ')+String(e));}
  }
  async currentSummary():Promise<SummaryResult|null>{const m=this.meeting;if(!m?.aiSummary)return null;try{const result=JSON.parse(await readFile(this.summaryFile(m.directory,m.aiSummary.sourceHash,m.aiSummary.model),'utf8')) as SummaryResult;result.value.events=normalizeEvents(result.value.events,m.started);if(result.value.terms===undefined){try{const extra=jsonObject(await readFile(this.termsFile(m.directory,result.sourceHash,result.model),'utf8'));if(extra.sourceHash===result.sourceHash&&extra.model===result.model&&Array.isArray(extra.terms))result.value.terms=validateSummary({...result.value,terms:extra.terms},new Set(m.segments.map(s=>s.id))).terms;}catch{/* Missing optional metadata is handled by the caller. */}}return result;}catch{return null;}}
  async extractTerms(){const m=this.meeting,result=await this.currentSummary();if(!m||!result)throw new Error(i18nT('저장된 정리 결과가 없습니다.'));if(this.summaryBusy||this.bridge)throw new Error(i18nT('진행 중인 작업이 끝난 뒤 다시 시도하세요.'));if(result.value.terms!==undefined)throw new Error(i18nT('이미 용어 후보가 있습니다.'));if(await this.summaryChanged())throw new Error(i18nT('원문 또는 AI 스킬 설정이 변경됐습니다. 먼저 최신 내용으로 다시 정리하세요.'));
    this.summaryBusy=true;this.state=i18nT('용어 후보 추출 중');this.refresh(true);
    try{
      const input=await this.currentInput();
      let generated:SummaryResult;
      if(this.settings.aiProvider==='local'){
        const baseUrl=normalizeLocalLlmUrl(this.settings.localLlmUrl);
        let localModel=this.settings.localLlmModel.trim();
        if(!localModel&&result.model.startsWith('local:'))localModel=stripLocalModelPrefix(result.model);
        if(!localModel){const models=await fetchLocalLlmModels(baseUrl);if(!models.length)throw new Error(i18nT('로컬 LLM 모델을 찾지 못했습니다.'));localModel=models[0]!.id;}
        generated=await requestLocalSummary(input,baseUrl,localModel);
      }else{
        const priorOpenAI=!result.model.startsWith('local:')?result.model:'';
        let openAIModel=this.settings.aiModel||priorOpenAI;
        const models=await this.auth.models();if(!models.length)throw new Error(i18nT('사용 가능한 ChatGPT 모델이 없습니다.'));
        if(!models.some(x=>x.id===openAIModel))openAIModel=models[0]!.id;
        generated=await requestSummary(input,openAIModel,await this.auth.access());
      }
      if(generated.value.terms===undefined)throw new Error(i18nT('용어 후보를 받지 못했습니다.'));
      const target=this.termsFile(m.directory,result.sourceHash,result.model);
      await writeFile(target+'.tmp',JSON.stringify({sourceHash:result.sourceHash,model:result.model,terms:generated.value.terms},null,2),{mode:0o600});
      await rename(target+'.tmp',target);
      this.state=i18nT('용어 후보 추출 완료');
    }catch(e){this.state=i18nT('용어 후보 추출 중단');throw e;}finally{this.summaryBusy=false;this.refresh(true);}
  }
  async openTimedNotes(){
    const m=this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));const file=this.app.vault.getAbstractFileByPath(m.note);if(!(file instanceof TFile))return;
    const doc=this.editors.find(m.note)?.state.doc.toString()??await this.app.vault.read(file),modal=new Modal(this.app);modal.setTitle(i18nT('필기 시점과 주변 발언'));
    modal.contentEl.createEl('p',{text:i18nT('필기 시각 전후 10초의 발언입니다. 입력 시점은 발언과의 관련성이나 사실 여부를 보장하지 않습니다.'),cls:'lm-hint'});
    const notes=timedNotes(m,doc);if(!notes.length)modal.contentEl.createEl('p',{text:i18nT('녹음 중 기록한 필기 시점이 없습니다. 새 회의부터 입력 시점을 기록합니다.')});
    for(const note of notes){const card=modal.contentEl.createEl('details');card.createEl('summary',{text:`${timestamp(note.start)} · ${note.text.slice(0,80)}`});card.createEl('p',{text:note.text});card.createEl('p',{text:i18nTf`시간 오차 추정 ±${Math.ceil(note.uncertaintyMs/1000)}초`,cls:'lm-hint'});for(const id of note.nearbySpeech){const s=m.segments.find(s=>s.id===id)!;const overlap=note.overlappingSpeech.includes(id);card.createEl('p',{cls:overlap?'lm-timed-writing':'',text:(overlap?i18nT('필기 중 발언')+' · ':'')+`${timestamp(s.start)} ${m.speakers[s.speaker]??s.speaker}: ${s.text}`});}const start=Math.max(0,note.start-10000),end=Math.min(Number(this.diagnostics.samples||0)/Number(this.diagnostics.sampleRate||16000)*1000||Math.max(...m.segments.map(s=>s.end),note.end),note.end+10000);if(end>start)card.createEl('button',{text:i18nT('주변 녹음 듣기')}).addEventListener('click',()=>{void this.summaryAudio?.play(m.id,{start,end,label:`${timestamp(start)}–${timestamp(end)}`,from:0,to:0});});}
    modal.open();
  }
  private allowsLegacySummary(m:Meeting){return m.aiPresetMode===undefined&&this.settings.aiPresetMode==='auto';}
  private legacySummaryInput(m:Meeting,doc:string){return summaryInput(m,doc,this.settings.aiSkills,undefined,this.settings.locale);}
  private async currentInputWithDoc(){const m=this.meeting;if(!m)throw new Error(i18nT('회의가 없습니다.'));const file=this.app.vault.getAbstractFileByPath(m.note);if(!(file instanceof TFile))throw new Error(i18nTf`회의 노트를 찾을 수 없습니다: ${m.note}`);const doc=this.editors.find(m.note)?.state.doc.toString()??await this.app.vault.read(file);return {doc,input:summaryInput(m,doc,this.settings.aiSkills,presetProfile(this.settings.aiPresets,this.effectivePresetMode(m)),this.settings.locale)};}
  private async currentInput(){return (await this.currentInputWithDoc()).input;}
  async summaryChanged(){const m=this.meeting;if(!m?.aiSummary)return false;if(m.aiSummary.stale)return true;const {doc,input}=await this.currentInputWithDoc();if(m.aiSummary.sourceHash===input.sourceHash)return false;return !(this.allowsLegacySummary(m)&&m.aiSummary.sourceHash===this.legacySummaryInput(m,doc).sourceHash);}
  async reviewRanges(item:ReviewItem){const input=await this.currentInput();return playbackRanges(evidenceRanges(item.edited.evidence,input)).map(r=>r.label);}
  async playReviewRange(item:ReviewItem,index:number){const m=this.meeting;if(!m||!this.summaryAudio)throw new Error(i18nT('회의 녹음을 찾을 수 없습니다.'));const input=await this.currentInput(),range=playbackRanges(evidenceRanges(item.edited.evidence,input))[index];if(!range)throw new Error(i18nT('녹음 구간을 찾을 수 없습니다.'));await this.summaryAudio.play(m.id,range);}
  private summaryDirectory(m:Meeting){if(m.filesInMeetingFolder)return dirname(m.note);const value=this.settings.summaryFolder.trim();if(!value)return dirname(m.note);if(value.startsWith('/')||value.split('/').some(part=>part==='..'))throw new Error(i18nT('정리 저장 폴더는 Vault 내부의 상대 경로로 지정하세요.'));const folder=normalizePath(value),entry=this.app.vault.getAbstractFileByPath(folder);if(!(entry instanceof TFolder))throw new Error(i18nT('정리 저장 폴더가 없습니다. Obsidian에서 폴더를 만들거나 설정을 확인하세요.'));return folder;}
  async refreshSummaryLayout(){const m=this.meeting;if(!m?.aiSummary)throw new Error(i18nT('저장된 정리 노트가 없습니다.'));const file=this.app.vault.getAbstractFileByPath(m.aiSummary.note);if(!(file instanceof TFile))throw new Error(i18nT('기존 정리 노트를 찾을 수 없습니다.'));if(!await this.editors.ready(file.path))throw new Error(i18nT('편집을 마친 뒤 다시 시도하세요.'));const doc=this.editors.find(file.path)?.state.doc.toString()??await this.app.vault.read(file),formatted=hoverRecordingRanges(wrapExistingRecordingRanges(doc));const base=normalizePath(join(this.summaryDirectory(m),i18nTf`${basename(m.note,'.md')} - 회의 정리 (문장 재생).md`));let note=base,n=2;while(this.app.vault.getAbstractFileByPath(note))note=base.replace(/\.md$/,` ${n++}.md`);await this.app.vault.create(note,formatted);m.aiSummary={...m.aiSummary,note};await this.saveMeeting();await this.openSummary();}

  async createReviewedSummary(){const m=this.meeting,result=await this.currentSummary();if(!m||!result||!m.aiSummary)throw new Error(i18nT('저장된 정리 결과가 없습니다.'));const input=await this.currentInput(),items=await this.reviewItems();const visible=(kind:ReviewItem['kind'])=>items.filter(i=>i.kind===kind&&i.status!=='excluded').map(i=>i.edited);
    const value={...result.value,decisions:visible('decision') as typeof result.value.decisions,tasks:visible('task') as typeof result.value.tasks,events:visible('event') as typeof result.value.events,openQuestions:visible('question') as typeof result.value.openQuestions};
    const base=normalizePath(join(this.summaryDirectory(m),i18nTf`${basename(m.note,'.md')} - 회의 정리 (검토).md`));let note=base,n=2;while(this.app.vault.getAbstractFileByPath(note))note=base.replace(/\.md$/,` ${n++}.md`);const stale=await this.summaryChanged();await this.app.vault.create(note,summaryMarkdown({...result,value},input,m.note,stale));m.aiSummary={...m.aiSummary,note,stale};await this.saveMeeting();await this.openSummary();}
  async openSummary(){const path=this.meeting?.aiSummary?.note,file=path?this.app.vault.getAbstractFileByPath(path):null;if(!(file instanceof TFile))throw new Error(i18nT('생성된 정리 노트가 없습니다.'));await this.app.workspace.getLeaf(false).openFile(file);}
  async openCalendarDraft(event:MeetingEvent){const raw=createHash('sha256').update(JSON.stringify([this.meeting?.id,this.meeting?.aiSummary?.sourceHash,event])).digest('hex').slice(0,32),uid=raw.slice(0,8)+'-'+raw.slice(8,12)+'-'+raw.slice(12,16)+'-'+raw.slice(16,20)+'-'+raw.slice(20);await openCalendarCandidate(this.app,this.supportFile('native/calendar-bridge'),this.settings.calendarId,{...event,uid},undefined,this.localeDirectory());}
  async openReviewedCalendar(item:ReviewItem,allowSimilar=false){
    if(item.kind!=='event')throw new Error(i18nT('일정 후보가 아닙니다.'));
    const current=(await this.reviewItems()).find(i=>i.id===item.id);if(!current)throw new Error(i18nT('일정 후보를 찾을 수 없습니다.'));
    if(current.calendar)throw new Error(current.calendar.state==='saved'?i18nT('이미 Mac 캘린더에 저장했습니다. 캘린더에서 확인하세요.'):i18nT('이전 저장 결과를 확인하지 못했습니다. Mac 캘린더를 먼저 확인하세요.'));
    if(current.similarSaved&&!allowSimilar)throw new Error(i18nT('이름이 같은 저장된 일정이 있습니다. 다른 일정인지 확인해 주세요.'));
    const store=this.reviews(),event=current.edited as MeetingEvent;
    await openCalendarCandidate(this.app,this.supportFile('native/calendar-bridge'),this.settings.calendarId,{...event,uid:item.id},{
      beforeSave:async calendarId=>{await store.update(item.id,i=>{if(i.calendar)throw new Error(i18nT('저장 결과를 먼저 확인하세요.'));i.calendar={state:'saving',uid:i.id,calendarId};});},
      onSaved:async (saved,values)=>{if(!saved.eventId||!saved.calendarId||saved.uid!==item.id)throw new Error(i18nT('저장된 일정의 식별자를 확인하지 못했습니다.'));await store.update(item.id,i=>{i.calendar={state:'saved',uid:i.id,eventId:saved.eventId,calendarId:saved.calendarId};i.edited={...(i.edited as MeetingEvent),title:values.title,start:values.start,end:values.end,date:meetingDay(values.start),endDate:meetingDay(values.allDay?new Date(Date.parse(values.end)-1).toISOString():values.end),allDay:values.allDay};i.status='accepted';});},
      onFailure:async()=>{await store.update(item.id,i=>{if(i.calendar)i.calendar.state='unknown';});}
    },this.localeDirectory());
  }
  async clearUncertainCalendar(item:ReviewItem){await this.reviews().update(item.id,i=>{if(!i.calendar||i.calendar.state==='saved')throw new Error(i18nT('다시 시도할 일정이 아닙니다.'));delete i.calendar;});}
  async clearUncertainTask(item:ReviewItem){await this.reviews().update(item.id,i=>{if(!i.noteWrite||i.noteWrite.state==='saved')throw new Error(i18nT('다시 시도할 할 일이 아닙니다.'));delete i.noteWrite;});}
  get isAIProcessing(){return this.summaryBusy;}
  get aiProgressText(){return this.summaryBusy?(this.state||i18nT('AI 문서 정리 중…')):'';}
  onAIProgress(cb:()=>void){this.aiProgressListeners.add(cb);return ()=>{this.aiProgressListeners.delete(cb);};}
  async testAIConnection(){
    if(this.summaryBusy)throw new Error(i18nT('AI 정리가 끝난 뒤 연결을 테스트해 주세요.'));
    if(this.settings.aiProvider==='local'){
      const baseUrl=normalizeLocalLlmUrl(this.settings.localLlmUrl);
      let model=this.settings.localLlmModel.trim();
      if(!model){
        const models=await fetchLocalLlmModels(baseUrl);
        if(!models.length)throw new Error(i18nT('로컬 LLM 서버에서 사용 가능한 모델을 찾지 못했습니다. 모델을 먼저 내려받거나 모델 이름을 입력하세요.'));
        model=models[0]!.id;this.settings.localLlmModel=model;await this.saveAISettings();
      }
      const result=await requestLocalSummary({skills:aiSkillProfile(this.settings.aiSkills,this.settings.locale),sourceHash:'local-connection-test-v1',started:'2026-10-27T00:00:00Z',document:i18nT('내일 검토회의를 진행하기로 했습니다. 담당자는 민수이며 결과 문서를 공유합니다.'),sources:[],locale:this.settings.locale},baseUrl,model);
      const dates=result.value.events.map(e=>e.date).filter((d):d is string=>!!d);
      const path=join(this.root(),'.local-meeting-quality','local-llm-connection-test.json');
      await mkdir(dirname(path),{recursive:true});
      await writeFile(path,JSON.stringify({tested:new Date().toISOString(),endpoint:baseUrl,model,passed:true,dates},null,2));
      new Notice(i18nTf`로컬 LLM 연결 및 요약 형식을 확인했습니다 (${model}).`,10000);
      return;
    }
    const models=await this.auth.models();if(!models.length)throw new Error(i18nT('사용 가능한 모델이 없습니다.'));const model=models.some(m=>m.id===this.settings.aiModel)?this.settings.aiModel:models[0]!.id;const result=await requestSummary({skills:aiSkillProfile(this.settings.aiSkills,this.settings.locale),sourceHash:'connection-test-v3',started:'2026-10-27T00:00:00Z',document:i18nT('내일 검토회의, 모레 현장점검, 다음 주 월요일 결과 공유 회의를 합니다. 세 일정 모두 시각은 미정입니다.'),sources:[],locale:this.settings.locale},model,await this.auth.access());const dates=result.value.events.map(e=>e.date);if(!['2026-10-28','2026-10-29','2026-11-02'].every(d=>dates.includes(d)))throw new Error(i18nT('연결됐지만 상대 날짜 결과를 확인하지 못했습니다.'));const path=join(this.root(),'.local-meeting-quality','openai-connection-test.json');await mkdir(dirname(path),{recursive:true});await writeFile(path,JSON.stringify({tested:new Date().toISOString(),model,passed:true,dates},null,2));new Notice(i18nT('OpenAI 연결·요약 형식·상대 날짜 변환을 확인했습니다.'),10000);
  }

  async generateSummary(automatic=false){
    if(!automatic){
      await this.syncMeetingToActiveFile().catch(()=>false);
      const target=this.summaryTarget();
      if(target.kind==='active-note'){await this.generateSummaryForStandaloneNote(target.path);return;}
    }
    const m=this.meeting;
    if(!m||this.bridge&&m.id===this.meeting?.id){if(automatic)return;throw new Error(i18nT('회의 종료 후 화자 구분이 완료된 뒤 정리할 수 있습니다.'));}
    await this.generateSummaryFor(m,automatic);
    await this.cleanupRecordingAfterProcessing(m).catch(error=>this.logError('recording-auto-delete',error,{sessionId:m.id},'warn'));
  }
  private async generateSummaryForStandaloneNote(notePath:string){
    await this.aiSkillWrites;
    if(this.summaryBusy)throw new Error(i18nT('AI 정리가 진행 중입니다.'));
    if(this.bridge)throw new Error(i18nT('녹음이 끝난 뒤 문서를 정리할 수 있습니다.'));
    const file=this.app.vault.getAbstractFileByPath(notePath);
    if(!(file instanceof TFile))throw new Error(i18nTf`정리할 문서를 찾을 수 없습니다: ${notePath}`);
    if(!await this.editors.ready(file.path))throw new Error(i18nT('편집기가 종료되어 정리를 보류했습니다.'));
    const doc=this.editors.find(file.path)?.state.doc.toString()??await this.app.vault.read(file);
    if(!doc.trim())throw new Error(i18nT('정리할 문서 내용이 비어 있습니다.'));
    this.summaryBusy=true;this.error='';this.state=i18nTf`문서 정리 준비 (${file.basename})`;this.refresh(true);
    try{
      const rawMode=this.standalonePresetModes.get(file.path)??this.settings.aiPresetMode;
      const mode=!rawMode||rawMode==='auto'?'auto':(this.settings.aiPresets.some(p=>p.id===rawMode)?rawMode:'auto');
      const profile=presetProfile(this.settings.aiPresets,mode),effective=resolveEffectivePreset(this.settings.aiPresets,mode);
      const started=new Date(file.stat.ctime||Date.now()).toISOString();
      const input=standaloneSummaryInput(doc,started,this.settings.aiSkills,profile,this.settings.locale);
      const resolveStage1=async(routeFn:()=>Promise<{presetId:string;reason:string}>)=>{
        if(effective.mode==='auto'&&effective.catalog.length>1){
          this.state=i18nT('AI 템플릿 판별 중');this.refresh();
          const decision=await routeFn();
          const chosen=(effective.catalog.some(entry=>entry.id===decision.presetId)?this.settings.aiPresets.find(p=>p.id===decision.presetId):undefined)??effective.fallback;
          const meta:PresetSelectionMeta={id:chosen.id,title:chosen.title,mode:'auto',reason:decision.reason,hash:presetContentHash(chosen)};
          return {preset:chosen,meta};
        }
        const chosen=effective.preset??effective.fallback;
        const meta:PresetSelectionMeta={id:chosen.id,title:chosen.title,mode:effective.mode,hash:presetContentHash(chosen)};
        return {preset:chosen,meta};
      };
      let result:SummaryResult;
      if(this.settings.aiProvider==='local'){
        const baseUrl=normalizeLocalLlmUrl(this.settings.localLlmUrl);
        let localModel=this.settings.localLlmModel.trim();
        if(!localModel){
          const models=await fetchLocalLlmModels(baseUrl);
          if(!models.length)throw new Error(i18nT('로컬 LLM 모델을 찾지 못했습니다. AI 설정에서 주소와 모델을 확인하세요.'));
          localModel=models[0]!.id;this.settings.localLlmModel=localModel;await this.saveAISettings();
        }
        const {preset:selectedPreset,meta}=await resolveStage1(()=>requestLocalPresetRoute(input,effective.catalog,effective.fallback,baseUrl,localModel));
        this.state=i18nTf`로컬 LLM 문서 정리 중 (${selectedPreset.title})`;this.refresh();
        result=await requestLocalSummary(input,baseUrl,localModel,undefined,selectedPreset,meta);
      }else{
        const status=await this.auth.status();if(!status.planAllowed)throw new Error(i18nT('OpenAI 연결에서 로그인한 뒤 다시 시도하세요.'));
        const models=await this.auth.models();if(!models.length)throw new Error(i18nT('사용 가능한 ChatGPT 모델이 없습니다.'));
        let model=this.settings.aiModel;if(!models.some(x=>x.id===model)){model=models[0]!.id;this.settings.aiModel=model;await this.saveAISettings();}
        const token=await this.auth.access();
        const {preset:selectedPreset,meta}=await resolveStage1(()=>requestPresetRoute(input,effective.catalog,effective.fallback,model,token));
        this.state=i18nTf`OpenAI 문서 정리 중 (${selectedPreset.title})`;this.refresh();
        result=await requestSummary(input,model,token,undefined,selectedPreset,meta);
      }
      const dir=dirname(file.path);
      const base=normalizePath(dir==='.'?i18nTf`${file.basename} - 회의 정리.md`:join(dir,i18nTf`${file.basename} - 회의 정리.md`));
      let outPath=base,n=2;
      while(this.app.vault.getAbstractFileByPath(outPath))outPath=base.replace(/\.md$/,` ${n++}.md`);
      const created=await this.app.vault.create(outPath,summaryMarkdown(result,input,file.path,false));
      this.state=i18nT('문서 정리 완료');
      new Notice(i18nTf`정리 노트를 저장했습니다: ${outPath}`);
      await this.app.workspace.getLeaf(false).openFile(created);
    }catch(e){this.logError('standalone-summary',e,{notePath,provider:this.settings.aiProvider});this.state=i18nT('정리 중단');throw e;}finally{this.summaryBusy=false;this.refresh(true);}
  }
  private async generateSummaryFor(m:Meeting,automatic=false){
    await this.aiSkillWrites;
    if(this.summaryBusy){if(automatic)return;throw new Error(i18nT('AI 정리가 진행 중입니다.'));}
    const readyForSummary=m.diarizationEnabled===false?(!m.presentation||m.presentation==='document'):(Boolean(m.speakerPassId)&&(!m.presentation||m.presentation==='document'));
    if(!readyForSummary){if(automatic)return;throw new Error(m.diarizationEnabled===false?i18nT('전사가 본문에 확정된 뒤 정리할 수 있습니다.'):i18nT('회의 종료 후 화자 구분이 완료된 뒤 정리할 수 있습니다.'));}
    const isCurrent=()=>this.meeting?.id===m.id;
    const ledger=this.ledgerFor(m.directory);
    this.summaryBusy=true;if(isCurrent()){this.error='';this.state=i18nT('회의 정리 준비');}this.refresh(true);
    try{await this.writes;if(!await this.editors.ready(m.note))throw new Error(i18nT('편집기가 종료되어 정리를 보류했습니다.'));
      await ledger.lock(async()=>{
        const file=this.app.vault.getAbstractFileByPath(m.note);if(!(file instanceof TFile))throw new Error(i18nTf`회의 노트를 찾을 수 없습니다: ${m.note}`);
        const doc=this.editors.find(m.note)?.state.doc.toString()??await this.app.vault.read(file);if(m.noteSnapshot!==undefined)rebaseAnchors(m,m.noteSnapshot,doc);
        let reused=false;
        const mode=this.effectivePresetMode(m),profile=presetProfile(this.settings.aiPresets,mode),effective=resolveEffectivePreset(this.settings.aiPresets,mode);
        const input=summaryInput(m,doc,this.settings.aiSkills,profile,this.settings.locale),legacyInput=this.legacySummaryInput(m,doc);
        let model='',result:SummaryResult|undefined;
        const readCached=async(expectedHash:string)=>{const target=this.summaryFile(m.directory,expectedHash,model);if(!existsSync(target))return;const value=JSON.parse(await readFile(target,'utf8')) as SummaryResult;if(value.sourceHash!==expectedHash||value.model!==model)throw new Error(i18nT('저장된 AI 결과의 입력 버전이 다릅니다.'));validateSummary(value.value,new Set(input.sources.map(s=>s.id)));return value;};
        const cached=async()=>await readCached(input.sourceHash)??(this.allowsLegacySummary(m)?await readCached(legacyInput.sourceHash):undefined);
        const resolveStage1=async(routeFn:()=>Promise<{presetId:string;reason:string}>)=>{
          if(effective.mode==='auto'&&effective.catalog.length>1){
            if(isCurrent()){this.state=i18nT('AI 템플릿 판별 중');this.refresh();}
            const decision=await routeFn();
            const chosen=(effective.catalog.some(entry=>entry.id===decision.presetId)?this.settings.aiPresets.find(p=>p.id===decision.presetId):undefined)??effective.fallback;
            const meta:PresetSelectionMeta={id:chosen.id,title:chosen.title,mode:'auto',reason:decision.reason,hash:presetContentHash(chosen)};
            return {preset:chosen,meta};
          }
          const chosen=effective.preset??effective.fallback;
          const meta:PresetSelectionMeta={id:chosen.id,title:chosen.title,mode:effective.mode,hash:presetContentHash(chosen)};
          return {preset:chosen,meta};
        };
        if(this.settings.aiProvider==='local'){
          const baseUrl=normalizeLocalLlmUrl(this.settings.localLlmUrl);
          let localModel=this.settings.localLlmModel.trim();
          if(!localModel&&m.aiSummary?.model.startsWith('local:'))localModel=stripLocalModelPrefix(m.aiSummary.model);
          if(localModel){model=localModelCacheKey(localModel);result=await cached();reused=!!result;}
          if(!result){
            if(!localModel){
              const models=await fetchLocalLlmModels(baseUrl);
              if(!models.length){await ledger.mark('ai',{inputKey:stageKey([input.sourceHash,baseUrl]),status:'waiting_input',message:i18nT('로컬 LLM 모델 설정 필요')});throw new Error(i18nT('로컬 LLM 모델을 찾지 못했습니다. AI 설정에서 주소와 모델을 확인하세요.'));}
              localModel=models[0]!.id;this.settings.localLlmModel=localModel;await this.saveAISettings();
              model=localModelCacheKey(localModel);result=await cached();reused=!!result;
            }
            if(!result)result=await ledger.track('ai',[input.sourceHash,model],async()=>{
              const {preset:selectedPreset,meta}=await resolveStage1(()=>requestLocalPresetRoute(input,effective.catalog,effective.fallback,baseUrl,localModel));
              if(isCurrent()){this.state=i18nTf`로컬 LLM 회의 정리 중 (${selectedPreset.title})`;this.refresh();}
              const value=await requestLocalSummary(input,baseUrl,localModel,undefined,selectedPreset,meta),target=this.summaryFile(m.directory,input.sourceHash,model);
              await writeFile(target+'.tmp',JSON.stringify(value,null,2),{mode:0o600});await rename(target+'.tmp',target);return value;
            });
          }
        }else{
          const priorOpenAI=m.aiSummary?.model&&!m.aiSummary.model.startsWith('local:')?m.aiSummary.model:'';
          model=this.settings.aiModel||priorOpenAI;
          if(model){result=await cached();reused=!!result;}
          if(!result){const status=await this.auth.status();if(!status.planAllowed){await ledger.mark('ai',{inputKey:stageKey([input.sourceHash,model]),status:'waiting_input',message:i18nT('OpenAI 로그인 필요')});throw new Error(i18nT('OpenAI 연결에서 로그인한 뒤 이어서 처리하세요.'));}
            const models=await this.auth.models();if(!models.length)throw new Error(i18nT('사용 가능한 ChatGPT 모델이 없습니다.'));if(!models.some(x=>x.id===model)){model=models[0]!.id;this.settings.aiModel=model;await this.saveAISettings();result=await cached();reused=!!result;}
            if(!result)result=await ledger.track('ai',[input.sourceHash,model],async()=>{
              const token=await this.auth.access();
              const {preset:selectedPreset,meta}=await resolveStage1(()=>requestPresetRoute(input,effective.catalog,effective.fallback,model,token));
              if(isCurrent()){this.state=i18nTf`OpenAI 회의 정리 중 (${selectedPreset.title})`;this.refresh();}
              const value=await requestSummary(input,model,token,undefined,selectedPreset,meta),target=this.summaryFile(m.directory,input.sourceHash,model);
              await writeFile(target+'.tmp',JSON.stringify(value,null,2),{mode:0o600});await rename(target+'.tmp',target);return value;
            });
          }
        }
        const effectiveHash=result.sourceHash;
        await ledger.mark('ai',{inputKey:stageKey([effectiveHash,model]),status:'succeeded',cached:reused,artifact:this.summaryFile(m.directory,effectiveHash,model)});
        const freshFile=this.app.vault.getAbstractFileByPath(m.note);
        const current=this.editors.find(m.note)?.state.doc.toString()??(freshFile instanceof TFile?await this.app.vault.read(freshFile).catch(()=>doc):doc);
        const currentHash=effectiveHash===legacyInput.sourceHash?this.legacySummaryInput(m,current).sourceHash:summaryInput(m,current,this.settings.aiSkills,profile,this.settings.locale).sourceHash;
        const stale=currentHash!==effectiveHash;
        const summaryDir=this.summaryDirectory(m);
        if(summaryDir&&summaryDir!=='.'&&!this.app.vault.getAbstractFileByPath(summaryDir)){
          let cur='';
          for(const part of summaryDir.split('/')){cur=cur?`${cur}/${part}`:part;if(!this.app.vault.getAbstractFileByPath(cur))await this.app.vault.createFolder(cur);}
        }
        const base=normalizePath(join(summaryDir,i18nTf`${basename(m.note,'.md')} - 회의 정리.md`)),preferred=chooseSummaryPath(base,m.aiSummary,effectiveHash,model,path=>!!this.app.vault.getAbstractFileByPath(path));
        await ledger.update(d=>{if(d.publish)d.publish.note=this.registry?.resolveNote(m.id,d.publish.note)??d.publish.note;});
        const key=stageKey([effectiveHash,model]),owned=m.aiSummary?.sourceHash===effectiveHash&&m.aiSummary.model===model;
        const note=await ledger.track('publish',[key,preferred],()=>publishSummary({exists:p=>!!this.app.vault.getAbstractFileByPath(p),read:async p=>{const f=this.app.vault.getAbstractFileByPath(p);if(!(f instanceof TFile))throw new Error(i18nT('정리 노트가 없습니다.'));return this.editors.find(p)?.state.doc.toString()??await this.app.vault.read(f);},create:(p,t)=>this.app.vault.create(p,t)},ledger,key,preferred,summaryMarkdown(result,input,m.note,stale),!!owned));
        m.aiSummary={sourceHash:effectiveHash,note,model,created:result.created,stale};await this.saveMeeting(m);if(isCurrent())this.state=stale?i18nT('AI 정리 완료 · 이후 원문 또는 설정 변경 있음'):i18nT('AI 정리 완료');new Notice(i18nT('회의 정리 노트를 저장했습니다. 이전 편집본은 유지됩니다.'));
      });
    }catch(e){this.logError('ai-summary',e,{sessionId:m.id,notePath:m.note,provider:this.settings.aiProvider});if(isCurrent())this.state=i18nT('정리 중단 · 처리 단계에서 계속 가능');throw e;}finally{this.summaryBusy=false;this.refresh(true);}
  }

  stop(){if(this.bridge&&!this.closing){this.closing=true;this.state=i18nT('녹음 종료 요청 / 남은 전사 처리');this.bridge.stop();this.refresh();}}
  onunload(){clearTimeout(this.noteRefresh);this.activeWorkerStages.clear();this.aiProgressListeners.clear();this.postprocessModalRefresh=undefined;this.postprocessQueue?.dispose();this.summaryAudio?.dispose();this.editors?.dispose();window.clearTimeout(this.persistTimer);clearTimeout(this.checkpointTimer);this.bridge?.dispose();processSupervisor.disposeAll();this.auth?.cancel();this.overlay?.remove();}
}
