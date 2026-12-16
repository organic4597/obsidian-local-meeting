import {test} from 'node:test';import assert from 'node:assert/strict';
import ts from 'typescript';
import {mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join,relative} from 'node:path';
import {tmpdir} from 'node:os';
import {DEFAULT_LOCALE,availableLocales,configureLocales,getLocale,hasLocale,intlLocale,isGeneratedSpeakerName,isLocale,localeAsr,setLocale,t,tLocale,tf} from '../src/i18n';
import {EN} from '../src/i18n/en';

test('locale defaults to Korean and switches to English',()=>{
  setLocale('ko');
  assert.equal(DEFAULT_LOCALE,'ko');
  assert.equal(getLocale(),'ko');
  assert.equal(t('회의가 없습니다.'),'회의가 없습니다.');
  setLocale('en');
  assert.equal(getLocale(),'en');
  assert.equal(t('회의가 없습니다.'),'No meeting is loaded.');
  setLocale('ko');
});

test('locale validation, interpolation, and explicit locale are deterministic',()=>{
  assert.equal(isLocale('ko'),true);
  assert.equal(isLocale('en'),true);
  assert.equal(isLocale('ja'),false);
  assert.deepEqual(availableLocales().map(x=>x.id),['ko','en']);
  setLocale('en');
  assert.equal(t('필요한 항목: {items}',{items:'Python'}),'Required: Python');
  assert.equal(t('없는 번역 {value}',{value:'x'}),'없는 번역 x');
  assert.equal(tLocale('en','회의가 없습니다.'),'No meeting is loaded.');
  assert.equal(tLocale('ko','회의가 없습니다.'),'회의가 없습니다.');
  assert.match(tf`필요한 항목: ${'Python'}`,/Required: Python/);
  setLocale('ko');
});


test('runtime locale files extend the language selector without code changes',()=>{
  const dir=mkdtempSync(join(tmpdir(),'lm-i18n-'));
  try{
    writeFileSync(join(dir,'xx.json'),JSON.stringify({locale:'xx',label:'Test Language',asr:{code:'xx',name:'Xx'},messages:{'회의가 없습니다.':'No meetings (test)','화자 ':'화자 '}}));
    configureLocales([dir]);
    assert.equal(hasLocale('xx'),true);
    assert.equal(isLocale('xx'),true);
    assert.deepEqual(availableLocales().map(x=>x.id),['ko','en','xx']);
    assert.equal(availableLocales().find(x=>x.id==='xx')?.label,'Test Language');
    assert.deepEqual(localeAsr('xx'),{code:'xx',name:'Xx'});
    assert.equal(tLocale('xx','회의가 없습니다.'),'No meetings (test)');
    assert.equal(tLocale('xx','필요한 항목: {items}',{items:'Python'}),'Required: Python');
    setLocale('xx');
    assert.equal(getLocale(),'xx');
    assert.equal(t('회의가 없습니다.'),'No meetings (test)');
    assert.equal(intlLocale('xx'),'xx');
    assert.equal(isGeneratedSpeakerName('화자 12'),true);
    setLocale('ko');
  }finally{
    setLocale('ko');
    configureLocales([]);
    rmSync(dir,{recursive:true,force:true});
  }
});

test('locale file validation rejects mismatches and duplicate priority is deterministic',()=>{
  const first=mkdtempSync(join(tmpdir(),'lm-i18n-first-')),second=mkdtempSync(join(tmpdir(),'lm-i18n-second-'));
  try{
    writeFileSync(join(first,'xx.json'),JSON.stringify({locale:'xx',label:'First',messages:{'회의가 없습니다.':'First'}}));
    writeFileSync(join(second,'xx.json'),JSON.stringify({locale:'xx',label:'Second',messages:{'회의가 없습니다.':'Second'}}));
    writeFileSync(join(first,'bad.json'),JSON.stringify({locale:'yy',label:'Bad',messages:{}}));
    configureLocales([first,second]);
    assert.equal(availableLocales().find(x=>x.id==='xx')?.label,'First');
    assert.equal(tLocale('xx','회의가 없습니다.'),'First');
    assert.equal(hasLocale('yy'),false);
    assert.equal(hasLocale('bad'),false);
  }finally{
    configureLocales([]);
    rmSync(first,{recursive:true,force:true});
    rmSync(second,{recursive:true,force:true});
  }
});

test('English catalog covers every source-string UI and template key without Korean fallback',()=>{
  const root=process.cwd(),src=join(root,'src'),missing=new Set<string>();
  const files:string[]=[];
  const walk=(dir:string)=>{for(const entry of readdirSync(dir,{withFileTypes:true})){const path=join(dir,entry.name);if(entry.isDirectory())walk(path);else if(path.endsWith('.ts')&&!path.endsWith(join('i18n','en.ts')))files.push(path);}};
  walk(src);
  for(const file of files){
    const text=readFileSync(file,'utf8'),sf=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
    const add=(key:string)=>{if(!Object.prototype.hasOwnProperty.call(EN,key))missing.add(`${relative(root,file)}: ${key}`);};
    const visit=(node:ts.Node)=>{
      if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)){
        const name=node.expression.text,arg=name==='t'||name==='i18nT'?node.arguments[0]:name==='tLocale'?node.arguments[1]:undefined;
        if(arg&&ts.isStringLiteral(arg))add(arg.text);
      }
      if(ts.isTaggedTemplateExpression(node)&&ts.isIdentifier(node.tag)&&(node.tag.text==='tf'||node.tag.text==='i18nTf')){
        const template=node.template;
        if(ts.isNoSubstitutionTemplateLiteral(template))add(template.text);
        else add(template.head.text+template.templateSpans.map((span,index)=>`{${index}}`+span.literal.text).join(''));
      }
      ts.forEachChild(node,visit);
    };
    visit(sf);
  }
  assert.deepEqual([...missing],[]);
  assert.deepEqual(Object.entries(EN).filter(([,value])=>!value.trim()),[]);
  assert.deepEqual(Object.entries(EN).filter(([,value])=>/[가-힣]/.test(value)),[]);
  assert.deepEqual(Object.keys(EN).filter(key=>key.includes('{expr}')),[]);
  const placeholders=(value:string)=>[...value.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(match=>match[1]).sort();
  assert.deepEqual(Object.entries(EN).filter(([key,value])=>JSON.stringify(placeholders(key))!==JSON.stringify(placeholders(value))).map(([key])=>key),[]);
});
test('calendar helper requests carry the runtime locale directory',()=>{
  const calendar=readFileSync(join(process.cwd(),'src/calendar.ts'),'utf8');
  assert.match(calendar,/localeDir\?:string/);
  assert.match(calendar,/\.\.\.\(localeDir\?\{localeDir\}:\{\}\)/);
  assert.match(calendar,/this\.options\.localeDir/);
  assert.match(calendar,/openCalendarCandidate[\s\S]*?localeDir\?:string/);
  const main=readFileSync(join(process.cwd(),'src/main.ts'),'utf8');
  assert.match(main,/localeDirectory\(\)/);
  assert.match(main,/openCalendarCandidate\([\s\S]*?this\.localeDirectory\(\)/);
});
