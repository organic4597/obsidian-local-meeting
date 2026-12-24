import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {readFile} from 'node:fs/promises';
import {App,Modal,setIcon} from 'obsidian';
import {AudioList,AudioOption} from './audio-apps';
import {AudioPermissionKey,missingPermissions,permissionSettingsLabel,permissionWarningText} from './audio-permissions';

const MAX_IMAGE_BYTES=2*1024*1024;

async function imageDataUrl(path?: string){
  if(!path)return null;
  try{
    const data=await readFile(path);
    if(!data.length||data.length>MAX_IMAGE_BYTES)return null;
    return 'data:image/png;base64,'+data.toString('base64');
  }catch{return null;}
}

export interface AudioPickerHost {
  listAudio:(requestPermission:boolean)=>Promise<AudioList>;
  openPermissionSettings:(key:AudioPermissionKey)=>void;
}

export class AudioAppPickerModal extends Modal {
  private settled=false;
  private closed=false;
  private loading=false;
  private options:AudioOption[];
  private permissions:AudioList['permissions'];
  private warningEl?:HTMLElement;
  private listEl?:HTMLElement;
  private statusEl?:HTMLElement;
  constructor(app:App,initial:AudioList,private host:AudioPickerHost|null,private done:(option:AudioOption|null)=>void){
    super(app);
    this.options=[...initial.apps];
    this.permissions=initial.permissions;
  }
  onOpen(){
    this.closed=false;
    this.setTitle(i18nT('녹음할 앱 선택'));
    this.modalEl.addClass('lm-app-picker-modal');
    this.contentEl.createEl('p',{text:i18nT('소리를 재생 중인 앱을 선택하세요. 선택한 앱의 소리를 녹음합니다. 창을 선택해도 앱 전체 소리가 녹음되며 브라우저 탭만 따로 녹음할 수 없습니다.'),cls:'lm-hint'});
    const toolbar=this.contentEl.createDiv({cls:'lm-app-picker-toolbar'});
    this.statusEl=toolbar.createSpan({cls:'lm-hint'});
    if(this.host){
      toolbar.createEl('button',{type:'button',text:i18nT('새로고침')}).addEventListener('click',()=>{void this.refresh(true);});
    }
    this.warningEl=this.contentEl.createDiv();
    this.listEl=this.contentEl.createDiv();
    const footer=this.contentEl.createDiv({cls:'lm-form-actions'});
    footer.createEl('button',{type:'button',text:i18nT('취소')}).addEventListener('click',()=>this.close());
    this.render();
  }
  private async refresh(requestPermission:boolean){
    if(!this.host||this.loading)return;
    this.loading=true;
    this.render();
    try{
      const next=await this.host.listAudio(requestPermission);
      if(this.closed)return;
      this.options=next.apps;
      this.permissions=next.permissions;
    }catch{/* Keep the previous list when the helper cannot be run. */}
    finally{this.loading=false;if(!this.closed)this.render();}
  }
  private render(){
    if(this.statusEl)this.statusEl.setText(this.loading?i18nT('앱 목록을 불러오는 중…'):'');
    if(this.warningEl){
      this.warningEl.empty();
      const missing=missingPermissions('app',this.permissions);
      if(missing.length){
        const warning=this.warningEl.createDiv({cls:'lm-permission-warning'});
        warning.createEl('p',{text:permissionWarningText(missing)});
        const actions=warning.createDiv({cls:'lm-permission-actions'});
        if(this.host){
          for(const key of missing){
            actions.createEl('button',{type:'button',text:permissionSettingsLabel(key)}).addEventListener('click',()=>this.host?.openPermissionSettings(key));
          }
          actions.createEl('button',{type:'button',text:i18nT('다시 확인')}).addEventListener('click',()=>{void this.refresh(true);});
        }
      }
    }
    if(!this.listEl)return;
    this.listEl.empty();
    if(!this.options.length){
      this.listEl.createEl('p',{text:this.loading?i18nT('앱 목록을 불러오는 중…'):i18nT('소리를 재생 중인 앱이 없습니다. 소리를 재생한 뒤 새로고침하세요.'),cls:'lm-app-picker-empty'});
      return;
    }
    const grid=this.listEl.createDiv({cls:'lm-app-picker-grid'});
    for(const option of this.options){
      const card=grid.createEl('button',{cls:'lm-app-card',attr:{type:'button','aria-label':i18nTf`${option.name} 선택`}});
      const head=card.createDiv({cls:'lm-app-card-head'});
      const iconWrap=head.createDiv({cls:'lm-app-icon'});
      const fallback=iconWrap.createDiv({cls:'lm-app-icon-fallback'});
      const symbol=fallback.createSpan({cls:'lm-app-icon-symbol'});
      setIcon(symbol,'app-window');
      fallback.createSpan({cls:'lm-app-icon-letter',text:option.name.trim().slice(0,1)||'?'});
      if(option.iconPath){
        void imageDataUrl(option.iconPath).then(src=>{
          if(!src||!this.contentEl.isConnected)return;
          fallback.hidden=true;
          iconWrap.createEl('img',{cls:'lm-app-icon-image',attr:{src,alt:''}});
        });
      }
      head.createEl('strong',{cls:'lm-app-name',text:option.name});
      if(option.windows.length){
        const windowList=card.createDiv({cls:'lm-app-windows'});
        for(const info of option.windows){
          const row=windowList.createDiv({cls:'lm-app-window'});
          row.createSpan({cls:'lm-app-window-title',text:info.title});
          if(info.thumbnailPath){
            void imageDataUrl(info.thumbnailPath).then(src=>{
              if(!src||!this.contentEl.isConnected)return;
              row.createEl('img',{cls:'lm-app-window-thumb',attr:{src,alt:''}});
            });
          }
        }
      }
      card.addEventListener('click',()=>this.choose(option));
    }
  }
  private choose(option:AudioOption){
    if(this.settled)return;
    this.settled=true;
    this.done(option);
    this.close();
  }
  onClose(){
    this.closed=true;
    if(!this.settled){
      this.settled=true;
      this.done(null);
    }
  }
}
