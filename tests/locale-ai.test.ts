import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {configureLocales,setLocale} from '../src/i18n';
import {defaultAIPresets,localizeBuiltInPresets} from '../src/ai-presets';
import {aiSkills,aiSkillProfile,aiSkillInstructions,DEFAULT_AI_SKILLS} from '../src/ai-skills';
import {summaryInput,summaryMarkdown} from '../src/ai-summary';
import type {Meeting} from '../src/model';

function withLocale(messages:Record<string,string>,run:()=>void){
  const dir=mkdtempSync(join(tmpdir(),'lm-locale-ai-'));
  try{
    writeFileSync(join(dir,'xx.json'),JSON.stringify({locale:'xx',label:'Test',asr:{code:'xx',name:'Xx'},messages}));
    configureLocales([dir]);
    run();
  }finally{
    setLocale('ko');
    configureLocales([]);
    rmSync(dir,{recursive:true,force:true});
  }
}

test('built-in presets and skills use runtime locale files without overwriting customizations',()=>{
  withLocale({'팀 · 단체 회의':'XX Team Meeting','summarize-meeting · 회의 요약':'XX Summary'},()=>{
    const presets=defaultAIPresets('xx');
    assert.equal(presets[0]!.title,'XX Team Meeting');
    assert.ok(presets.every(p=>p.builtIn));
    const edited={...structuredClone(presets[0]!),title:'User title'};
    const custom={...structuredClone(presets[1]!),id:'custom_x',builtIn:false,title:'Custom'};
    const localized=localizeBuiltInPresets([edited,custom],'xx');
    assert.equal(localized[0]!.title,'User title');
    assert.equal(localized[1]!.title,'Custom');
    const skills=aiSkills('xx');
    assert.equal(skills[0]!.name,'XX Summary');
    assert.doesNotMatch(skills[0]!.instructions,/[가-힣]/);
    assert.notEqual(aiSkillProfile(DEFAULT_AI_SKILLS,'xx').hash,aiSkillProfile(DEFAULT_AI_SKILLS,'en').hash);
    assert.doesNotMatch(aiSkillInstructions(aiSkillProfile(DEFAULT_AI_SKILLS,'xx'),'xx'),/[가-힣]/);
  });
});

test('summary input and markdown use the runtime locale',()=>{
  withLocale({'회의 정리':'XX Meeting Summary','회의일':'XX Meeting date','요약':'XX Summary','결정사항':'XX Decisions','할 일':'XX Tasks','일정 후보':'XX Events','확인할 사항':'XX Questions','원문 보기':'XX View original'},()=>{
    const meeting:Meeting={id:'m',note:'note.md',directory:'/tmp/m',started:'2026-12-16T00:00:00Z',speakers:{},segments:[{id:'a',start:0,end:1000,text:'Hello',speaker:'local_1'}],rendered:{}};
    const input=summaryInput(meeting,'# Meeting',undefined,undefined,'xx');
    assert.equal(input.locale,'xx');
    assert.notEqual(input.sourceHash,summaryInput(meeting,'# Meeting',undefined,undefined,'en').sourceHash);
    const result={sourceHash:input.sourceHash,model:'test',created:'now',value:{summary:'Summary',decisions:[],tasks:[],events:[],openQuestions:[],terms:[],speakerSummaries:[]}};
    const md=summaryMarkdown(result,input,'note.md');
    assert.match(md,/# XX Meeting Summary/);
    assert.match(md,/## XX Summary/);
    assert.match(md,/## XX Decisions/);
    assert.match(md,/## XX Tasks/);
    assert.match(md,/## XX Events/);
    assert.match(md,/## XX Questions/);
  });
});