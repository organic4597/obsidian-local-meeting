import {t as i18nT} from './i18n';
export interface NavigationPanel {id:string;label:string;element:HTMLElement;}

export function mountNavigation(parent:HTMLElement,panels:NavigationPanel[],initial:string,change?:(id:string)=>void){
 const mount=parent.createEl('nav',{cls:'lm-navigation',attr:{'aria-label':i18nT('회의록 화면')}});
 const list=mount.createDiv({cls:'lm-tab-list',attr:{role:'tablist','aria-label':i18nT('회의록 화면 전환')}});
 const initialId=panels.some(p=>p.id===initial)?initial:panels[0]?.id??'';
 const buttons=new Map<string,HTMLButtonElement>();

 const select=(id:string,notify=true)=>{
  for(const panel of panels){
   const active=panel.id===id;
   panel.element.hidden=!active;
   panel.element.setAttribute('role','tabpanel');
   panel.element.setAttribute('aria-label',panel.label);
   const button=buttons.get(panel.id);
   if(button){
    button.setAttribute('aria-selected',active?'true':'false');
    button.tabIndex=active?0:-1;
   }
  }
  if(notify)change?.(id);
 };

 for(const panel of panels){
  const button=list.createEl('button',{
   cls:'lm-tab',
   type:'button',
   text:panel.label,
   attr:{role:'tab','aria-controls':panel.element.id,'aria-selected':'false',tabindex:'-1'},
  });
  button.addEventListener('click',()=>select(panel.id));
  buttons.set(panel.id,button);
 }

 const keyboard=(event:KeyboardEvent)=>{
  if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
  const tab=(event.target as HTMLElement|null)?.closest<HTMLElement>('[role="tab"]');
  if(!tab)return;
  const tabs=Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
  const index=tabs.indexOf(tab);
  if(index<0)return;
  const next=event.key==='Home'?0:event.key==='End'?tabs.length-1:(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length;
  event.preventDefault();
  event.stopPropagation();
  const target=tabs[next];
  if(!target)return;
  target.click();
  mount.ownerDocument.defaultView?.requestAnimationFrame(()=>target.focus());
 };

 mount.addEventListener('keydown',keyboard,true);
 select(initialId);
 return ()=>{
  mount.removeEventListener('keydown',keyboard,true);
  mount.remove();
 };
}

export function createNavigationPanel(parent:HTMLElement,id:string,label:string){
 const element=parent.createEl('section',{cls:'lm-navigation-panel',attr:{id}});
 return {id,label,element};
}
