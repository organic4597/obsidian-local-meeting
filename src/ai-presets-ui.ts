import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {Locale,tLocale} from './i18n';
import {randomUUID} from 'node:crypto';
import {App,Modal,Notice,Setting} from 'obsidian';
import {
  AIPresetMode,
  calloutStyleLabels,
  CalloutStyle,
  PresetIncludeOptions,
  PresetSection,
  sectionFormatLabels,
  SectionFormat,
  SummaryPreset,
  renderPresetPreviewMarkdown,
  resetAllBuiltInPresets,
} from './ai-presets';

const MAX_PRESET_TITLE_LENGTH=60;
const MAX_PRESET_DESCRIPTION_LENGTH=400;
const MAX_PRESET_RULES_LENGTH=4000;
const MAX_SECTION_TITLE_LENGTH=80;
const MAX_SECTION_GUIDANCE_LENGTH=1000;
const MAX_PRESET_SECTIONS=12;
const MAX_TABLE_COLUMNS=5;
const SECTION_ID_PATTERN=/^[a-zA-Z0-9_-]{1,80}$/;

function shortFormatBadge(locale:Locale):Record<SectionFormat,string>{
  return {bullets:tLocale(locale,'불릿'),qa:'Q&A',table:tLocale(locale,'표'),callout:tLocale(locale,'콜아웃'),numbered:tLocale(locale,'번호')};
}

function includeOptionItems(locale:Locale):readonly {key:keyof PresetIncludeOptions;name:string;desc:string}[]{
  return [
    {key:'speakerSummaries',name:tLocale(locale,'인물별 발언 요약'),desc:tLocale(locale,'화자별 주요 발언 요약을 정리 노트에 포함합니다.')},
    {key:'decisions',name:tLocale(locale,'결정사항'),desc:tLocale(locale,'확정된 합의와 의사결정을 별도 블록으로 추출합니다.')},
    {key:'tasks',name:tLocale(locale,'할 일'),desc:tLocale(locale,'담당자·기한이 있는 실행 과제를 추출합니다.')},
    {key:'events',name:tLocale(locale,'일정 후보'),desc:tLocale(locale,'날짜·시간이 언급된 일정을 추출합니다.')},
    {key:'openQuestions',name:tLocale(locale,'확인할 사항'),desc:tLocale(locale,'미결 쟁점과 후속 확인 질문을 추출합니다.')},
    {key:'terms',name:tLocale(locale,'용어 후보 추출'),desc:tLocale(locale,'사전에 등록할 전문 용어·고유명사 후보를 추출합니다.')},
  ];
}

export interface AIPresetHost {
  isAIProcessing:boolean;
  settings:{
    locale:Locale;
    aiPresets:SummaryPreset[];
    aiPresetMode:AIPresetMode;
  };
  saveAIPresets(presets:SummaryPreset[]):Promise<void>;
  resetBuiltInPreset(id:string):Promise<void>;
}

function cloneSection(section:PresetSection):PresetSection {
  return {
    id:section.id,
    title:section.title,
    guidance:section.guidance,
    format:section.format??'bullets',
    ...(section.columns?.length?{columns:[...section.columns]}:{}),
    ...(section.calloutType?{calloutType:section.calloutType}:{}),
  };
}

function clonePreset(preset:SummaryPreset):SummaryPreset {
  return {
    id:preset.id,
    title:preset.title,
    description:preset.description,
    rules:preset.rules,
    sections:preset.sections.map(cloneSection),
    include:{...preset.include},
    builtIn:preset.builtIn,
    enabledForAuto:preset.enabledForAuto,
  };
}

function parseColumnsInput(raw:string):string[] {
  return raw
    .split(',')
    .map(part=>part.trim())
    .filter(Boolean);
}

function createNewPresetDraft():SummaryPreset {
  return {
    id:`custom_${randomUUID().slice(0,8)}`,
    title:'',
    description:'',
    rules:'',
    sections:[
      {
        id:'section-1',
        title:i18nT('핵심 내용'),
        guidance:i18nT('주요 논의와 핵심 포인트를 근거와 함께 정리한다.'),
      },
    ],
    include:{
      speakerSummaries:false,
      decisions:true,
      tasks:true,
      events:true,
      openQuestions:true,
      terms:true,
    },
    builtIn:false,
    enabledForAuto:true,
  };
}

function nextSectionId(sections:PresetSection[]):string {
  const used=new Set(sections.map(s=>s.id));
  let index=sections.length+1;
  let candidate=`section-${index}`;
  while(used.has(candidate)){
    index+=1;
    candidate=`section-${index}`;
  }
  return candidate;
}

function makeDuplicateTitle(title:string):string {
  const suffix=i18nT(' (복사본)');
  const base=title.trim();
  const maxBase=MAX_PRESET_TITLE_LENGTH-suffix.length;
  return `${base.length<=maxBase?base:base.slice(0,maxBase)}${suffix}`;
}

export class AIPresetManagerModal extends Modal {
  private closed=false;
  private busy=false;
  private changed=false;

  constructor(app:App,private host:AIPresetHost,private onChanged?:()=>void){
    super(app);
  }

  onOpen(){
    this.setTitle(i18nT('AI 정리 템플릿 관리'));
    this.modalEl.addClass('lm-quality-modal','lm-preset-manager-modal');
    this.render();
  }

  onClose(){
    this.closed=true;
    if(this.changed)this.onChanged?.();
  }

  private render(){
    if(this.closed)return;
    const root=this.contentEl;
    const scroll=root.scrollTop;
    root.empty();

    const locked=this.busy||this.host.isAIProcessing;
    root.createEl('p',{
      text:i18nT('회의 성격에 맞는 정리 템플릿을 관리합니다. 자동 판별이 켜진 템플릿은 AI가 제목과 1~3줄 설명만 보고 선택합니다.'),
      cls:'lm-hint',
    });
    if(this.host.isAIProcessing){
      root.createEl('p',{
        text:i18nT('AI 정리가 진행 중일 때는 템플릿을 변경할 수 없습니다.'),
        cls:'lm-hint',
      });
    }

    const toolbar=root.createDiv({cls:'lm-preset-toolbar'});
    const refreshBuiltInsBtn=toolbar.createEl('button',{text:i18nT('내장 템플릿 전체 초기화')});
    refreshBuiltInsBtn.disabled=locked;
    refreshBuiltInsBtn.addEventListener('click',()=>{
      new ConfirmPresetActionModal(
        this.app,
        i18nT('내장 템플릿 전체 초기화'),
        i18nT('기본 제공 템플릿 10종을 최신 기본값으로 초기화합니다. 내장 템플릿에 직접 수정한 내용은 되돌려지며, 사용자가 새로 추가한 템플릿은 유지됩니다.'),
        i18nT('초기화'),
        ()=>{
          void this.runMutation(async()=>{
            const next=resetAllBuiltInPresets(this.host.settings.aiPresets,this.host.settings.locale);
            await this.host.saveAIPresets(next);
            new Notice(i18nT('내장 템플릿 10종을 최신 기본값으로 초기화했습니다. (사용자 템플릿은 유지)'));
          });
        },
      ).open();
    });
    const addButton=toolbar.createEl('button',{text:i18nT('+ 새 템플릿 추가'),cls:'mod-cta'});
    addButton.disabled=locked;
    addButton.addEventListener('click',()=>{
      if(this.busy||this.host.isAIProcessing){
        new Notice(i18nT('AI 정리가 끝난 뒤 템플릿을 추가하세요.'));
        return;
      }
      new AIPresetEditorModal(this.app,this.host,createNewPresetDraft(),true,()=>{
        this.changed=true;
        this.render();
      }).open();
    });

    const list=root.createDiv({cls:'lm-preset-list'});
    for(const preset of this.host.settings.aiPresets){
      this.renderCard(list,preset,locked);
    }

    root.scrollTop=scroll;
  }

  private renderCard(list:HTMLElement,preset:SummaryPreset,locked:boolean){
    const card=list.createDiv({cls:'lm-preset-card'});

    const header=card.createDiv({cls:'lm-preset-card-header'});
    header.createEl('strong',{text:preset.title,cls:'lm-preset-card-title'});
    header.createSpan({
      text:preset.builtIn?i18nT('내장'):i18nT('사용자'),
      cls:`lm-preset-badge ${preset.builtIn?'is-builtin':'is-custom'}`,
    });
    header.createSpan({
      text:i18nTf`${preset.sections.length}개 섹션`,
      cls:'lm-hint lm-preset-section-count',
    });

    card.createEl('p',{text:preset.description,cls:'lm-preset-desc'});

    const chips=card.createDiv({cls:'lm-preset-section-chips'});
    for(const sec of preset.sections){
      const badge=shortFormatBadge(this.host.settings.locale)[sec.format??'bullets'];
      chips.createSpan({
        text:`${sec.title} · ${badge}`,
        cls:'lm-preset-chip',
      });
    }

    const previewDetails=card.createEl('details',{cls:'lm-preset-card-preview'});
    previewDetails.createEl('summary',{text:i18nT('출력 양식 미리보기')});
    previewDetails.createEl('pre',{
      text:renderPresetPreviewMarkdown(preset,this.host.settings.locale),
      cls:'lm-preset-preview-code',
    });

    const footer=card.createDiv({cls:'lm-preset-card-footer'});
    const toggleSetting=new Setting(footer)
      .setName(i18nT('자동 판별 포함'))
      .addToggle(toggle=>{
        toggle.setValue(preset.enabledForAuto).setDisabled(locked).onChange(async enabled=>{
          if(this.busy||this.host.isAIProcessing){
            toggle.setValue(preset.enabledForAuto);
            new Notice(i18nT('AI 정리가 끝난 뒤 템플릿 설정을 변경하세요.'));
            return;
          }
          this.busy=true;
          toggle.setDisabled(true);
          const next=this.host.settings.aiPresets.map(item=>
            item.id===preset.id?{...clonePreset(item),enabledForAuto:enabled}:clonePreset(item),
          );
          try{
            await this.host.saveAIPresets(next);
            this.changed=true;
          }catch(error){
            toggle.setValue(preset.enabledForAuto);
            new Notice(String(error),8000);
          }finally{
            this.busy=false;
            if(!this.closed)this.render();
          }
        });
      });
    toggleSetting.settingEl.addClass('lm-preset-auto-toggle');

    const actions=footer.createDiv({cls:'lm-preset-card-actions'});

    const editBtn=actions.createEl('button',{text:i18nT('편집')});
    editBtn.disabled=locked;
    editBtn.addEventListener('click',()=>{
      if(this.busy||this.host.isAIProcessing){
        new Notice(i18nT('AI 정리가 끝난 뒤 템플릿을 편집하세요.'));
        return;
      }
      new AIPresetEditorModal(this.app,this.host,preset,false,()=>{
        this.changed=true;
        this.render();
      }).open();
    });

    const dupBtn=actions.createEl('button',{text:i18nT('복제')});
    dupBtn.disabled=locked;
    dupBtn.addEventListener('click',()=>{
      void this.runMutation(async()=>{
        const copy:SummaryPreset={
          ...clonePreset(preset),
          id:`custom_${randomUUID().slice(0,8)}`,
          title:makeDuplicateTitle(preset.title),
          builtIn:false,
        };
        const next=[...this.host.settings.aiPresets.map(clonePreset),copy];
        await this.host.saveAIPresets(next);
        new Notice(i18nTf`'${copy.title}' 템플릿을 복제했습니다.`);
      });
    });

    if(preset.builtIn){
      const resetBtn=actions.createEl('button',{text:i18nT('기본값 복원')});
      resetBtn.disabled=locked;
      resetBtn.addEventListener('click',()=>{
        void this.runMutation(async()=>{
          await this.host.resetBuiltInPreset(preset.id);
          new Notice(i18nTf`'${preset.title}' 템플릿을 기본값으로 복원했습니다.`);
        });
      });
    }else{
      const deleteBtn=actions.createEl('button',{text:i18nT('삭제'),cls:'mod-warning'});
      deleteBtn.disabled=locked;
      deleteBtn.addEventListener('click',()=>{
        new ConfirmPresetActionModal(
          this.app,
          i18nT('템플릿 삭제'),
          i18nTf`'${preset.title}' 사용자 템플릿을 삭제합니다. 이미 생성된 정리 노트는 유지됩니다.`,
          i18nT('삭제'),
          ()=>{
            void this.runMutation(async()=>{
              const next=this.host.settings.aiPresets
                .filter(item=>item.id!==preset.id)
                .map(clonePreset);
              await this.host.saveAIPresets(next);
              new Notice(i18nTf`'${preset.title}' 템플릿을 삭제했습니다.`);
            });
          },
        ).open();
      });
    }
  }

  private async runMutation(work:()=>Promise<void>){
    if(this.busy||this.host.isAIProcessing){
      new Notice(i18nT('AI 정리가 끝난 뒤 템플릿 설정을 변경하세요.'));
      return;
    }
    this.busy=true;
    this.render();
    try{
      await work();
      this.changed=true;
    }catch(error){
      new Notice(String(error),8000);
    }finally{
      this.busy=false;
      if(!this.closed)this.render();
    }
  }
}

class ConfirmPresetActionModal extends Modal {
  constructor(
    app:App,
    private heading:string,
    private message:string,
    private confirmLabel:string,
    private onConfirm:()=>void,
  ){
    super(app);
  }
  onOpen(){
    this.setTitle(this.heading);
    this.contentEl.createEl('p',{text:this.message});
    const actions=this.contentEl.createDiv({cls:'lm-form-actions'});
    actions.createEl('button',{text:this.confirmLabel,cls:'mod-warning'}).addEventListener('click',()=>{
      this.close();
      this.onConfirm();
    });
    actions.createEl('button',{text:i18nT('취소')}).addEventListener('click',()=>this.close());
  }
}

export class AIPresetEditorModal extends Modal {
  private draft:SummaryPreset;
  private saving=false;
  private closed=false;
  private sectionsListEl?:HTMLElement;
  private sectionsCountEl?:HTMLElement;
  private addSectionBtn?:HTMLButtonElement;
  private previewEl?:HTMLElement;
  private saveBtn?:HTMLButtonElement;
  private errorEl?:HTMLElement;
  private rawTableColumns=new Map<PresetSection,string>();

  constructor(
    app:App,
    private host:AIPresetHost,
    initial:SummaryPreset,
    private isNew:boolean,
    private onSaved?:()=>void,
  ){
    super(app);
    this.draft=clonePreset(initial);
  }

  onOpen(){
    this.setTitle(this.isNew?i18nT('새 정리 템플릿 추가'):i18nT('정리 템플릿 편집'));
    this.modalEl.addClass('lm-quality-modal','lm-preset-editor-modal');
    this.render();
  }

  onClose(){
    this.closed=true;
  }

  private render(){
    const root=this.contentEl;
    root.empty();

    const titleField=root.createEl('label',{cls:'lm-form-field'});
    titleField.createSpan({text:i18nT('템플릿 제목')});
    const titleInput=titleField.createEl('input',{
      type:'text',
      value:this.draft.title,
      attr:{
        maxlength:String(MAX_PRESET_TITLE_LENGTH),
        placeholder:i18nT('예: 주간 제품 리뷰'),
      },
    });
    titleInput.addEventListener('input',()=>{
      this.draft.title=titleInput.value;
      this.clearError();
      this.updatePreview();
    });

    const descField=root.createEl('label',{cls:'lm-form-field'});
    descField.createSpan({text:i18nT('자동 판별용 상황 설명 (1~3줄)')});
    descField.createEl('small',{
      text:i18nT('AI가 어떤 회의인지 고를 때 제목과 이 설명만 참고합니다.'),
      cls:'lm-hint',
    });
    const descInput=descField.createEl('textarea',{
      attr:{
        rows:'3',
        maxlength:String(MAX_PRESET_DESCRIPTION_LENGTH),
        placeholder:i18nT('어떤 회의·기록에 이 템플릿을 쓰는지 1~3줄로 설명하세요.'),
      },
    });
    descInput.value=this.draft.description;
    descInput.addEventListener('input',()=>{
      this.draft.description=descInput.value;
      this.clearError();
    });

    const rulesField=root.createEl('label',{cls:'lm-form-field'});
    rulesField.createSpan({text:i18nT('세부 작성 규칙')});
    rulesField.createEl('small',{
      text:i18nT('선택된 템플릿으로 정리할 때 적용할 톤, 강조할 관점, 제외할 내용을 적습니다.'),
      cls:'lm-hint',
    });
    const rulesInput=rulesField.createEl('textarea',{
      attr:{
        rows:'4',
        maxlength:String(MAX_PRESET_RULES_LENGTH),
        placeholder:i18nT('예: 사실 근거를 우선하고, 확정된 결정과 검토 의견을 구분해 정리한다.'),
      },
    });
    rulesInput.value=this.draft.rules;
    rulesInput.addEventListener('input',()=>{
      this.draft.rules=rulesInput.value;
    });

    const sectionsWrap=root.createDiv({cls:'lm-preset-sections'});
    const sectionsHeader=sectionsWrap.createDiv({cls:'lm-preset-sections-header'});
    const sectionsTitleWrap=sectionsHeader.createDiv({cls:'lm-preset-sections-title'});
    sectionsTitleWrap.createEl('strong',{text:i18nT('섹션 구성 (순서대로 정리 노트에 배치됩니다)')});
    this.sectionsCountEl=sectionsTitleWrap.createSpan({cls:'lm-hint'});

    this.addSectionBtn=sectionsHeader.createEl('button',{text:i18nT('+ 섹션 추가')});
    this.addSectionBtn.addEventListener('click',()=>{
      if(this.saving||this.draft.sections.length>=MAX_PRESET_SECTIONS)return;
      this.draft.sections.push({
        id:nextSectionId(this.draft.sections),
        title:'',
        format:'bullets',
        guidance:'',
      });
      this.clearError();
      this.renderSections(this.draft.sections.length-1);
    });

    this.sectionsListEl=sectionsWrap.createDiv({cls:'lm-preset-section-list'});
    this.renderSections();

    const includeGroup=root.createDiv({cls:'lm-preset-include-group'});
    includeGroup.createEl('h3',{text:i18nT('구조화 블록 포함 옵션')});
    for(const item of includeOptionItems(this.host.settings.locale)){
      new Setting(includeGroup)
        .setName(item.name)
        .setDesc(item.desc)
        .addToggle(toggle=>{
          toggle.setValue(this.draft.include[item.key]).onChange(enabled=>{
            this.draft.include[item.key]=enabled;
            this.updatePreview();
          });
        });
    }

    const previewBox=root.createEl('details',{cls:'lm-preset-editor-preview'});
    previewBox.open=true;
    previewBox.createEl('summary',{text:i18nT('실시간 출력 양식 미리보기')});
    this.previewEl=previewBox.createEl('pre',{cls:'lm-preset-preview-code'});
    this.updatePreview();

    this.errorEl=root.createEl('p',{cls:'lm-form-error',attr:{role:'alert'}});

    const actions=root.createDiv({cls:'lm-form-actions'});
    const cancelBtn=actions.createEl('button',{text:i18nT('취소')});
    cancelBtn.addEventListener('click',()=>this.close());

    this.saveBtn=actions.createEl('button',{text:i18nT('저장'),cls:'mod-cta'});
    this.saveBtn.disabled=this.saving||this.host.isAIProcessing;
    this.saveBtn.addEventListener('click',()=>{
      void this.save();
    });
  }

  private renderSections(focusIndex?:number){
    const container=this.sectionsListEl;
    if(!container)return;
    container.empty();

    const count=this.draft.sections.length;
    this.sectionsCountEl?.setText(`${count} / ${MAX_PRESET_SECTIONS}`);
    if(this.addSectionBtn){
      this.addSectionBtn.disabled=this.saving||count>=MAX_PRESET_SECTIONS;
    }

    let focusTarget:HTMLInputElement|undefined;

    this.draft.sections.forEach((section,index)=>{
      const row=container.createDiv({cls:'lm-preset-section-row'});
      const head=row.createDiv({cls:'lm-preset-section-row-head'});

      const titleInput=head.createEl('input',{
        type:'text',
        value:section.title,
        attr:{
          maxlength:String(MAX_SECTION_TITLE_LENGTH),
          placeholder:i18nT('섹션 제목 (예: 개선 제안 · 보완 포인트)'),
          'aria-label':i18nTf`섹션 ${index+1} 제목`,
        },
      });
      titleInput.addEventListener('input',()=>{
        section.title=titleInput.value;
        this.clearError();
        this.updatePreview();
      });
      if(focusIndex===index)focusTarget=titleInput;

      const controls=head.createDiv({cls:'lm-preset-section-controls'});

      const upBtn=controls.createEl('button',{
        text:'↑',
        attr:{'aria-label':i18nTf`섹션 ${index+1} 위로 이동`},
      });
      upBtn.disabled=this.saving||index===0;
      upBtn.addEventListener('click',()=>{
        if(index<=0||this.saving)return;
        const prev=this.draft.sections[index-1]!;
        this.draft.sections[index-1]=section;
        this.draft.sections[index]=prev;
        this.renderSections(index-1);
      });

      const downBtn=controls.createEl('button',{
        text:'↓',
        attr:{'aria-label':i18nTf`섹션 ${index+1} 아래로 이동`},
      });
      downBtn.disabled=this.saving||index===count-1;
      downBtn.addEventListener('click',()=>{
        if(index>=count-1||this.saving)return;
        const next=this.draft.sections[index+1]!;
        this.draft.sections[index+1]=section;
        this.draft.sections[index]=next;
        this.renderSections(index+1);
      });

      const removeBtn=controls.createEl('button',{
        text:i18nT('삭제'),
        attr:{'aria-label':i18nTf`섹션 ${index+1} 삭제`},
      });
      removeBtn.disabled=this.saving||count<=1;
      removeBtn.addEventListener('click',()=>{
        if(this.draft.sections.length<=1||this.saving)return;
        this.draft.sections.splice(index,1);
        this.clearError();
        this.renderSections();
      });

      const formatRow=row.createDiv({cls:'lm-preset-section-format-row'});
      const formatSelect=formatRow.createEl('select',{
        attr:{'aria-label':i18nTf`섹션 ${index+1} 출력 형식`},
      });
      for(const [value,label] of Object.entries(sectionFormatLabels(this.host.settings.locale))){
        formatSelect.createEl('option',{value,text:label});
      }
      const activeFormat=section.format??'bullets';
      formatSelect.value=activeFormat;
      formatSelect.disabled=this.saving;
      formatSelect.addEventListener('change',()=>{
        const nextFormat=formatSelect.value as SectionFormat;
        section.format=nextFormat;
        if(nextFormat==='table'&&(!section.columns||section.columns.length<2)){
          section.columns=[i18nT('항목'),i18nT('내용'),i18nT('비고')];
        }
        if(nextFormat==='callout'&&!section.calloutType){
          section.calloutType='info';
        }
        this.renderSections();
      });

      if(activeFormat==='table'){
        const initialCols=this.rawTableColumns.get(section)??(section.columns?.length?section.columns:[i18nT('항목'),i18nT('내용'),i18nT('비고')]).join(', ');
        this.rawTableColumns.set(section,initialCols);
        const colsInput=formatRow.createEl('input',{
          type:'text',
          value:initialCols,
          attr:{
            placeholder:i18nT('표 열 이름 (쉼표 구분, 2~5개 · 예: 항목, 내용, 비고)'),
            'aria-label':i18nTf`섹션 ${index+1} 표 열 이름`,
          },
        });
        colsInput.disabled=this.saving;
        colsInput.addEventListener('input',()=>{
          this.rawTableColumns.set(section,colsInput.value);
          const parsed=parseColumnsInput(colsInput.value);
          if(parsed.length>=2)section.columns=parsed.slice(0,MAX_TABLE_COLUMNS);
          this.updatePreview();
        });
      }else if(activeFormat==='callout'){
        const calloutSelect=formatRow.createEl('select',{
          attr:{'aria-label':i18nTf`섹션 ${index+1} 콜아웃 스타일`},
        });
        for(const [value,label] of Object.entries(calloutStyleLabels(this.host.settings.locale))){
          calloutSelect.createEl('option',{value,text:label});
        }
        calloutSelect.value=section.calloutType??'info';
        calloutSelect.disabled=this.saving;
        calloutSelect.addEventListener('change',()=>{
          section.calloutType=calloutSelect.value as CalloutStyle;
          this.updatePreview();
        });
      }

      const guidanceInput=row.createEl('textarea',{
        cls:'lm-preset-section-guidance',
        attr:{
          rows:'3',
          maxlength:String(MAX_SECTION_GUIDANCE_LENGTH),
          placeholder:i18nT('작성 가이드: 이 섹션에 어떤 기준으로, 어떤 깊이로 정리할지 구체적으로 안내합니다.'),
          'aria-label':i18nTf`섹션 ${index+1} 작성 가이드`,
        },
      });
      guidanceInput.value=section.guidance;
      guidanceInput.addEventListener('input',()=>{
        section.guidance=guidanceInput.value;
      });
    });

    this.updatePreview();
    focusTarget?.focus();
  }

  private updatePreview(){
    this.previewEl?.setText(renderPresetPreviewMarkdown(this.draft,this.host.settings.locale));
  }

  private clearError(){
    this.errorEl?.setText('');
  }

  private showError(message:string){
    this.errorEl?.setText(message);
  }

  private async save(){
    if(this.saving)return;
    if(this.host.isAIProcessing){
      const msg=i18nT('AI 정리가 끝난 뒤 템플릿을 저장하세요.');
      this.showError(msg);
      new Notice(msg);
      return;
    }

    const title=this.draft.title.trim();
    if(!title){
      this.showError(i18nT('템플릿 제목을 입력하세요.'));
      return;
    }
    const description=this.draft.description.trim();
    if(!description){
      this.showError(i18nT('자동 판별용 상황 설명을 입력하세요.'));
      return;
    }
    if(this.draft.sections.length<1||this.draft.sections.length>MAX_PRESET_SECTIONS){
      this.showError(i18nTf`섹션은 최소 1개, 최대 ${MAX_PRESET_SECTIONS}개까지 설정할 수 있습니다.`);
      return;
    }

    const usedIds=new Set<string>();
    const sections:PresetSection[]=[];
    for(const section of this.draft.sections){
      const sectionTitle=section.title.trim();
      if(!sectionTitle){
        this.showError(i18nT('모든 섹션의 제목을 입력하세요.'));
        return;
      }
      let sectionId=section.id.trim();
      if(!SECTION_ID_PATTERN.test(sectionId)||usedIds.has(sectionId)){
        let idx=sections.length+1;
        sectionId=`section-${idx}`;
        while(usedIds.has(sectionId)){
          idx+=1;
          sectionId=`section-${idx}`;
        }
      }
      usedIds.add(sectionId);
      const fmt=section.format??'bullets';
      const cleanedSection:PresetSection={
        id:sectionId,
        title:sectionTitle.slice(0,MAX_SECTION_TITLE_LENGTH),
        format:fmt,
        guidance:section.guidance.trim().slice(0,MAX_SECTION_GUIDANCE_LENGTH),
      };
      if(fmt==='table'){
        const raw=this.rawTableColumns.get(section);
        const cols=raw!==undefined?parseColumnsInput(raw):(section.columns??[]);
        if(cols.length<2||cols.length>MAX_TABLE_COLUMNS){
          this.showError(i18nTf`'${sectionTitle}' 표 섹션의 열 이름을 쉼표로 구분해 2~${MAX_TABLE_COLUMNS}개 입력하세요.`);
          return;
        }
        cleanedSection.columns=cols.slice(0,MAX_TABLE_COLUMNS);
      }else if(fmt==='callout'){
        cleanedSection.calloutType=section.calloutType??'info';
      }
      sections.push(cleanedSection);
    }

    const updated:SummaryPreset={
      id:this.draft.id,
      title:title.slice(0,MAX_PRESET_TITLE_LENGTH),
      description:description.slice(0,MAX_PRESET_DESCRIPTION_LENGTH),
      rules:this.draft.rules.trim().slice(0,MAX_PRESET_RULES_LENGTH),
      sections,
      include:{...this.draft.include},
      builtIn:this.draft.builtIn,
      enabledForAuto:this.draft.enabledForAuto,
    };

    const currentList=this.host.settings.aiPresets.map(clonePreset);
    const nextList=this.isNew
      ?[...currentList,updated]
      :currentList.map(item=>item.id===updated.id?updated:item);

    this.saving=true;
    if(this.saveBtn)this.saveBtn.disabled=true;
    this.clearError();
    try{
      await this.host.saveAIPresets(nextList);
      new Notice(i18nTf`'${updated.title}' 템플릿을 저장했습니다.`);
      this.onSaved?.();
      if(!this.closed)this.close();
    }catch(error){
      const msg=String(error).replace(/^Error:\s*/,'');
      this.showError(msg);
      new Notice(msg,8000);
    }finally{
      this.saving=false;
      if(this.saveBtn)this.saveBtn.disabled=this.host.isAIProcessing;
    }
  }
}
