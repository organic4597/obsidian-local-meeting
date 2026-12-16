import {readdirSync,readFileSync} from 'node:fs';
import {basename,join} from 'node:path';
import {EN} from './i18n/en';

export type Locale=string;
export interface LocaleInfo {id:Locale;label:string;source:'builtin'|'file';asr?:{code:string;name:string};}
interface LocaleFile extends LocaleInfo {
  messages:Record<string,string>;
  worker:Record<string,string>;
  installer:Record<string,string>;
  native:Record<string,string>;
}

export const DEFAULT_LOCALE:Locale='ko';
const BUILTIN:readonly LocaleInfo[]=[
  {id:'ko',label:'한국어',source:'builtin'},
  {id:'en',label:'English',source:'builtin'},
];
const LOCALE_PATTERN=/^[A-Za-z0-9-]{2,35}$/;
const MAP_KEYS=['messages','worker','installer','native'] as const;
type Vars=Record<string,string|number>;
const fileLocales=new Map<string,LocaleFile>();
let active:Locale=DEFAULT_LOCALE;

function isMap(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function stringMap(value:unknown):Record<string,string>|null{
  if(value===undefined)return {};
  if(!isMap(value))return null;
  const out:Record<string,string>={};
  for(const [key,translated] of Object.entries(value)){
    if(typeof translated!=='string')return null;
    out[key]=translated;
  }
  return out;
}
function parseLocaleFile(path:string):LocaleFile|null{
  let raw:unknown;
  try{raw=JSON.parse(readFileSync(path,'utf8'));}catch{return null;}
  if(!isMap(raw))return null;
  const expected=basename(path,'.json');
  if(typeof raw.locale!=='string'||!LOCALE_PATTERN.test(raw.locale)||raw.locale!==expected)return null;
  if(typeof raw.label!=='string'||!raw.label.trim())return null;
  const asr=isMap(raw.asr)&&typeof raw.asr.code==='string'&&typeof raw.asr.name==='string'?{code:raw.asr.code,name:raw.asr.name}:undefined;
  if(raw.asr!==undefined&&!asr)return null;
  const maps:Record<string,Record<string,string>>={};
  for(const key of MAP_KEYS){const map=stringMap(raw[key]);if(!map)return null;maps[key]=map;}
  return {id:raw.locale,label:raw.label.trim(),source:'file',asr,messages:maps.messages!,worker:maps.worker!,installer:maps.installer!,native:maps.native!};
}

/** Load locale files in priority order. The first file for a locale wins. */
export function configureLocales(directories:string[]){
  fileLocales.clear();
  const seen=new Set<string>();
  for(const directory of directories){
    let entries:string[];
    try{entries=readdirSync(directory).filter(name=>name.endsWith('.json')).sort();}catch{continue;}
    for(const name of entries){
      const file=parseLocaleFile(join(directory,name));
      if(!file||seen.has(file.id))continue;
      seen.add(file.id);
      fileLocales.set(file.id,file);
    }
  }
  if(!hasLocale(active))active=DEFAULT_LOCALE;
}

export function availableLocales():LocaleInfo[]{
  const result:LocaleInfo[]=[];
  for(const builtin of BUILTIN){
    const file=fileLocales.get(builtin.id);
    result.push(file?{id:file.id,label:file.label,source:'file',asr:file.asr}:builtin);
  }
  for(const file of [...fileLocales.values()].sort((a,b)=>a.id.localeCompare(b.id))){
    if(file.id==='ko'||file.id==='en')continue;
    result.push({id:file.id,label:file.label,source:'file',asr:file.asr});
  }
  return result;
}
export function hasLocale(value:unknown):value is Locale{return typeof value==='string'&&(value==='ko'||value==='en'||fileLocales.has(value));}
export function isLocale(value:unknown):value is Locale{return hasLocale(value);}
export function setLocale(locale:Locale){active=hasLocale(locale)?locale:DEFAULT_LOCALE;}
export function getLocale():Locale{return active;}
export function localeLabel(locale:Locale){return availableLocales().find(item=>item.id===locale)?.label??locale;}
export function localeAsr(locale:Locale){return fileLocales.get(locale)?.asr??(locale==='ko'?{code:'ko',name:'Korean'}:locale==='en'?{code:'en',name:'English'}:undefined);}
export function intlLocale(locale:Locale){return locale==='ko'?'ko-KR':locale==='en'?'en-US':locale;}

function interpolate(template:string,vars?:Vars){return vars?template.replace(/\{(\w+)\}/g,(match:string,name:string)=>Object.prototype.hasOwnProperty.call(vars,name)?String(vars[name]):match):template;}
function valueText(value:unknown):string{return typeof value==='string'?value:typeof value==='number'||typeof value==='boolean'||typeof value==='bigint'?String(value):'';}

/** Translate a source string into the active locale. Korean is the source locale. */
export function t(source:string,vars?:Vars){return translate(active,source,vars);}

/** Tagged-template form for UI strings with interpolation. */
export function tf(strings:TemplateStringsArray,...values:unknown[]){const key=strings.reduce((acc,part,i)=>acc+part+(i<values.length?`{${i}}`:''),'');return translate(active,key).replace(/\{(\d+)\}/g,(match:string,index:string)=>{const value=values[Number(index)];return value===undefined?match:valueText(value);});}

/** Translate with an explicit locale for pure note/AI builders. */
export function tLocale(locale:Locale,source:string,vars?:Vars){return translate(locale,source,vars);}

function matchesLocalizedNumber(value:string,key:string){
  for(const locale of availableLocales()){
    const prefix=tLocale(locale.id,key);
    if(value.startsWith(prefix)&&/^\d+$/.test(value.slice(prefix.length)))return true;
  }
  return false;
}
/** Generated speaker labels are recognized in any installed locale without treating user names as generated. */
export function isGeneratedSpeakerName(value:string){return /^(?:화자|Speaker) \d+$/.test(value)||matchesLocalizedNumber(value,'화자 ');}
export function isProvisionalSpeakerName(value:string){return /^(?:잠정 화자|Provisional Speaker) \d+$/.test(value)||matchesLocalizedNumber(value,'잠정 화자 ');}
export function isNewSpeakerName(value:string){return /^(?:새 화자|New Speaker) \d+$/.test(value)||matchesLocalizedNumber(value,'새 화자 ');}

function translate(locale:Locale,source:string,vars?:Vars){
  const template=locale==='ko'?source:(fileLocales.get(locale)?.messages[source]??EN[source]??source);
  return interpolate(template,vars);
}