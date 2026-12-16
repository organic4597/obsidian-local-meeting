import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,readdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EN} from '../src/i18n/en';

const require=createRequire(import.meta.url);
const {loadLocaleFile,mergeLocaleFiles,placeholderErrors}=require('../scripts/locales.mjs') as {
  loadLocaleFile:(path:string)=>{locale:string;label:string;messages:Record<string,string>;worker:Record<string,string>;installer:Record<string,string>;native:Record<string,string>;asr?:{code:string;name:string}};
  mergeLocaleFiles:(paths:string[])=>Record<string,{locale:string;label:string}>;
  placeholderErrors:(file:unknown)=>{length:number};
};

test('locale source files are valid and include bundled English and worker/installer catalogs',()=>{
  const en=loadLocaleFile(join(process.cwd(),'locales/en.json'));
  assert.equal(en.locale,'en');
  assert.equal(en.label,'English');
  assert.equal(en.asr?.code,'en');
  assert.equal(en.messages['회의가 없습니다.'],'No meeting is loaded.');
  assert.equal(en.worker['회의가 없습니다.'],'No meeting is loaded.');
  assert.equal(en.installer['모델 준비: {repo}'],'Preparing model: {repo}');
  assert.deepEqual(en.messages,EN);
  const ko=loadLocaleFile(join(process.cwd(),'locales/ko.json'));
  assert.equal(ko.locale,'ko');
  assert.equal(ko.label,'한국어');
});

test('all locale files pass metadata and placeholder validation',()=>{
  for(const name of readdirSync(join(process.cwd(),'locales')).filter(name=>name.endsWith('.json'))){
    const file=loadLocaleFile(join(process.cwd(),'locales',name));
    assert.equal(placeholderErrors(file).length,0,name);
  }
});

test('locale file validation rejects mismatches and bad maps',()=>{
  const dir=mkdtempSync(join(tmpdir(),'lm-locale-'));
  try{
    const file=join(dir,'xx.json');
    writeFileSync(file,JSON.stringify({locale:'yy',label:'X',messages:{}}));
    assert.throws(()=>loadLocaleFile(file),/does not match/);
    writeFileSync(file,JSON.stringify({locale:'xx',label:'X',messages:{'a':'{0}','b':'{1}'}}));
    assert.equal(loadLocaleFile(file).locale,'xx');
    const invalid=join(dir,'zz.json');
    writeFileSync(invalid,JSON.stringify({locale:'zz',label:'Z',messages:[]}));
    assert.throws(()=>loadLocaleFile(invalid),/messages must be an object/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});

test('merge keeps first locale and placeholder parity is checked',()=>{
  const dir=mkdtempSync(join(tmpdir(),'lm-locale-'));
  try{
    const other=mkdtempSync(join(tmpdir(),'lm-locale-'));
    const first=join(dir,'xx.json'),second=join(other,'xx.json');
    writeFileSync(first,JSON.stringify({locale:'xx',label:'First',messages:{'a':'A'}}));
    writeFileSync(second,JSON.stringify({locale:'xx',label:'Second',messages:{'a':'B'}}));
    const merged=mergeLocaleFiles([first,second]);
    assert.equal(merged.xx?.label,'First');
    const bad=join(dir,'bad.json');
    writeFileSync(bad,JSON.stringify({locale:'bad',label:'Bad',messages:{'hello {name}':'안녕'}}));
    assert.equal(placeholderErrors(loadLocaleFile(bad)).length,1);
  }finally{rmSync(dir,{recursive:true,force:true});}
});