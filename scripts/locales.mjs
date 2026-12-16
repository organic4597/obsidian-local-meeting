import {readFileSync} from 'node:fs';
import {basename,extname} from 'node:path';

const LOCALE_PATTERN=/^[A-Za-z0-9-]{2,35}$/;
const MAP_KEYS=['messages','worker','installer','native'];

function isMap(value){return !!value&&typeof value==='object'&&!Array.isArray(value);}
function stringMap(value,key,errors){
  if(value===undefined)return {};
  if(!isMap(value)){errors.push(`${key} must be an object`);return {};}
  const out={};
  for(const [source,translated] of Object.entries(value)){
    if(typeof translated!=='string'){errors.push(`${key}.${source} must be a string`);continue;}
    out[source]=translated;
  }
  return out;
}

/** Load and validate one locale file. Throws on invalid metadata or map shapes. */
export function loadLocaleFile(path){
  const raw=JSON.parse(readFileSync(path,'utf8'));
  if(!isMap(raw))throw new Error(`${path}: locale file must be an object`);
  const expected=basename(path,extname(path));
  const errors=[];
  if(typeof raw.locale!=='string'||!LOCALE_PATTERN.test(raw.locale))errors.push('invalid locale code');
  if(raw.locale!==expected)errors.push(`locale ${raw.locale} does not match file name ${expected}`);
  if(typeof raw.label!=='string'||!raw.label.trim())errors.push('label is required');
  if(raw.asr!==undefined&&(!isMap(raw.asr)||typeof raw.asr.code!=='string'||typeof raw.asr.name!=='string'))errors.push('asr must contain code and name strings');
  const file={locale:raw.locale,label:raw.label,asr:raw.asr,messages:{},worker:{},installer:{},native:{}};
  for(const key of MAP_KEYS)file[key]=stringMap(raw[key],key,errors);
  if(errors.length)throw new Error(`${path}: ${errors.join('; ')}`);
  return file;
}

/** Merge locale files in priority order; the first file for a locale wins. */
export function mergeLocaleFiles(paths){
  const merged={};
  for(const path of paths){
    const file=loadLocaleFile(path);
    if(!merged[file.locale])merged[file.locale]=file;
  }
  return merged;
}

/** Return placeholder names in a source/translated string. */
export function placeholders(value){
  return [...String(value).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(match=>match[1]).sort();
}

/** Validate translation placeholder parity for one locale file. */
export function placeholderErrors(file){
  const errors=[];
  for(const key of MAP_KEYS){
    for(const [source,translated] of Object.entries(file[key])){
      if(JSON.stringify(placeholders(source))!==JSON.stringify(placeholders(translated)))errors.push(`${file.locale}.${key}: ${source}`);
    }
  }
  return errors;
}