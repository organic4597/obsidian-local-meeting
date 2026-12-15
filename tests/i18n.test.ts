import {test} from 'node:test';import assert from 'node:assert/strict';
import ts from 'typescript';
import {readdirSync,readFileSync} from 'node:fs';
import {join,relative} from 'node:path';
import {DEFAULT_LOCALE,SUPPORTED_LOCALES,getLocale,isLocale,setLocale,t,tLocale,tf} from '../src/i18n';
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
  assert.deepEqual(SUPPORTED_LOCALES.map(x=>x.id),['ko','en']);
  setLocale('en');
  assert.equal(t('필요한 항목: {items}',{items:'Python'}),'Required: Python');
  assert.equal(t('없는 번역 {value}',{value:'x'}),'없는 번역 x');
  assert.equal(tLocale('en','회의가 없습니다.'),'No meeting is loaded.');
  assert.equal(tLocale('ko','회의가 없습니다.'),'회의가 없습니다.');
  assert.match(tf`필요한 항목: ${'Python'}`,/Required: Python/);
  setLocale('ko');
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