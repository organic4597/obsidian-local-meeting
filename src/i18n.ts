import {EN} from './i18n/en';

export type Locale='ko'|'en';
export const DEFAULT_LOCALE:Locale='ko';
export const SUPPORTED_LOCALES:readonly {id:Locale;label:string}[]=[
  {id:'ko',label:'한국어'},
  {id:'en',label:'English'},
];

type Vars=Record<string,string|number>;
const CATALOGS:Record<Locale,Record<string,string>>={ko:{},en:EN};
let active:Locale=DEFAULT_LOCALE;

export function isLocale(value:unknown):value is Locale{return value==='ko'||value==='en';}
export function setLocale(locale:Locale){active=locale;}
export function getLocale():Locale{return active;}
export function localeLabel(locale:Locale){return SUPPORTED_LOCALES.find(item=>item.id===locale)?.label??locale;}

function interpolate(template:string,vars?:Vars){return vars?template.replace(/\{(\w+)\}/g,(match:string,name:string)=>Object.prototype.hasOwnProperty.call(vars,name)?String(vars[name]):match):template;}
function valueText(value:unknown):string{return typeof value==='string'?value:typeof value==='number'||typeof value==='boolean'||typeof value==='bigint'?String(value):'';}

/** Translate a source string into the active locale. Korean is the source locale. */
export function t(source:string,vars?:Vars){return translate(active,source,vars);}

/** Tagged-template form for UI strings with interpolation. */
export function tf(strings:TemplateStringsArray,...values:unknown[]){const key=strings.reduce((acc,part,i)=>acc+part+(i<values.length?`{${i}}`:''),'');return translate(active,key).replace(/\{(\d+)\}/g,(match:string,index:string)=>{const value=values[Number(index)];return value===undefined?match:valueText(value);});}

/** Translate with an explicit locale for pure note/AI builders. */
export function tLocale(locale:Locale,source:string,vars?:Vars){return translate(locale,source,vars);}

/** Generated speaker labels are recognized in either locale without treating user names as generated. */
export function isGeneratedSpeakerName(value:string){return /^(?:화자|Speaker) \d+$/.test(value);}
export function isProvisionalSpeakerName(value:string){return /^(?:잠정 화자|Provisional Speaker) \d+$/.test(value);}
export function isNewSpeakerName(value:string){return /^(?:새 화자|New Speaker) \d+$/.test(value);}

function translate(locale:Locale,source:string,vars?:Vars){
  const template=locale==='ko'?source:(CATALOGS[locale][source]??source);
  return interpolate(template,vars);
}