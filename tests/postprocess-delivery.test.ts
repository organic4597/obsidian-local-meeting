import {test} from 'node:test';import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';import {runInNewContext} from 'node:vm';import {createRequire} from 'node:module';import {join} from 'node:path';import {mkdtemp,rm,writeFile,readdir,mkdir} from 'node:fs/promises';import {tmpdir} from 'node:os';
import {summaryInput} from '../src/ai-summary';
const req=createRequire(join(process.cwd(),'package.json'));
const code=buildSync({entryPoints:['src/main.ts'],bundle:true,write:false,loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'},platform:'node',format:'cjs',external:['obsidian','electron','@codemirror/state','@codemirror/view']}).outputFiles![0]!.text;
class Base {static acceptFolder:string|undefined;app:unknown;manifest={version:'0.16.0',dir:'plugin'};constructor(app:unknown){this.app=app;}open(){const self=this as any;if(Base.acceptFolder&&self.value?.audio&&self.done){self.done({...self.value,folder:Base.acceptFolder});return;}self.onClose?.();}}
class File {extension='md';constructor(public path:string){}}
class Folder {constructor(public path:string){}}
function plugin(app:unknown){const module:{exports:any}={exports:{}};runInNewContext(code,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{AbstractInputSuggest:Base,Plugin:Base,PluginSettingTab:Base,ItemView:Base,Modal:Base,Notice:Base,TFile:File,TFolder:Folder,normalizePath:(s:string)=>s}:id==='electron'?{shell:{openExternal:async()=>{},showItemInFolder:()=>{}}}:req(id),structuredClone,Buffer,TextEncoder,TextDecoder,URL,process,setTimeout,clearTimeout,window:{setTimeout,clearTimeout}});const p:any=new module.exports.default(app);p.refresh=()=>{};return p;}
test('cached AI output can publish offline and recovers a create-before-receipt failure without duplicate or overwritten edits',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-ai-resume-'));try{const files=new Map([['meeting.md','직접 고친 원문과 필기']]);let creates=0;const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{assert.ok(!files.has(path));files.set(path,body);if(++creates===1)throw Error('write acknowledged too late');}}});p.editors={ready:async()=>true,find:()=>undefined};p.auth={status:async()=>{throw Error('offline: must use cache before login');}};p.saveMeeting=async()=>{};p.settings.aiModel='cached-model';p.meeting={id:'m',directory:root,note:'meeting.md',started:'2026-11-04T00:00Z',speakers:{},segments:[{id:'a',text:'원문',start:0,end:1000,speaker:'s1'}],rendered:{},speakerPassId:'a'.repeat(64),presentation:'document'};const input=summaryInput(p.meeting,files.get('meeting.md')!);await writeFile(p.summaryFile(root,input.sourceHash,'cached-model'),JSON.stringify({sourceHash:input.sourceHash,model:'cached-model',created:'2026-11-04',value:{summary:'정리',decisions:[],tasks:[],events:[],openQuestions:[],terms:[]}}));await assert.rejects(()=>p.generateSummary(),/write acknowledged/);await p.generateSummary();assert.equal(creates,1);assert.equal(files.size,2);const summary=p.meeting.aiSummary.note;files.set(summary,'직접 수정한 정리와 완료한 체크박스');await p.generateSummary();assert.equal(files.get(summary),'직접 수정한 정리와 완료한 체크박스');assert.equal(files.get('meeting.md'),'직접 고친 원문과 필기');assert.equal(creates,1);}finally{await rm(root,{recursive:true,force:true});}});
test('cancelling the real start flow never creates a session folder or changes the active meeting',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-cancel-'));try{const p=plugin({vault:{adapter:{getBasePath:()=>root}}});p.validate=()=>{};p.root=()=>root;p.settings.meetingFolder='회의록';const original={id:'existing'};p.meeting=original;await p.start();assert.equal(p.meeting,original);assert.deepEqual(await readdir(root),[]);assert.equal(p.settings.pendingStartDirectory,'');assert.equal(p.transitioning,false);}finally{await rm(root,{recursive:true,force:true});}});
test('switching a real plugin skill uses its own cached result and leaves the edited note, manual speaker and transcript intact',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-skill-publish-'));try{const files=new Map([['meeting.md','직접 고친 전사\n별도 필기']]);const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{assert.ok(!files.has(path));files.set(path,body);}}});p.editors={ready:async()=>true,find:()=>undefined};p.auth={status:async()=>{throw Error('must not contact provider');}};p.saveMeeting=async()=>{};p.saveData=async()=>{};p.settings.aiModel='cached';p.meeting={id:'m',directory:root,note:'meeting.md',started:'2026-11-11T00:00Z',speakers:{s1:'직접 지정한 이름'},segments:[{id:'a',text:'직접 고친 전사',start:0,end:1000,speaker:'s1',speakerLocked:true,textLocked:true}],rendered:{},speakerPassId:'a'.repeat(64),presentation:'document'};const original=structuredClone(p.meeting),seed=async(label:string)=>{const input=await p.currentInput();await writeFile(p.summaryFile(root,input.sourceHash,'cached'),JSON.stringify({skills:input.skills,sourceHash:input.sourceHash,model:'cached',created:'now',value:{summary:label,decisions:[],tasks:[],events:[],openQuestions:[],terms:[]}}));return input;};const first=await seed('전체 스킬');await p.generateSummary();const old=p.meeting.aiSummary.note;files.set(old,'사용자가 수정한 정리\n- [x] 완료한 할 일');await p.setAISkill('im-not-ai',false);assert.equal(await p.summaryChanged(),true);const changed=await seed('윤문 하나 끔');assert.notEqual(first.sourceHash,changed.sourceHash);await p.generateSummary();assert.notEqual(p.meeting.aiSummary.note,old);assert.match(files.get(p.meeting.aiSummary.note)!,/윤문 하나 끔/);assert.equal(files.get(old),'사용자가 수정한 정리\n- [x] 완료한 할 일');assert.equal(files.get('meeting.md'),'직접 고친 전사\n별도 필기');assert.deepEqual(p.meeting.segments,original.segments);assert.deepEqual(p.meeting.speakers,original.speakers);assert.equal(await p.summaryChanged(),false);}finally{await rm(root,{recursive:true,force:true});}});
test('skill saves are serialized, roll back on persistence failure and cannot change an active summary',async()=>{const p=plugin({});p.saveData=async()=>{};await Promise.all([p.setAISkill('im-not-ai',false),p.setAISkill('k-humanizer',false)]);assert.equal(p.settings.aiSkills['im-not-ai'],false);assert.equal(p.settings.aiSkills['k-humanizer'],false);p.saveData=async()=>{throw Error('disk full');};await assert.rejects(()=>p.setAISkill('im-not-ai',true),/disk full/);assert.equal(p.settings.aiSkills['im-not-ai'],false);p.summaryBusy=true;await assert.rejects(()=>p.setAISkill('k-humanizer',true),/끝난 뒤/);assert.equal(p.settings.aiSkills['k-humanizer'],false);await assert.rejects(()=>p.setAISkill('external-skill',true),/알 수 없는/);});
test('new grouped meetings ignore the legacy summary folder while old meetings retain their routing',()=>{const p=plugin({});p.settings.summaryFolder='이전 전용 폴더';const grouped={note:'회의록/11-11-14/회의록.md',filesInMeetingFolder:true};assert.equal(p.summaryDirectory(grouped),'회의록/11-11-14');grouped.note='이동한 폴더/11-11-14/회의록.md';assert.equal(p.summaryDirectory(grouped),'이동한 폴더/11-11-14');p.settings.summaryFolder='';assert.equal(p.summaryDirectory({note:'기존 회의/원문.md'}),'기존 회의');});
test('plugin initialization preserves every explicit all-off flag from saved settings',async()=>{const p=plugin({});const flags={'summarize-meeting':false,'stop-slop-ko':false,'im-not-ai':false,'k-humanizer':false};p.loadData=async()=>({aiSkills:flags});let saved:any;p.saveData=async(data:any)=>{saved=structuredClone(data);throw Error('stop before runtime initialization');};await assert.rejects(()=>p.onload(),/stop before runtime/);assert.deepEqual(saved.aiSkills,flags);assert.deepEqual({...p.settings.aiSkills},flags);});

test('accepting the actual start flow creates a grouped note in the selected folder before launching capture',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-grouped-start-'));try{await mkdir(join(root,'model'));await writeFile(join(root,'model/config.json'),'{}');const files=new Map<string,File|Folder>(),text=new Map<string,string>();let opened='',launched=0;const app={vault:{adapter:{getBasePath:()=>root},getAbstractFileByPath:(path:string)=>files.get(path),createFolder:async(path:string)=>{assert.ok(!files.has(path));const f=new Folder(path);files.set(path,f);return f;},create:async(path:string,body:string)=>{assert.ok(!files.has(path));const f=new File(path);files.set(path,f);text.set(path,body);return f;},read:async(f:File)=>text.get(f.path)!},workspace:{getLeaf:()=>({openFile:async(f:File)=>{opened=f.path;}})}};const p=plugin(app);p.settings.model=join(root,'model');p.validate=()=>{};p.root=()=>join(root,'audio');p.dictionary=()=>({request:async()=>({snapshot:{revision:'test'}})});p.saveMeeting=async()=>{};p.saveData=async()=>{};p.showPreview=()=>{};p.launch=()=>{assert.ok(files.get(p.meeting.note) instanceof File);assert.equal(p.settings.pendingStartDirectory,'');launched++;};Base.acceptFolder='직장/회의록';await p.start();assert.match(p.meeting.note,/^직장\/회의록\/\d{4}-\d{2}-\d{2}\/\d{2}-\d{2}\.md$/);assert.equal(p.meeting.filesInMeetingFolder,true);assert.equal(opened,p.meeting.note);assert.equal(p.summaryDirectory(p.meeting),p.meeting.note.slice(0,p.meeting.note.lastIndexOf('/')));assert.equal(launched,1);assert.equal(text.size,1);assert.equal(p.settings.meetingFolder,'직장/회의록');}finally{Base.acceptFolder=undefined;await rm(root,{recursive:true,force:true});}});

test('adding an existing scoped term links its real ID and preserves user aliases, disabled state and revision',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-existing-term-'));try{const {LocalDictionary}=await import('../src/dictionary');const dict=new LocalDictionary(join(process.cwd(),'.venv/bin/python'),join(process.cwd(),'worker/dictionary.py'),root,'test-vault');await dict.request({type:'save',term:{id:'user_term',canonical:'OCR',category:'technical',scope:{kind:'project',id:'project'},pronunciations:['오씨알'],observedErrors:[],contextTags:[],recognitionHint:false,postprocess:'suggest',confirmedByUser:true,enabled:false}});const before=(await dict.request({type:'list'})).terms;const p=plugin({});p.meeting={id:'meeting',directory:root};p.settings.dictionaryProject='project';p.dictionary=()=>dict;p.dictionaryChanged=async()=>{};const store=p.reviews();const result={sourceHash:'hash',model:'model',value:{decisions:[],tasks:[],events:[],openQuestions:[],terms:[{canonicalCandidate:'OCR',observedForms:['오씨알'],category:'abbreviation',evidence:[]}]}};const item=(await store.ensure(result))[0];await p.saveTermCandidate(item,'ocr','project');const saved=(await store.list(result))[0];assert.equal(saved.dictionaryTermId,'user_term');assert.equal(saved.dictionaryEnabled,false);assert.equal(saved.status,'accepted');assert.deepEqual((await dict.request({type:'list'})).terms,before);}finally{await rm(root,{recursive:true,force:true});}});
test('term save recovers a receipt failure without duplicates and remains accepted when propagation fails',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-term-retry-'));try{const {LocalDictionary}=await import('../src/dictionary');const dict=new LocalDictionary(join(process.cwd(),'.venv/bin/python'),join(process.cwd(),'worker/dictionary.py'),root,'test-vault');const p=plugin({});p.meeting={id:'meeting',directory:root};p.dictionary=()=>dict;p.dictionaryChanged=async()=>{throw Error('propagation failed');};const store=p.reviews();const result={sourceHash:'hash',model:'model',value:{decisions:[],tasks:[],events:[],openQuestions:[],terms:[{canonicalCandidate:'검증용어',observedForms:[],category:'technical',evidence:[]}]}};const item=(await store.ensure(result))[0];const update=store.update.bind(store);let fail=true;store.update=(...args:any[])=>{if(fail){fail=false;return Promise.reject(Error('receipt failure'));}return update(...args);};await assert.rejects(()=>p.saveTermCandidate(item,'검증용어','vault'),/receipt failure/);assert.equal((await dict.request({type:'list'})).terms.length,1);await p.saveTermCandidate(item,'검증용어','vault');assert.equal((await dict.request({type:'list'})).terms.length,1);assert.equal((await store.list(result))[0].status,'accepted');await p.saveTermCandidate(item,'검증용어','personal');const terms=(await dict.request({type:'list'})).terms;assert.equal(terms.length,2);assert.notEqual(terms[0]!.id,terms[1]!.id);}finally{await rm(root,{recursive:true,force:true});}});


test('speaker name save waits for persistence, rejects failures and preserves the previous manual data for retry',async()=>{const p=plugin({});const original={id:'meeting',speakers:{s1:'직접 정한 이름'},segments:[{id:'a',speaker:'s1',text:'직접 수정한 본문',speakerLocked:true}],voiceConfirmedSpeakers:['s1']};p.meeting=structuredClone(original);p.showError=()=>{};p.refresh=()=>{};p.invalidateVoiceForSpeaker=async()=>{};p.enrollVoiceSpeaker=async()=>{};let release!:()=>void;p.renderSegments=()=>new Promise<void>(resolve=>release=resolve);let done=false;const pending=p.updateSpeaker('s1','새 이름').then(()=>done=true);await new Promise(resolve=>setImmediate(resolve));assert.equal(done,false);release();await pending;assert.equal(p.meeting.speakers.s1,'새 이름');p.meeting=structuredClone(original);p.renderSegments=async()=>{throw Error('disk full');};await assert.rejects(()=>p.updateSpeaker('s1','실패할 이름'),/disk full/);assert.deepEqual(p.meeting,original);p.renderSegments=async()=>{};await p.updateSpeaker('s1','재시도 이름');assert.equal(p.meeting.speakers.s1,'재시도 이름');assert.equal(p.meeting.segments[0].text,'직접 수정한 본문');assert.equal(p.meeting.segments[0].speakerLocked,true);});

test('a closed editor cannot report a speaker rename as saved',async()=>{const p=plugin({vault:{getAbstractFileByPath:()=>new File('meeting.md')}});p.meeting={id:'m',note:'meeting.md',speakers:{s:'기존 이름'},segments:[],rendered:{},presentation:'document'};p.editors={ready:async()=>false};p.showError=()=>{};await assert.rejects(()=>p.updateSpeaker('s','저장되지 않은 이름'),/편집기가 준비/);assert.equal(p.meeting.speakers.s,'기존 이름');});

test('diarizationEnabled=false allows immediate summary generation without speakerPassId once committed',async()=>{const root=await mkdtemp(join(tmpdir(),'lm-nodia-summary-'));try{const files=new Map([['meeting.md','화자 구분 없이 확정된 전사 본문']]);const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{files.set(path,body);}}});p.editors={ready:async()=>true,find:()=>undefined};p.auth={status:async()=>{throw Error('offline: must use cache');}};p.saveMeeting=async()=>{};p.settings.aiModel='cached-model';p.meeting={id:'m',directory:root,note:'meeting.md',started:'2026-12-09T00:00Z',diarizationEnabled:false,transcriptMode:'text-only',speakers:{},segments:[{id:'a',text:'화자 구분 없이 확정된 전사 본문',start:0,end:2000,speaker:'pending'}],rendered:{},presentation:'document'};const input=summaryInput(p.meeting,files.get('meeting.md')!);await writeFile(p.summaryFile(root,input.sourceHash,'cached-model'),JSON.stringify({sourceHash:input.sourceHash,model:'cached-model',created:'2026-12-09',value:{summary:'고속 모드 요약 성공',decisions:[],tasks:[],events:[],openQuestions:[],terms:[]}}));await p.generateSummary();assert.equal(files.size,2);assert.match(files.get(p.meeting.aiSummary.note)!,/고속 모드 요약 성공/);}finally{await rm(root,{recursive:true,force:true});}});

test('aiProvider=local summarizes via localhost endpoint without touching OpenAI auth and reuses local cache offline',async()=>{
  const {createServer}=await import('node:http');
  let requests=0;
  const server=createServer((req,res)=>{
    requests++;
    if(req.method==='POST'&&req.url==='/v1/chat/completions'){
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({summary:'로컬 서버로 생성한 회의 요약',decisions:[{description:'로컬 LLM 도입 확정',evidence:['a']}],tasks:[],events:[],openQuestions:[],terms:[],speakerSummaries:[]})}}]}));
      return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address() as {port:number};
  const root=await mkdtemp(join(tmpdir(),'lm-local-llm-delivery-'));
  try{
    const files=new Map([['meeting.md','로컬 LLM 연결부 구현을 확정했습니다.']]);
    const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{files.set(path,body);}}});
    p.editors={ready:async()=>true,find:()=>undefined};
    p.auth={status:async()=>{throw Error('local provider must never call OpenAI auth');},access:async()=>{throw Error('local provider must never request OpenAI token');}};
    p.saveMeeting=async()=>{};
    p.saveData=async()=>{};
    p.settings.aiProvider='local';
    p.settings.localLlmUrl=`http://127.0.0.1:${address.port}/v1`;
    p.settings.localLlmModel='qwen2.5:7b';
    p.meeting={id:'m-local',directory:root,note:'meeting.md',started:'2026-12-09T00:00Z',diarizationEnabled:false,transcriptMode:'text-only',speakers:{},segments:[{id:'a',text:'로컬 LLM 연결부 구현을 확정했습니다.',start:0,end:2000,speaker:'pending'}],rendered:{},presentation:'document'};

    await p.generateSummary();
    assert.equal(requests,2);
    assert.equal(p.meeting.aiSummary.model,'local:qwen2.5:7b');
    assert.match(files.get(p.meeting.aiSummary.note)!,/로컬 서버로 생성한 회의 요약/);

    // Stop server and confirm second call reuses cached local summary without network.
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await p.generateSummary();
    assert.equal(requests,2);
  }finally{
    if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(root,{recursive:true,force:true});
  }
});

test('per-meeting preset override isolates global default, updates summaryChanged and preserves edited summary notes',async()=>{
  const root=await mkdtemp(join(tmpdir(),'lm-preset-override-'));
  try{
    const files=new Map([['meeting.md','면접 지원자와의 심층 인터뷰 내용입니다.']]);
    const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{assert.ok(!files.has(path));files.set(path,body);}}});
    p.editors={ready:async()=>true,find:()=>undefined};
    p.auth={status:async()=>{throw Error('must not contact provider');}};
    p.saveMeeting=async()=>{};
    p.saveData=async()=>{};
    p.settings.aiModel='cached';
    p.meeting={id:'m-override',directory:root,note:'meeting.md',started:'2026-12-09T00:00Z',speakers:{s1:'면접관'},segments:[{id:'a',text:'면접 지원자와의 심층 인터뷰 내용입니다.',start:0,end:2000,speaker:'s1'}],rendered:{},speakerPassId:'a'.repeat(64),presentation:'document'};

    assert.equal(p.settings.aiPresetMode,'auto');
    assert.equal(p.meetingPresetMode(),undefined);
    assert.equal(p.effectivePresetMode(),'auto');

    const seed=async(label:string,preset?:{id:string;title:string;mode:'auto'|'manual';hash:string})=>{
      const input=await p.currentInput();
      await writeFile(p.summaryFile(root,input.sourceHash,'cached'),JSON.stringify({skills:input.skills,...(preset?{preset}:{}),sourceHash:input.sourceHash,model:'cached',created:'now',value:{summary:label,sections:[{id:'key-points',title:'핵심 내용',items:[{description:label,evidence:['a']}]}],decisions:[],tasks:[],events:[],openQuestions:[],terms:[]}}));
      return input;
    };

    const first=await seed('자동 템플릿 요약',{id:'team-meeting',title:'팀 · 단체 회의',mode:'auto',hash:'h1'});
    await p.generateSummary();
    const firstNote=p.meeting.aiSummary.note;
    files.set(firstNote,'사용자가 직접 수정한 기존 요약 노트');
    assert.equal(await p.summaryChanged(),false);

    await p.setMeetingPresetMode('interview');
    assert.equal(p.meetingPresetMode(),'interview');
    assert.equal(p.effectivePresetMode(),'interview');
    assert.equal(p.settings.aiPresetMode,'auto');
    assert.equal(await p.summaryChanged(),true);

    const second=await seed('면접 템플릿 요약',{id:'interview',title:'면접 · 인터뷰',mode:'manual',hash:'h2'});
    assert.notEqual(first.sourceHash,second.sourceHash);
    await p.generateSummary();
    assert.notEqual(p.meeting.aiSummary.note,firstNote);
    assert.equal(files.get(firstNote),'사용자가 직접 수정한 기존 요약 노트');
    assert.match(files.get(p.meeting.aiSummary.note)!,/템플릿: 면접 · 인터뷰/);
    assert.match(files.get(p.meeting.aiSummary.note)!,/면접 템플릿 요약/);
    assert.equal(await p.summaryChanged(),false);

    // Rollback on persistence failure & busy guard.
    p.saveMeeting=async()=>{throw Error('disk full');};
    await assert.rejects(()=>p.setMeetingPresetMode('retrospective'),/disk full/);
    assert.equal(p.meetingPresetMode(),'interview');
    p.saveMeeting=async()=>{};
    p.summaryBusy=true;
    await assert.rejects(()=>p.setMeetingPresetMode('retrospective'),/끝난 뒤/);
    assert.equal(p.meetingPresetMode(),'interview');

    // Global preset methods: setAIPresetMode, saveAIPresets, resetBuiltInPreset (busy guard + rollback + success).
    await assert.rejects(()=>p.setAIPresetMode('retrospective'),/끝난 뒤/);
    p.summaryBusy=false;
    await p.setAIPresetMode('retrospective');
    assert.equal(p.settings.aiPresetMode,'retrospective');
    const edited=structuredClone(p.settings.aiPresets);
    edited.find((x:any)=>x.id==='team-meeting').title='수정된 팀 회의';
    await p.saveAIPresets(edited);
    assert.equal(p.settings.aiPresets.find((x:any)=>x.id==='team-meeting').title,'수정된 팀 회의');
    await p.resetBuiltInPreset('team-meeting');
    assert.equal(p.settings.aiPresets.find((x:any)=>x.id==='team-meeting').title,'팀 · 단체 회의');
    p.saveData=async()=>{throw Error('disk full');};
    await assert.rejects(()=>p.setAIPresetMode('auto'),/disk full/);
    assert.equal(p.settings.aiPresetMode,'retrospective');
  }finally{
    await rm(root,{recursive:true,force:true});
  }
});

test('2-stage local LLM auto preset orchestration routes, generates preset markdown and reuses cache offline',async()=>{
  const {createServer}=await import('node:http');
  const bodies:any[]=[];
  const server=createServer((req,res)=>{
    let raw='';
    req.on('data',chunk=>{raw+=chunk;});
    req.on('end',()=>{
      if(req.method==='POST'&&req.url==='/v1/chat/completions'){
        const parsed=JSON.parse(raw);
        bodies.push(parsed);
        res.writeHead(200,{'content-type':'application/json'});
        if(bodies.length===1){
          res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({presetId:'interview',reason:'채용 면접 질의응답 형식입니다.'})}}]}));
        }else{
          res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({summary:'지원자의 분산 시스템 설계 경험을 확인했습니다.',sections:[{id:'star-cases',title:'핵심 경력 · 프로젝트 사례 (STAR 근거)',items:[{heading:'트래픽 장애 대응',description:'대규모 트래픽 장애를 10분 내 복구함',details:['캐시 계층 분리 및 오토스케일링'],evidence:['a']}]}],decisions:[],tasks:[{title:'2차 면접 일정 조율',assignee:'채용담당',due:null,evidence:['a']}],events:[],openQuestions:[],terms:[],speakerSummaries:[]})}}]}));
        }
        return;
      }
      res.writeHead(404);res.end();
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address() as {port:number};
  const root=await mkdtemp(join(tmpdir(),'lm-local-2stage-'));
  try{
    const files=new Map([['meeting.md','면접관: 가장 어려웠던 장애 대응 경험을 설명해 주세요. 지원자: 대규모 트래픽 장애를 10분 내 복구했습니다.']]);
    const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{assert.ok(!files.has(path));files.set(path,body);}}});
    p.editors={ready:async()=>true,find:()=>undefined};
    p.auth={status:async()=>{throw Error('local provider must not call OpenAI auth');}};
    p.saveMeeting=async()=>{};
    p.saveData=async()=>{};
    p.settings.aiProvider='local';
    p.settings.aiPresetMode='auto';
    p.settings.localLlmUrl=`http://127.0.0.1:${address.port}/v1`;
    p.settings.localLlmModel='qwen2.5:7b';
    p.meeting={id:'m-2stage',directory:root,note:'meeting.md',started:'2026-12-09T00:00Z',diarizationEnabled:false,transcriptMode:'text-only',speakers:{},segments:[{id:'a',text:'대규모 트래픽 장애를 10분 내 복구했습니다.',start:0,end:2000,speaker:'pending'}],rendered:{},presentation:'document'};

    await p.generateSummary();
    assert.equal(bodies.length,2);
    const stage1User=JSON.parse(bodies[0].messages[1].content);
    assert.ok(Array.isArray(stage1User.catalog)&&stage1User.catalog.length>=10);
    assert.equal(typeof stage1User.excerpt,'string');
    assert.match(bodies[1].messages[0].content,/<summary-preset id="interview"/);

    const saved=await p.currentSummary();
    assert.ok(saved?.preset);
    assert.equal(saved.preset.id,'interview');
    assert.equal(saved.preset.mode,'auto');
    assert.equal(saved.preset.reason,'채용 면접 질의응답 형식입니다.');

    const md=files.get(p.meeting.aiSummary.note)!;
    assert.match(md,/템플릿: 면접 · 인터뷰/);
    assert.match(md,/## 핵심 경력 · 프로젝트 사례 \(STAR 근거\)/);
    assert.match(md,/대규모 트래픽 장애를 10분 내 복구함/);

    // Second run uses cache with 0 network calls.
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await p.generateSummary();
    assert.equal(bodies.length,2);
  }finally{
    if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(root,{recursive:true,force:true});
  }
});

test('deleted custom preset ID in meeting.aiPresetMode falls back cleanly to auto',async()=>{
  const root=await mkdtemp(join(tmpdir(),'lm-deleted-preset-'));
  try{
    const files=new Map([['meeting.md','삭제된 커스텀 프리셋 폴백 테스트']]);
    const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{files.set(path,body);}}});
    p.editors={ready:async()=>true,find:()=>undefined};
    p.meeting={id:'m-deleted',directory:root,note:'meeting.md',started:'2026-12-09T00:00Z',aiPresetMode:'deleted-custom-id',speakers:{},segments:[{id:'a',text:'삭제된 커스텀 프리셋 폴백 테스트',start:0,end:1000,speaker:'s1'}],rendered:{},speakerPassId:'a'.repeat(64),presentation:'document'};

    assert.equal(p.meetingPresetMode(),'deleted-custom-id');
    assert.equal(p.effectivePresetMode(),'auto');
    const input=await p.currentInput();
    assert.equal(input.presetProfile?.mode,'auto');
  }finally{
    await rm(root,{recursive:true,force:true});
  }
});

test('createReviewedSummary preserves preset sections and title, and legacy v4 cached summary loads and publishes cleanly',async()=>{
  const root=await mkdtemp(join(tmpdir(),'lm-reviewed-preset-'));
  try{
    const files=new Map([['meeting.md','면접 및 검토 테스트 원문']]);
    const opened:string[]=[];
    const p=plugin({
      vault:{
        getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,
        read:async(f:File)=>files.get(f.path),
        create:async(path:string,body:string)=>{assert.ok(!files.has(path));files.set(path,body);}
      },
      workspace:{getLeaf:()=>({openFile:async(f:File)=>{opened.push(f.path);}})}
    });
    p.editors={ready:async()=>true,find:()=>undefined};
    p.auth={status:async()=>{throw Error('offline');}};
    p.saveMeeting=async()=>{};
    p.settings.aiModel='cached';
    p.meeting={id:'m-review',directory:root,note:'meeting.md',started:'2026-12-09T00:00Z',speakers:{s1:'면접관'},segments:[{id:'a',text:'면접 및 검토 테스트 원문',start:0,end:1000,speaker:'s1'}],rendered:{},speakerPassId:'a'.repeat(64),presentation:'document'};

    // Part 1: preset summary with sections + preset metadata -> createReviewedSummary preserves both.
    await p.setMeetingPresetMode('interview');
    const presetInput=await p.currentInput();
    await writeFile(p.summaryFile(root,presetInput.sourceHash,'cached'),JSON.stringify({
      skills:presetInput.skills,
      preset:{id:'interview',title:'면접 · 인터뷰',mode:'manual',hash:'preset-hash'},
      sourceHash:presetInput.sourceHash,
      model:'cached',
      created:'2026-12-09',
      value:{
        summary:'면접 요약 본문',
        sections:[{id:'star-evidence',title:'핵심 경력 · 사례 (STAR 근거)',items:[{description:'보존될 STAR 항목',evidence:['a']}]}],
        decisions:[],
        tasks:[{title:'유지할 할 일',assignee:'민수',due:null,evidence:['a']}],
        events:[],
        openQuestions:[],
        terms:[]
      }
    }));
    await p.generateSummary();
    await p.createReviewedSummary();
    const reviewedNote=p.meeting.aiSummary.note;
    assert.match(reviewedNote,/\(검토\)\.md$/);
    const reviewedMd=files.get(reviewedNote)!;
    assert.match(reviewedMd,/템플릿: 면접 · 인터뷰/);
    assert.match(reviewedMd,/## 핵심 경력 · 사례 \(STAR 근거\)/);
    assert.match(reviewedMd,/보존될 STAR 항목/);
    assert.match(reviewedMd,/유지할 할 일/);
    assert.equal(opened.at(-1),reviewedNote);

    // Part 2: legacy v4 cached summary (no sections, no preset) still loads and publishes cleanly.
    const legacyRoot=await mkdtemp(join(tmpdir(),'lm-legacy-v4-'));
    try{
      files.clear();
      files.set('legacy.md','레거시 v4 캐시 원문');
      p.meeting={id:'m-legacy',directory:legacyRoot,note:'legacy.md',started:'2026-11-04T00:00Z',speakers:{},segments:[{id:'a',text:'레거시 v4 캐시 원문',start:0,end:1000,speaker:'s1'}],rendered:{},speakerPassId:'a'.repeat(64),presentation:'document'};
      const legacyInput=summaryInput(p.meeting,files.get('legacy.md')!);
      await writeFile(p.summaryFile(legacyRoot,legacyInput.sourceHash,'cached'),JSON.stringify({
        sourceHash:legacyInput.sourceHash,
        model:'cached',
        created:'2026-11-04',
        value:{summary:'레거시 요약 내용',decisions:[{description:'레거시 결정',evidence:['a']}],tasks:[],events:[],openQuestions:[],terms:[]}
      }));
      await p.generateSummary();
      const loaded=await p.currentSummary();
      assert.equal(loaded?.preset,undefined);
      assert.equal(loaded?.value.sections,undefined);
      const legacyMd=files.get(p.meeting.aiSummary.note)!;
      assert.match(legacyMd,/레거시 요약 내용/);
      assert.match(legacyMd,/레거시 결정/);
      assert.doesNotMatch(legacyMd,/템플릿:/);
    }finally{
      await rm(legacyRoot,{recursive:true,force:true});
    }
  }finally{
    await rm(root,{recursive:true,force:true});
  }
});

test('changing global settings.aiPresetMode away from auto bypasses legacy v4 cache and generates with selected preset',async()=>{
  const {createServer}=await import('node:http');
  const bodies:any[]=[];
  const server=createServer((req,res)=>{
    let raw='';
    req.on('data',chunk=>{raw+=chunk;});
    req.on('end',()=>{
      if(req.method==='POST'&&req.url==='/v1/chat/completions'){
        bodies.push(JSON.parse(raw));
        res.writeHead(200,{'content-type':'application/json'});
        res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({summary:'전역 면접 템플릿으로 새로 생성한 요약',sections:[{id:'star-evidence',title:'핵심 경력 · 사례 (STAR 근거)',items:[{description:'신규 면접 근거 항목',evidence:['a']}]}],decisions:[],tasks:[],events:[],openQuestions:[],terms:[],speakerSummaries:[]})}}]}));
        return;
      }
      res.writeHead(404);res.end();
    });
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address() as {port:number};
  const root=await mkdtemp(join(tmpdir(),'lm-legacy-global-mode-'));
  try{
    const files=new Map([['meeting.md','면접 원문 내용입니다.']]);
    const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{assert.ok(!files.has(path));files.set(path,body);}}});
    p.editors={ready:async()=>true,find:()=>undefined};
    p.auth={status:async()=>{throw Error('local provider must not call OpenAI auth');}};
    p.saveMeeting=async()=>{};
    p.saveData=async()=>{};
    p.settings.aiProvider='local';
    p.settings.localLlmUrl=`http://127.0.0.1:${address.port}/v1`;
    p.settings.localLlmModel='qwen2.5:7b';
    p.meeting={id:'m-legacy-global',directory:root,note:'meeting.md',started:'2026-12-09T00:00Z',diarizationEnabled:false,transcriptMode:'text-only',speakers:{},segments:[{id:'a',text:'면접 원문 내용입니다.',start:0,end:2000,speaker:'pending'}],rendered:{},presentation:'document'};

    // Seed a legacy v4 cached summary on disk (without presetProfile) for local:qwen2.5:7b.
    const legacyInput=summaryInput(p.meeting,files.get('meeting.md')!);
    await writeFile(p.summaryFile(root,legacyInput.sourceHash,'local:qwen2.5:7b'),JSON.stringify({
      sourceHash:legacyInput.sourceHash,
      model:'local:qwen2.5:7b',
      created:'2026-11-04',
      value:{summary:'오래된 레거시 v4 요약',decisions:[],tasks:[],events:[],openQuestions:[],terms:[]}
    }));

    // User changes global default preset mode to 'interview' (meeting.aiPresetMode stays undefined).
    await p.setAIPresetMode('interview');
    assert.equal(p.meetingPresetMode(),undefined);
    await p.generateSummary();

    assert.equal(bodies.length,1);
    assert.match(bodies[0].messages[0].content,/<summary-preset id="interview"/);
    const md=files.get(p.meeting.aiSummary.note)!;
    assert.match(md,/템플릿: 면접 · 인터뷰/);
    assert.match(md,/전역 면접 템플릿으로 새로 생성한 요약/);
    assert.doesNotMatch(md,/오래된 레거시 v4 요약/);
    assert.equal(await p.summaryChanged(),false);
  }finally{
    if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(root,{recursive:true,force:true});
  }
});

test('legacy v4 cached meeting under default auto settings is not stale in summaryChanged, createReviewedSummary, or extractTerms until preset mode changes',async()=>{
  const {createServer}=await import('node:http');
  let extractCalls=0;
  const server=createServer((req,res)=>{
    if(req.method==='POST'&&req.url==='/v1/chat/completions'){
      extractCalls++;
      res.writeHead(200,{'content-type':'application/json'});
      res.end(JSON.stringify({choices:[{message:{role:'assistant',content:JSON.stringify({summary:'용어 추출용 요약',decisions:[],tasks:[],events:[],openQuestions:[],terms:[{canonicalCandidate:'OCR',observedForms:['OCR'],category:'abbreviation',evidence:['a']}],speakerSummaries:[]})}}]}));
      return;
    }
    res.writeHead(404);res.end();
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address() as {port:number};
  const root=await mkdtemp(join(tmpdir(),'lm-legacy-v4-sync-'));
  try{
    const files=new Map([['meeting.md','OCR 파이프라인 점검 회의 원문입니다.']]);
    const p=plugin({
      vault:{
        getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,
        read:async(f:File)=>files.get(f.path),
        create:async(path:string,body:string)=>{assert.ok(!files.has(path));files.set(path,body);}
      },
      workspace:{getLeaf:()=>({openFile:async()=>{}})}
    });
    p.editors={ready:async()=>true,find:()=>undefined};
    p.auth={status:async()=>{throw Error('local provider must not call OpenAI auth');}};
    p.saveMeeting=async()=>{};
    p.saveData=async()=>{};
    p.settings.aiProvider='local';
    p.settings.localLlmUrl=`http://127.0.0.1:${address.port}/v1`;
    p.settings.localLlmModel='qwen2.5:7b';
    p.meeting={id:'m-v4-sync',directory:root,note:'meeting.md',started:'2026-11-04T00:00Z',diarizationEnabled:false,transcriptMode:'text-only',speakers:{},segments:[{id:'a',text:'OCR 파이프라인 점검 회의 원문입니다.',start:0,end:1000,speaker:'pending'}],rendered:{},presentation:'document'};

    // Seed pre-preset v4 cached summary (without terms so extractTerms can run).
    const legacyInput=summaryInput(p.meeting,files.get('meeting.md')!);
    await writeFile(p.summaryFile(root,legacyInput.sourceHash,'local:qwen2.5:7b'),JSON.stringify({
      sourceHash:legacyInput.sourceHash,
      model:'local:qwen2.5:7b',
      created:'2026-11-04',
      value:{summary:'기존 v4 요약',decisions:[],tasks:[],events:[],openQuestions:[]}
    }));

    await p.generateSummary();
    assert.equal(extractCalls,0);
    assert.equal(await p.summaryChanged(),false);

    // createReviewedSummary must not mark stale or emit stale notice.
    await p.createReviewedSummary();
    assert.equal(p.meeting.aiSummary.stale,false);
    assert.doesNotMatch(files.get(p.meeting.aiSummary.note)!,/정리 중 원문이 변경됐습니다/);

    // extractTerms must not be blocked by summaryChanged().
    await p.extractTerms();
    assert.equal(extractCalls,1);
    const afterExtract=await p.currentSummary();
    assert.equal(afterExtract?.value.terms?.[0]?.canonicalCandidate,'OCR');

    // Changing global aiPresetMode away from auto flips summaryChanged() to true.
    await p.setAIPresetMode('interview');
    assert.equal(await p.summaryChanged(),true);
    await p.setAIPresetMode('auto');
    assert.equal(await p.summaryChanged(),false);

    // Setting a per-meeting override also flips summaryChanged() to true.
    await p.setMeetingPresetMode('interview');
    assert.equal(await p.summaryChanged(),true);
  }finally{
    if(server.listening)await new Promise<void>(resolve=>server.close(()=>resolve()));
    await rm(root,{recursive:true,force:true});
  }
});

test('locale change updates built-ins while preserving user edits, custom presets, and notes',async()=>{const p=plugin({});p.saveData=async()=>{};const untouched=structuredClone(p.settings.aiPresets[0]);untouched.enabledForAuto=false;const edited=structuredClone(p.settings.aiPresets[1]);edited.title='User edited title';const custom={...structuredClone(p.settings.aiPresets[2]),id:'custom_user',builtIn:false,title:'사용자 템플릿'};p.settings.aiPresets=[untouched,edited,custom];const note={id:'m',note:'meeting.md',directory:'/tmp/m',started:'2026-12-16T00:00:00Z',speakers:{},segments:[],rendered:{}};p.meeting=note;await p.setLocale('en');assert.equal(p.settings.locale,'en');assert.equal(p.settings.aiPresets[0].enabledForAuto,false);assert.doesNotMatch(p.settings.aiPresets[0].title,/[가-힣]/);assert.equal(p.settings.aiPresets[1].title,'User edited title');assert.equal(p.settings.aiPresets[2].title,'사용자 템플릿');assert.equal(p.meeting,note);});
