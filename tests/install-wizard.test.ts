import {test} from 'node:test';
import assert from 'node:assert/strict';
import Module from 'node:module';

interface Listener { (...args:unknown[]):void; }

class FakeEl {
  tag:string;
  textContent='';
  value='';
  disabled=false;
  classes=new Set<string>();
  children:FakeEl[]=[];
  listeners=new Map<string,Listener[]>();
  constructor(tag:string, opts?:{text?:string;cls?:string;value?:string}){
    this.tag=tag;
    if(opts?.text)this.textContent=opts.text;
    if(opts?.cls)for(const c of opts.cls.split(/\s+/).filter(Boolean))this.classes.add(c);
    if(opts?.value!==undefined)this.value=opts.value;
  }
  addClass(c:string){this.classes.add(c);}
  empty(){this.children=[];this.textContent='';}
  createEl(tag:string, opts?:{text?:string;cls?:string;value?:string;attr?:Record<string,string>}){
    const el=new FakeEl(tag,opts);
    this.children.push(el);
    return el;
  }
  createDiv(opts?:{text?:string;cls?:string}){return this.createEl('div',opts);}
  addEventListener(type:string, fn:Listener){
    const list=this.listeners.get(type)??[];
    list.push(fn);
    this.listeners.set(type,list);
  }
  dispatch(type:string){for(const fn of this.listeners.get(type)??[])fn();}
  findAll(pred:(el:FakeEl)=>boolean):FakeEl[]{
    const out:FakeEl[]=[];
    const walk=(n:FakeEl)=>{if(pred(n))out.push(n);for(const c of n.children)walk(c);};
    walk(this);
    return out;
  }
  allText():string{
    return [this.textContent,...this.children.map(c=>c.allText())].filter(Boolean).join('\n');
  }
}

const notices:string[]=[];
class FakeModal {
  app:unknown;
  title='';
  modalEl=new FakeEl('div');
  contentEl=new FakeEl('div');
  closed=false;
  constructor(app:unknown){this.app=app;}
  setTitle(t:string){this.title=t;}
  open(){(this as unknown as {onOpen?:()=>void}).onOpen?.();}
  close(){this.closed=true;(this as unknown as {onClose?:()=>void}).onClose?.();}
}
class FakeNotice { constructor(msg:string){notices.push(msg);} }

// Install minimal obsidian stub before dynamically importing install-wizard.
const origLoad=(Module as unknown as {_load:(req:string,parent:unknown,isMain:boolean)=>unknown})._load;
(Module as unknown as {_load:(req:string,parent:unknown,isMain:boolean)=>unknown})._load=function(req,parent,isMain){
  if(req==='obsidian')return {App:class {},Modal:FakeModal,Notice:FakeNotice};
  return origLoad.call(this,req,parent,isMain);
};

const focusListeners=new Set<Listener>();
(globalThis as unknown as {window:{addEventListener:(t:string,f:Listener)=>void;removeEventListener:(t:string,f:Listener)=>void}}).window={
  addEventListener(t,f){if(t==='focus')focusListeners.add(f);},
  removeEventListener(t,f){if(t==='focus')focusListeners.delete(f);},
};

const fullAsset={
  name:'local-meeting-support-0.23.0-macos-arm64.zip',
  size:25_000_000,
  sha256:'a'.repeat(64),
  url:'https://github.com/organic4597/obsidian-local-meeting/releases/download/0.23.0/local-meeting-support-0.23.0-macos-arm64.zip',
};
const updateAsset={
  name:'local-meeting-update-0.23.0-macos-arm64.zip',
  size:500_000,
  sha256:'b'.repeat(64),
  url:'https://github.com/organic4597/obsidian-local-meeting/releases/download/0.23.0/local-meeting-update-0.23.0-macos-arm64.zip',
};
const manifest={
  schemaVersion:1 as const,
  id:'asr-diarization' as const,
  version:'1.1.0',
  pluginVersion:'0.23.0',
  recipeId:'macos-arm64-py311-transcribe2-community1-r1',
  asset:fullAsset,
  updateAsset,
  installLocation:'~/Library/Application Support/obsidian-local-meeting/runtime',
  models:{asr:{repo:'r',revision:'1'},diarization:{repo:'d',revision:'2'}},
};

test('wizard opens direct download without closing, shows HF links only for with-speakers, and auto-connects on focus',async()=>{
  notices.length=0;
  focusListeners.clear();
  const {BundleInstallWizardModal}=await import('../src/install-wizard');
  const opened:string[]=[];
  let checks=0;
  let openedPanel=false;
  let connected=false;

  const modal=new BundleInstallWizardModal({} as never,{
    getStatus:()=>({state:connected?'installed':'missing',required:'1.1.0',manifest}),
    getInstalled:()=>null,
    openMeeting:()=>{openedPanel=true;},
    getMessage:()=>'설치가 필요합니다.',
    openExternal:(u)=>opened.push(u),
    checkAndConnect:async()=>{
      checks+=1;
      connected=true;
      return {connected:true,autoDisabledDiarization:true,message:''};
    },
    onDismiss:()=>{},
  },'transcription-only') as unknown as FakeModal;

  modal.open();
  assert.equal(focusListeners.size,1);
  // Default transcription-only hides HF links.
  assert.equal(modal.contentEl.findAll(e=>e.tag==='button'&&e.textContent.includes('약관')).length,0);
  // Switching to with-speakers reveals HF links.
  const select=modal.contentEl.findAll(e=>e.tag==='select')[0];
  assert.ok(select);
  select.value='with-speakers';
  select.dispatch('change');
  assert.equal(modal.contentEl.findAll(e=>e.tag==='button'&&e.textContent.includes('약관')).length,1);

  // Clicking download opens direct asset URL and keeps modal open.
  const dl=modal.contentEl.findAll(e=>e.tag==='button'&&e.textContent.includes('설치 파일 다운로드'))[0];
  assert.ok(dl);
  dl.dispatch('click');
  assert.deepEqual(opened,[fullAsset.url]);
  assert.equal(modal.closed,false);

  // Returning focus triggers automatic check & shows auto-disabled diarization completion message.
  for(const fn of [...focusListeners])fn();
  await new Promise(r=>setTimeout(r,20));
  assert.equal(checks,1);
  assert.match(modal.contentEl.allText(),/설치 및 연결 완료/);
  assert.match(modal.contentEl.allText(),/화자 구분 사용을 자동으로 껐습니다/);

  const panel=modal.contentEl.findAll(e=>e.tag==='button'&&e.textContent==='회의록 패널 열기')[0];
  assert.ok(panel);
  panel.dispatch('click');
  assert.ok(openedPanel);
  assert.ok(modal.closed);
  assert.equal(focusListeners.size,0);
});

test('wizard shows retry message on failed check and selects lightweight update asset when compatible',async()=>{
  focusListeners.clear();
  const {BundleInstallWizardModal}=await import('../src/install-wizard');
  const opened:string[]=[];
  const modal=new BundleInstallWizardModal({} as never,{
    getStatus:()=>({state:'outdated',required:'1.1.0',installed:'1.0.0',manifest}),
    getInstalled:()=>({version:'1.0.0',recipeId:manifest.recipeId,mode:'asr-only'}),
    getMessage:()=>'업데이트가 필요합니다.',
    openExternal:(u)=>opened.push(u),
    checkAndConnect:async()=>({connected:false,autoDisabledDiarization:false,message:'아직 감지 안 됨'}),
    onDismiss:()=>{},
  },'transcription-only') as unknown as FakeModal;

  modal.open();
  assert.match(modal.contentEl.allText(),/Update Local Meeting Support\.command/);
  const dl=modal.contentEl.findAll(e=>e.tag==='button'&&e.textContent.includes('업데이트 파일 다운로드'))[0];
  assert.ok(dl);
  dl.dispatch('click');
  assert.deepEqual(opened,[updateAsset.url]);

  const checkBtn=modal.contentEl.findAll(e=>e.tag==='button'&&e.textContent.includes('연결 확인'))[0];
  assert.ok(checkBtn);
  checkBtn.dispatch('click');
  await new Promise(r=>setTimeout(r,20));
  assert.equal(modal.closed,false);
  assert.match(modal.contentEl.allText(),/아직 감지 안 됨/);
  modal.close();
});

test('plugin setup uses the disk image when present and keeps verified ZIP tools optional',async()=>{
  const {BundleInstallWizardModal}=await import('../src/install-wizard');
  const image={...fullAsset,name:fullAsset.name.replace('.zip','.dmg'),url:fullAsset.url.replace('.zip','.dmg')};
  const opened:string[]=[];
  const modal=new BundleInstallWizardModal({} as never,{
    getStatus:()=>({state:'missing',required:'1.1.0',manifest:{...manifest,diskImage:image}}),
    getInstalled:()=>null,getMessage:()=>'',
    openExternal:u=>opened.push(u),
    openDownloads:async()=>{opened.push('downloads');},
    openPrivacy:async()=>{opened.push('privacy');},
    checkAndConnect:async()=>({connected:false,autoDisabledDiarization:false,message:''}),
    onDismiss:()=>{},
  }) as unknown as FakeModal;
  modal.open();
  const click=(name:string)=>{const button=modal.contentEl.findAll(el=>el.tag==='button'&&el.textContent===name)[0];assert.ok(button,name);button.dispatch('click');};
  assert.doesNotMatch(modal.contentEl.allText(),/다운로드 폴더 열기|shasum/);
  click('설치 파일 다운로드');click('다운로드 폴더 열기');click('개인정보 보호 및 보안 열기');
  assert.deepEqual(opened,[image.url,'downloads','privacy']);
  click('ZIP으로 전환');
  assert.match(modal.contentEl.allText(),/shasum -a 256 -c/);
  click('설치 파일 다운로드');
  assert.equal(opened.at(-1),fullAsset.url);
  modal.close();
});

test('setup actions disappear once connected and reject unsafe command arguments',async()=>{
 const {showInstall,verifiedZipCommand}=await import('../src/installer-actions');
 assert.equal(showInstall('missing',false),true);
 assert.equal(showInstall('missing',true),false);
 for(const state of ['installed','unknown','outdated','incompatible'] as const)assert.equal(showInstall(state,false),false);
 assert.match(verifiedZipCommand(updateAsset,true)!,/Update Local Meeting Support\.command/);
 assert.equal(verifiedZipCommand(updateAsset,false),null);
 for(const asset of [{...fullAsset,name:'$(echo bad).zip'},{...fullAsset,sha256:'x'.repeat(64)},{...fullAsset,url:'https://example.org/download'}]){
   assert.equal(verifiedZipCommand(asset,false),null);
 }
});
