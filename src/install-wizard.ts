import {verifiedZipCommand} from './installer-actions';
import {App,Modal,Notice} from 'obsidian';
import {
  BUNDLE_COMMUNITY_MODEL_URL,
  BUNDLE_HF_TOKENS_URL,
  BUNDLE_RELEASES_URL,
  BundleInstallMode,
  BundleStatus,
  bundleChoiceGuidance,
  bundleVersionSummary,
  formatBytes,
  InstalledBundle,
  suggestedAsset,
} from './asr-bundle';
import {t} from './i18n';

export interface InstallWizardCallbacks {
  getStatus:()=>BundleStatus;
  getInstalled:()=>InstalledBundle|null;
  getMessage:()=>string;
  openExternal:(url:string)=>void;
  checkAndConnect:()=>Promise<{connected:boolean;autoDisabledDiarization:boolean;message:string}>;
  openDownloads?:()=>Promise<void>;
  openPrivacy?:()=>Promise<void>;
  openMeeting?:()=>void;
  onDismiss:()=>void;
}

/**
 * 3-step guided setup wizard aligned with Local Meeting Installer.app.
 * Stays compliant with Obsidian community plugin policy: the plugin never
 * downloads or executes binaries itself; it opens validated external URLs
 * in the user's browser and detects the completed installation receipt.
 */
export class BundleInstallWizardModal extends Modal {
  private readonly cb:InstallWizardCallbacks;
  private mode:BundleInstallMode='transcription-only';
  private closed=false;
  private downloaded=false;
  private useZip=false;
  private checking=false;
  private connected=false;
  private statusNote='';
  private focusHandler:(()=>void)|null=null;

  constructor(app:App, cb:InstallWizardCallbacks, initialMode:BundleInstallMode='transcription-only'){
    super(app);
    this.cb=cb;
    this.mode=initialMode;
  }

  onOpen(){
    this.closed=false;
    this.modalEl.addClass('lm-install-wizard');
    this.render();
    this.focusHandler=()=>{
      if(!this.closed&&!this.connected&&!this.checking&&(this.downloaded||this.cb.getInstalled())){
        void this.runCheck(true);
      }
    };
    window.addEventListener('focus',this.focusHandler);
  }

  onClose(){
    this.closed=true;
    if(this.focusHandler){
      window.removeEventListener('focus',this.focusHandler);
      this.focusHandler=null;
    }
    this.contentEl.empty();
  }

  private async runCheck(silentIfMissing:boolean){
    if(this.checking)return;
    this.checking=true;
    this.render();
    try{
      const result=await this.cb.checkAndConnect();
      if(this.closed)return;
      if(result.connected){
        this.connected=true;
        this.statusNote=result.autoDisabledDiarization
          ?t('로컬 엔진을 연결했습니다. 전사 전용 설치에 맞춰 화자 구분 사용을 자동으로 껐습니다.')
          :t('로컬 엔진을 자동으로 연결했습니다. 이제 바로 녹음을 시작할 수 있습니다.');

      }else if(!silentIfMissing){
        this.statusNote=result.message||t('아직 설치가 감지되지 않았습니다. 설치기 완료 후 다시 눌러 주세요.');
      }
    }catch(error){
      if(!silentIfMissing)this.statusNote=String(error);
    }finally{
      this.checking=false;
      if(!this.closed)this.render();
    }
  }

  private render(){
    const {contentEl}=this;
    contentEl.empty();
    const status=this.cb.getStatus();
    const installed=this.cb.getInstalled();
    const zip=suggestedAsset(status,installed);
    const isUpdate=Boolean(zip&&zip===status.manifest?.updateAsset);
    const image=isUpdate?status.manifest?.updateDiskImage:status.manifest?.diskImage;
    const asset=this.useZip?zip:image??zip;
    const usingImage=!!image&&asset===image;

    this.setTitle(
      isUpdate||status.state==='outdated'
        ?t('로컬 음성 엔진 업데이트 안내')
        :t('로컬 음성 엔진 설치 안내'),
    );

    if(this.connected){
      const done=contentEl.createDiv({cls:'lm-wizard-done'});
      done.createEl('h3',{text:t('설치 및 연결 완료')});
      done.createEl('p',{text:this.statusNote});
      const actions=contentEl.createDiv({cls:'lm-form-actions'});
      actions.createEl('button',{text:t('완료')}).addEventListener('click',()=>this.close());
      if(this.cb.openMeeting)actions.createEl('button',{text:t('회의록 패널 열기'),cls:'mod-cta'}).addEventListener('click',()=>{
        this.close();this.cb.openMeeting?.();
      });
      return;
    }

    contentEl.createEl('p',{text:t('설치기는 음성 엔진만 준비합니다. 녹음과 회의록 작성은 Obsidian에서 진행합니다.')});
    if(status.state!=='missing')contentEl.createEl('p',{text:bundleVersionSummary(status),cls:'lm-hint'});

    // Step 1: Download
    const s1=contentEl.createDiv({cls:'lm-wizard-step'});
    s1.createDiv({cls:'lm-wizard-step-title',text:this.downloaded?t('1단계 · 설치 파일 받기 (열림)'):t('1단계 · 설치 파일 받기')});
    if(!isUpdate){
      const select=s1.createEl('select',{cls:'lm-wizard-select',attr:{'aria-label':t('설치 범위')}});
      select.createEl('option',{value:'transcription-only',text:t('전사 전용 (추천 · 토큰 불필요 · 약 3 GB)')});
      select.createEl('option',{value:'with-speakers',text:t('전사 + 화자 포함 (Hugging Face 토큰 필요 · 약 4.5 GB)')});
      select.value=this.mode;
      select.addEventListener('change',()=>{
        this.mode=select.value as BundleInstallMode;
        this.render();
      });
      s1.createEl('p',{text:bundleChoiceGuidance(this.mode),cls:'lm-hint'});
    }
    if(asset){
      s1.createEl('p',{
        text:t('추천 파일 · {file} ({size})',{file:asset.name,size:formatBytes(asset.size)}),
        cls:'lm-hint',
      });
    }
    const s1Actions=s1.createDiv({cls:'lm-wizard-actions'});
    const downloadUrl=asset?.url??BUNDLE_RELEASES_URL;
    const dlBtn=s1Actions.createEl('button',{
      text:asset
        ?(isUpdate?t('업데이트 파일 다운로드'):t('설치 파일 다운로드'))
        :t('릴리스 페이지 열기'),
      cls:'mod-cta',
    });
    dlBtn.addEventListener('click',()=>{
      this.downloaded=true;
      this.cb.openExternal(downloadUrl);
      this.render();
    });
    if(image&&zip){
      s1Actions.createEl('button',{text:usingImage?t('ZIP으로 전환'):t('DMG로 전환')}).addEventListener('click',()=>{
        this.useZip=!this.useZip;
        this.downloaded=false;
        this.render();
      });
    }
    if(this.downloaded&&this.cb.openDownloads){
      s1Actions.createEl('button',{text:t('다운로드 폴더 열기')}).addEventListener('click',()=>{
        void this.cb.openDownloads?.().catch(()=>new Notice(t('브라우저의 다운로드 목록에서 파일 위치를 확인하세요.')));
      });
    }
    if(asset){
      s1Actions.createEl('button',{text:t('SHA-256 복사')}).addEventListener('click',()=>{
        void navigator.clipboard?.writeText(asset.sha256).then(()=>new Notice(t('SHA-256 해시를 복사했습니다.')));
      });
      s1Actions.createEl('button',{text:t('릴리스 페이지')}).addEventListener('click',()=>{
        this.cb.openExternal(BUNDLE_RELEASES_URL);
      });
    }

    // Step 2: Run installer
    const s2=contentEl.createDiv({cls:'lm-wizard-step'});
    s2.createDiv({cls:'lm-wizard-step-title',text:t('2단계 · 통합 설치기 실행')});
    const list=s2.createEl('ol',{cls:'lm-wizard-list'});
    list.createEl('li',{text:usingImage?t('내려받은 DMG를 열고 설치가 끝날 때까지 디스크를 연결해 두세요.'):t('내려받은 ZIP 파일의 압축을 풉니다.')});
    list.createEl('li',{text:t('폴더 안의 Local Meeting Installer 앱을 실행하고 화면 안내를 따릅니다.')});
    if(!isUpdate&&this.mode==='with-speakers'){
      list.createEl('li',{text:t('화자 구분용 Community-1 약관 동의 후 Hugging Face 읽기 토큰(hf_…)을 입력합니다.')});
      const hfRow=s2.createDiv({cls:'lm-wizard-actions'});
      hfRow.createEl('button',{text:t('약관 페이지 열기')}).addEventListener('click',()=>this.cb.openExternal(BUNDLE_COMMUNITY_MODEL_URL));
      hfRow.createEl('button',{text:t('토큰 발급 열기')}).addEventListener('click',()=>this.cb.openExternal(BUNDLE_HF_TOKENS_URL));
    }
    const help=s2.createEl('details');
    help.createEl('summary',{text:t('설치기가 열리지 않나요?')});
    help.createEl('p',{
      text:t('macOS 보안 경고가 뜨면 시스템 설정 → 개인정보 보호 및 보안에서 이 공식 릴리스 파일인지 확인한 뒤 열기를 선택하세요. 플러그인이 파일을 자동으로 내려받거나 실행하지는 않습니다.'),
      cls:'lm-hint',
    });

    if(this.cb.openPrivacy){
      help.createEl('button',{text:t('개인정보 보호 및 보안 열기')}).addEventListener('click',()=>{
        void this.cb.openPrivacy?.().catch(()=>new Notice(t('시스템 설정에서 개인정보 보호 및 보안을 여세요.')));
      });
    }
    const command=zip&&!usingImage?verifiedZipCommand(zip,isUpdate):null;
    if(!usingImage){
      const advanced=s2.createEl('details');
      advanced.createEl('summary',{text:t('고급 설치 · 터미널')});
      advanced.createEl('p',{text:t('터미널 방식을 원하면 {cmd}를 실행할 수 있습니다.',{
        cmd:isUpdate?'Update Local Meeting Support.command':'Install Local Meeting Support.command',
      })});
      if(command){
      advanced.createEl('p',{cls:'lm-hint',text:t('기본 다운로드 폴더에 저장된 ZIP의 SHA-256이 일치할 때만 설치를 시작합니다. 명령을 확인한 뒤 터미널에 붙여넣으세요.')});
      advanced.createEl('pre',{text:command});
      advanced.createEl('button',{text:t('검증 및 설치 명령 복사')}).addEventListener('click',()=>{
        void navigator.clipboard.writeText(command).then(()=>new Notice(t('명령을 복사했습니다.'))).catch(()=>new Notice(t('위의 명령을 직접 복사하세요.')));
      });
      }
    }

    // Step 3: Verify & connect
    const s3=contentEl.createDiv({cls:'lm-wizard-step'});
    s3.createDiv({cls:'lm-wizard-step-title',text:t('3단계 · 자동 연결 확인')});
    s3.createEl('p',{
      text:t('설치가 끝나면 Obsidian으로 돌아오세요. 자동 연결되지 않으면 연결 확인을 누르세요.'),
      cls:'lm-hint',
    });
    if(this.statusNote){
      s3.createEl('p',{text:this.statusNote,cls:'lm-wizard-status'});
    }

    const footer=contentEl.createDiv({cls:'lm-form-actions lm-setup-footer'});
    const checkBtn=footer.createEl('button',{
      text:this.checking?t('확인 중…'):t('연결 확인'),
      cls:this.downloaded?'mod-cta':'',
    });
    checkBtn.disabled=this.checking;
    checkBtn.addEventListener('click',()=>{void this.runCheck(false);});
    footer.createEl('button',{text:t('나중에')}).addEventListener('click',()=>{
      this.cb.onDismiss();
      this.close();
    });
  }
}

export function openInstallWizard(
  app:App,
  cb:InstallWizardCallbacks,
  initialMode:BundleInstallMode='transcription-only',
){
  new BundleInstallWizardModal(app,cb,initialMode).open();
}
