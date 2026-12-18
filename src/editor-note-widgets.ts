import {Decoration,DecorationSet,EditorView,ViewPlugin,ViewUpdate,WidgetType} from '@codemirror/view';
import {t} from './i18n';
import type {Meeting} from './model';
import {noteWidgets} from './note-timing';
import {setPreview} from './editor-preview';

class Writing extends WidgetType {
 constructor(readonly text:string){super();}
 eq(other:Writing){return this.text===other.text;}
 toDOM(view:EditorView){
  const label=view.dom.ownerDocument.createElement('span');
  label.className='lm-timed-writing';
  label.textContent='✎ '+t('내 필기')+' · '+this.text;
  return label;
 }
}

// Decorations stay outside Markdown, clipboard, edit history and speaker anchors.
export function writingExtension(current:(view:EditorView)=>Meeting|undefined){
 return ViewPlugin.fromClass(class {
  decorations:DecorationSet=Decoration.none;
  meeting?:Meeting;
  constructor(view:EditorView){this.draw(view);}
  update(update:ViewUpdate){
   if(update.docChanged||this.meeting!==current(update.view)||update.transactions.some(tr=>tr.effects.some(effect=>effect.is(setPreview))))this.draw(update.view);
  }
  draw(view:EditorView){
   const m=this.meeting=current(view);
   this.decorations=m?.presentation==='document'&&m.noteTimings?.length
    ?Decoration.set(noteWidgets(m,view.state.doc.toString()).map(({at,text})=>
      Decoration.widget({widget:new Writing(text),side:1}).range(at)),true)
    :Decoration.none;
  }
 },{decorations:v=>v.decorations});
}
