import {tf as i18nTf} from '../i18n';
import {t as i18nT} from '../i18n';
import {App,Notice,Plugin,PluginSettingTab,Setting,SettingDefinitionItem} from 'obsidian';
import {AISkillId,AISkillSettings,aiSkills,normalizeAISkills} from '../ai-skills';
import {AIPresetManagerModal} from '../ai-presets-ui';
import {addFolderInput,VaultFolderSuggest} from '../folder-suggest';
import {AIControlsModal,AIHost} from '../ai-ui';
import {LocalRuntime,runtimeLabels} from '../local-runtime';
import {Locale,availableLocales,isLocale,t} from '../i18n';

export type PostprocessConcurrencyMode='auto'|'concurrent'|'defer';
export type TranscriptStyle='clean'|'verbatim';

export interface MeetingSettingsHost extends Plugin, AIHost {
  bridge?:unknown;
  isAIProcessing:boolean;
  localSupportMissing:boolean;
  localSupportMessage:string;
  installActionVisible:boolean;
  localBundleNeedsInstall:boolean;
  localBundleMessage:string;
  localRuntimeMissing:string[];
  settings:AIHost['settings'] & {
    locale:Locale;
    aiSkills:AISkillSettings;
    meetingFolder:string;
    summaryFolder:string;
    storage:string;
    paragraphPauseSeconds:number;
    expectedSpeakers:number;
    postprocessConcurrency:PostprocessConcurrencyMode;
    transcriptStyle:TranscriptStyle;
    diarizationEnabled:boolean;
    recordingRetentionDays:number;
    deleteRecordingAfterProcessing:boolean;
  };
  setRecordingRetentionDays(value:unknown):Promise<boolean>;
  setDeleteRecordingAfterProcessing(enabled:boolean):Promise<void>;
  connectLocalRuntime():Promise<string[]>;
  openSupportInstall():void;
  openBundleInstall():void;
  setLocale(locale:Locale):Promise<void>;
  setAISkill(id:AISkillId,enabled:boolean):Promise<void>;
  openSessionLocations():Promise<void>;
  openRuntimeDiagnostics():void;
}

export class MeetingSettings extends PluginSettingTab {
  private folderSuggestions:VaultFolderSuggest[]=[];
  constructor(app:App,private plugin:MeetingSettingsHost){super(app,plugin);}
  refreshSetup(){if(this.containerEl.isConnected)this.update();}
  hide(){for(const suggest of this.folderSuggestions)suggest.close();this.folderSuggestions=[];}
  getSettingDefinitions():SettingDefinitionItem[]{
    const p=this.plugin;
    const folder=(key:'meetingFolder'|'summaryFolder')=>(setting:Setting)=>{
      const suggest=addFolderInput(setting,this.app,p.settings[key],async value=>{
        const prior=p.settings[key];p.settings[key]=value.trim();
        try{await p.saveData(p.settings);}catch(error){p.settings[key]=prior;throw error;}
      });
      this.folderSuggestions.push(suggest);
      return ()=>{suggest.close();this.folderSuggestions=this.folderSuggestions.filter(item=>item!==suggest);};
    };
    const banner:SettingDefinitionItem[] = p.installActionVisible?[{
      type:'group',heading:t('시작하기'),items:[{
        name:t('음성 엔진 설치하기'),desc:t('한 번 연결하면 이 노트에서 바로 녹음하고 전사할 수 있습니다.'),
        render:setting=>{setting.addButton(button=>button.setCta().setButtonText(t('설치 안내 열기')).onClick(()=>p.openBundleInstall()));},
      }],
    }]:[];
    return [
      ...banner,
      {type:'group',heading:t('언어 / Language'),items:[{name:t('언어'),desc:t('설정·회의 화면·음성 인식·AI 정리·노트에 적용합니다.'),render:setting=>{setting.addDropdown(d=>{for(const locale of availableLocales())d.addOption(locale.id,locale.label);d.setValue(p.settings.locale).onChange(async value=>{if(!isLocale(value))return;await p.setLocale(value);this.update();});});}}]},
      {type:'group',heading:i18nT('설치 및 연결'),items:[{name:i18nT('음성 처리 엔진'),aliases:['Python',i18nT('모델'),i18nT('설치')],desc:p.localBundleNeedsInstall?p.localBundleMessage:p.localRuntimeMissing.length?i18nTf`준비 필요: ${p.localRuntimeMissing.map(k=>runtimeLabels(p.settings.locale)[k as keyof LocalRuntime]??k).join(' · ')}. 별도 설치 도구를 실행한 뒤 다시 연결하세요.`:i18nT('설치된 로컬 엔진을 자동으로 연결했습니다.'),render:setting=>{if(p.localBundleNeedsInstall&&!p.installActionVisible)setting.addButton(button=>button.setButtonText(i18nT('설치·업데이트 안내')).onClick(()=>p.openBundleInstall()));setting.addButton(button=>button.setButtonText(i18nT('자동으로 다시 연결')).setDisabled(!!p.bridge||p.isAIProcessing).onClick(async()=>{button.setDisabled(true);try{await p.connectLocalRuntime();this.update();new Notice(p.localBundleMessage||i18nT('로컬 엔진을 자동으로 연결했습니다.'));}catch(error){new Notice(String(error));button.setDisabled(false);}}));}}]},
      {type:'group',heading:i18nT('저장 위치'),items:[
        {name:i18nT('회의록 기본 폴더'),desc:i18nT('폴더를 단계별로 선택하거나 Tab으로 완성하세요. 새 회의 원문과 AI 정리는 YYYY-MM-DD 폴더에 저장합니다.'),render:folder('meetingFolder')},
        {name:i18nT('회의 오디오 저장 폴더'),desc:i18nT('새 회의부터 적용합니다. 기존 녹음과 회의록의 연결은 유지됩니다.'),render:setting=>{setting.addText(t=>t.setValue(p.settings.storage).onChange(async value=>{const prior=p.settings.storage;p.settings.storage=value.trim();try{await p.saveData(p.settings);}catch(error){p.settings.storage=prior;new Notice(String(error));}}));}},
        {name:i18nT('녹음 자동 삭제 기간'),desc:i18nT('앱 시작 때와 실행 중 하루 한 번, 이 기간이 지난 완료 회의의 녹음 파일만 macOS 휴지통으로 이동합니다. 회의록·전사·AI 정리는 유지됩니다. 처음 설정할 때 삭제 예정 건수를 확인합니다. 0일은 자동 삭제 안 함입니다.'),render:setting=>{
          setting.addText(input=>{
            input.inputEl.type='number';input.inputEl.min='0';input.inputEl.max='3650';input.inputEl.step='1';
            input.setValue(String(p.settings.recordingRetentionDays));
            const save=async()=>{
              try{await p.setRecordingRetentionDays(input.inputEl.value);input.setValue(String(p.settings.recordingRetentionDays));}
              catch(error){input.setValue(String(p.settings.recordingRetentionDays));new Notice(String(error));}
            };
            input.inputEl.addEventListener('blur',()=>void save());
            input.inputEl.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();input.inputEl.blur();}});
          });
        }},
        {name:i18nT('전사·정리 완료 후 녹음 삭제'),desc:i18nT('전사와 화자 처리, AI 정리까지 성공하면 원본 녹음과 소스 오디오를 삭제합니다. 삭제 후에는 원음 재생·재전사·화자 재분석을 할 수 없습니다.'),render:setting=>{setting.addToggle(toggle=>toggle.setValue(p.settings.deleteRecordingAfterProcessing).onChange(async enabled=>{try{await p.setDeleteRecordingAfterProcessing(enabled);if(enabled)new Notice(i18nT('이후 처리가 끝난 회의의 녹음 파일을 자동 삭제합니다.'),8000);}catch(error){toggle.setValue(p.settings.deleteRecordingAfterProcessing);new Notice(String(error));}}));}}
      ]},
      {type:'group',heading:i18nT('전사'),items:[
        {name:i18nT('화자 구분 사용 (기본값)'),desc:i18nT('끄면 Community-1 화자 분석을 건너뛰고 전사 확정 직후 바로 요약합니다. 녹음 원본은 보존되므로 나중에 화자 재분석할 수 있으며, 새 회의 시작 창에서도 회의마다 바꿀 수 있습니다.'),render:setting=>{setting.addToggle(t=>t.setValue(p.settings.diarizationEnabled).onChange(async enabled=>{const prior=p.settings.diarizationEnabled;p.settings.diarizationEnabled=enabled;try{await p.saveData(p.settings);await p.connectLocalRuntime();this.update();}catch(error){p.settings.diarizationEnabled=prior;t.setValue(prior);new Notice(String(error));}}));}},
        {name:i18nT('전사 스타일'),desc:i18nT('Cohere Transcribe 2 사용 시 추임새·말더듬을 자동 정리할지 원문 그대로 남길지 선택합니다. 새 회의부터 적용합니다.'),render:setting=>{setting.addDropdown(d=>d.addOptions({clean:i18nT('깔끔하게 (추임새 정리 · 기본)'),verbatim:i18nT('원문 그대로 (추임새 포함)')}).setValue(p.settings.transcriptStyle).onChange(async value=>{const prior=p.settings.transcriptStyle;p.settings.transcriptStyle=value as TranscriptStyle;try{await p.saveData(p.settings);}catch(error){p.settings.transcriptStyle=prior;d.setValue(prior);new Notice(String(error));}}));}},
        {name:i18nT('같은 화자 문단 나누기'),desc:i18nT('말 사이의 빈 구간이 이 시간 이상이면 새 문단으로 기록합니다. 새 회의부터 적용합니다.'),render:setting=>{setting.addDropdown(d=>d.addOptions({'2':i18nT('2초'),'2.5':i18nT('2.5초 (기본)'),'3':i18nT('3초')}).setValue(String(p.settings.paragraphPauseSeconds)).onChange(async value=>{const prior=p.settings.paragraphPauseSeconds;p.settings.paragraphPauseSeconds=Number(value);try{await p.saveData(p.settings);}catch(error){p.settings.paragraphPauseSeconds=prior;d.setValue(String(prior));new Notice(String(error));}}));}},
        {name:i18nT('예상 발언 인원'),desc:i18nT('회의 시작 창의 기본값입니다. 최대 또는 고정 화자 수 방식은 회의마다 선택할 수 있습니다.'),render:setting=>{setting.addDropdown(d=>{d.addOption('0',i18nT('지정 안 함'));for(let i=1;i<=32;i++)d.addOption(String(i),i+i18nT('명'));d.setValue(String(p.settings.expectedSpeakers)).onChange(async value=>{const prior=p.settings.expectedSpeakers;p.settings.expectedSpeakers=Number(value);try{await p.saveData(p.settings);}catch(error){p.settings.expectedSpeakers=prior;d.setValue(String(prior));new Notice(String(error));}});});}},
        {name:i18nT('연속 녹음 중 이전 회의 후처리'),desc:i18nT('자동은 24GB 이상 Mac에서 이전 화자 구분을 계속 실행하고, 16GB 이하에서는 메모리 보호를 위해 새 녹음이 끝날 때까지 잠시 보류합니다. 의심 구간 재전사는 항상 유휴 시 실행합니다.'),render:setting=>{setting.addDropdown(d=>d.addOptions({auto:i18nT('자동 (24GB+ 동시 / 16GB 보호)'),concurrent:i18nT('항상 동시 실행'),defer:i18nT('녹음 중 보류 (메모리 보호)')}).setValue(p.settings.postprocessConcurrency).onChange(async value=>{const prior=p.settings.postprocessConcurrency;p.settings.postprocessConcurrency=value as PostprocessConcurrencyMode;try{await p.saveData(p.settings);}catch(error){p.settings.postprocessConcurrency=prior;d.setValue(prior);new Notice(String(error));}}));}},
        {name:i18nT('단축키'),desc:i18nT('설정 → 단축키에서 “Local Meeting”을 검색해 녹음·상세 보기·시간 표시·캘린더 단축키를 지정하세요. 기존 사용자 지정 단축키는 유지됩니다.')}
      ]},
      {type:'group',heading:i18nT('AI 정리'),items:[
        {name:i18nT('AI 연결 및 정리'),desc:i18nT('OpenAI(ChatGPT · 선택) 또는 로컬 LLM(Ollama · MLX-LM)을 연결해 회의를 정리합니다. 음성 인식과 화자 분석은 항상 로컬에서 실행합니다.'),render:setting=>{setting.addButton(b=>b.setButtonText(i18nT('연결 및 정리 설정')).onClick(()=>new AIControlsModal(this.app,p).open()));}},
        {name:i18nT('기본 정리 템플릿'),desc:i18nT('새 회의를 정리할 때 기본으로 사용할 템플릿입니다. 자동 판별을 선택하면 AI가 회의 성격에 맞는 템플릿을 고릅니다.'),render:setting=>{setting.addDropdown(d=>{d.addOption('auto',i18nT('자동 판별 (AI 추천)'));for(const preset of p.settings.aiPresets)d.addOption(preset.id,preset.title);const currentPresetMode=()=>p.settings.aiPresetMode==='auto'||p.settings.aiPresets.some(preset=>preset.id===p.settings.aiPresetMode)?p.settings.aiPresetMode:'auto';d.setValue(currentPresetMode()).setDisabled(p.isAIProcessing).onChange(async value=>{d.setDisabled(true);try{await p.setAIPresetMode(value);}catch(error){d.setValue(currentPresetMode());new Notice(String(error));}finally{d.setDisabled(p.isAIProcessing);}});});}},
        {name:i18nT('정리 템플릿 관리'),desc:i18nT('내장 템플릿을 편집·복원하거나 나만의 정리 템플릿과 섹션 구성을 추가합니다.'),render:setting=>{setting.addButton(b=>b.setButtonText(i18nT('템플릿 관리')).onClick(()=>new AIPresetManagerModal(this.app,p,()=>this.update()).open()));}},
        ...aiSkills(p.settings.locale).map(skill=>({name:skill.name,desc:skill.description,render:(setting:Setting)=>{setting.addToggle(toggle=>toggle.setValue(normalizeAISkills(p.settings.aiSkills)[skill.id]).onChange(async enabled=>{toggle.setDisabled(true);try{await p.setAISkill(skill.id,enabled);}catch(error){toggle.setValue(normalizeAISkills(p.settings.aiSkills)[skill.id]);new Notice(String(error));}finally{toggle.setDisabled(false);}}));}}))
      ]},
      {type:'group',heading:i18nT('이전 회의 및 문제 해결'),items:[
        {name:i18nT('과거 회의 저장 위치'),desc:i18nT('파일을 옮긴 경우 기존 회의록·녹음과 다시 연결합니다.'),render:setting=>{setting.addButton(b=>b.setButtonText(i18nT('위치 연결')).onClick(()=>{void p.openSessionLocations().catch(error=>new Notice(String(error)));}));}},
        {name:i18nT('이전 회의의 정리 노트 저장 폴더'),desc:i18nT('이전 형식의 회의에만 적용합니다. 새 회의의 AI 정리는 원문과 같은 날짜 폴더에 저장합니다.'),render:folder('summaryFolder')},
        {name:i18nT('고급 문제 해결'),desc:i18nT('실행환경을 별도로 구성하거나 연결 문제가 있을 때 사용하세요.'),render:setting=>{setting.addButton(b=>b.setButtonText(i18nT('열기')).onClick(()=>p.openRuntimeDiagnostics()));}}
      ]}
    ];
  }
}
