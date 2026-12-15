import {tf as i18nTf} from './i18n';
import {t as i18nT} from './i18n';
import {readFile} from 'node:fs/promises';
import {App,Modal,setIcon} from 'obsidian';
import {AudioOption} from './audio-apps';

const MAX_IMAGE_BYTES=2*1024*1024;

async function imageDataUrl(path?: string){
  if(!path)return null;
  try{
    const data=await readFile(path);
    if(!data.length||data.length>MAX_IMAGE_BYTES)return null;
    return 'data:image/png;base64,'+data.toString('base64');
  }catch{return null;}
}

export class AudioAppPickerModal extends Modal {
  private settled=false;
  constructor(app:App,private options:AudioOption[],private done:(option:AudioOption|null)=>void){super(app);}
  onOpen(){
    this.setTitle(i18nT('녹음할 앱 선택'));
    this.modalEl.addClass('lm-app-picker-modal');
    this.contentEl.createEl('p',{text:i18nT('소리를 재생 중인 앱을 선택하세요. 선택한 앱의 소리를 녹음합니다. 창을 선택해도 앱 전체 소리가 녹음되며 브라우저 탭만 따로 녹음할 수 없습니다.'),cls:'lm-hint'});
    if(!this.options.length){
      this.contentEl.createEl('p',{text:i18nT('소리를 재생 중인 앱이 없습니다'),cls:'lm-app-picker-empty'});
    }else{
      const grid=this.contentEl.createDiv({cls:'lm-app-picker-grid'});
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
    const footer=this.contentEl.createDiv({cls:'lm-form-actions'});
    footer.createEl('button',{type:'button',text:i18nT('취소')}).addEventListener('click',()=>this.close());
  }
  private choose(option:AudioOption){
    if(this.settled)return;
    this.settled=true;
    this.done(option);
    this.close();
  }
  onClose(){
    if(!this.settled){
      this.settled=true;
      this.done(null);
    }
  }
}
