import {copyFileSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadLocaleFile,mergeLocaleFiles,placeholderErrors} from './locales.mjs';

const root=join(dirname(fileURLToPath(import.meta.url)),'..');
const sourceDir=join(root,'locales');
const files=readdirSync(sourceDir).filter(name=>name.endsWith('.json')).sort();
if(!files.length)throw new Error('No locale files found in locales/');
const paths=files.map(name=>join(sourceDir,name));
const locales=mergeLocaleFiles(paths);
const errors=[];
for(const file of Object.values(locales))errors.push(...placeholderErrors(file));
if(locales.ko?.locale!=='ko')errors.push('locales/ko.json is required');
if(locales.en?.locale!=='en')errors.push('locales/en.json is required');
if(errors.length)throw new Error(errors.join('\n'));

const enSource=join(root,'src/i18n/en.ts');
const text=readFileSync(enSource,'utf8');
const start=text.indexOf('{'),end=text.lastIndexOf('}');
if(start<0||end<start)throw new Error('Cannot parse src/i18n/en.ts');
const bundled=JSON.parse(text.slice(start,end+1));
if(JSON.stringify(bundled)!==JSON.stringify(locales.en.messages)){
  throw new Error('src/i18n/en.ts is out of sync with locales/en.json messages');
}

for(const target of [join(root,'dist/locales'),join(root,'dist/support/locales')]){
  rmSync(target,{recursive:true,force:true});
  mkdirSync(target,{recursive:true});
  for(const file of Object.values(locales))writeFileSync(join(target,`${file.locale}.json`),JSON.stringify(file,null,2)+'\n');
}
console.log(`Validated ${Object.keys(locales).length} locale(s): ${Object.keys(locales).join(', ')}`);