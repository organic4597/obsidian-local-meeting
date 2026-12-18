import {t as i18nT} from './i18n';
import {StateEffect,StateField} from '@codemirror/state';
import {EditorView,Panel,showPanel,ViewUpdate} from '@codemirror/view';
import {previewChunks} from './preview-text';
type ScrollObserver=(key:string,following:boolean)=>void;
let scrollObserver:ScrollObserver|undefined;
export function observePreviewScroll(observer?:ScrollObserver){scrollObserver=observer;}
export interface PreviewFrame {key:string;text:string;final:boolean;typing:boolean;}
export const setPreview=StateEffect.define<PreviewFrame|null>();
export const previewExtension=StateField.define<PreviewFrame|null>({
 create:()=>null,
 update(value,tr){for(const e of tr.effects)if(e.is(setPreview))value=e.value;return value;},
 provide:field=>showPanel.from(field,frame=>frame?previewPanel:null)
});
function previewPanel(view:EditorView):Panel{
 const root=createEl('section',{attr:{'aria-label':i18nT('실시간 회의 전사')}});
 const header=root.createDiv({cls:'lm-preview-label'});
 const body=root.createDiv({cls:'lm-preview-text',attr:{tabindex:'0',role:'log','aria-live':'off','aria-label':i18nT('실시간 전사 내용 · 스크롤로 이전 발언 보기')}});
 const follow=header.createEl('button',{cls:'lm-preview-follow',type:'button',text:i18nT('최신 발언 따라가기')});
 const label=header.createSpan();
 let following=true,previousText='',previousClass='',previousLabel='';
 const chunks:Text[]=[];
 const scroll=()=>{following=body.scrollHeight-body.scrollTop-body.clientHeight<36;follow.hidden=following;const frame=view.state.field(previewExtension);if(frame)scrollObserver?.(frame.key,following);};body.addEventListener('scroll',scroll);
 follow.addEventListener('click',()=>{following=true;body.scrollTop=body.scrollHeight;follow.hidden=true;const frame=view.state.field(previewExtension);if(frame)scrollObserver?.(frame.key,true);});
 function paintText(text:string){
  const patch=previewChunks(previousText,text);
  while(chunks.length>patch.from)chunks.pop()!.remove();
  for(const value of patch.chunks){const node=body.ownerDocument.createTextNode(value);body.appendChild(node);chunks.push(node);}
  previousText=text;
 }
 function paint(){const frame=view.state.field(previewExtension);if(!frame)return;const className='lm-transcript-preview'+(frame.final?' is-final':'')+(frame.typing?' is-typing':'');
  if(className!==previousClass){root.className=className;previousClass=className;}
  const text=frame.final?i18nT('확정 기록 작성 중'):i18nT('실시간 전사 · 자동 저장됨');if(text!==previousLabel){label.textContent=text;previousLabel=text;}
  const position=body.scrollTop;paintText(frame.text||i18nT('말씀하시면 전사가 여기에 나타납니다.'));body.scrollTop=following?body.scrollHeight:position;follow.hidden=following;}
 paint();return {dom:root,top:false,mount:paint,update(update:ViewUpdate){if(update.startState.field(previewExtension)!==update.state.field(previewExtension))paint();},destroy(){body.removeEventListener('scroll',scroll);}};
}
