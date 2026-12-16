import {mkdirSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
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

// Keep legacy worker/installer catalogs as generated compatibility copies.
writeFileSync(join(root,'worker/locales/en.json'),JSON.stringify(locales.en.worker,null,2)+'\n');
writeFileSync(join(root,'installer/locales/en.json'),JSON.stringify(locales.en.installer,null,2)+'\n');

for(const target of [join(root,'dist/locales'),join(root,'dist/support/locales')]){
  rmSync(target,{recursive:true,force:true});
  mkdirSync(target,{recursive:true});
  for(const file of Object.values(locales))writeFileSync(join(target,`${file.locale}.json`),JSON.stringify(file,null,2)+'\n');
}
console.log(`Validated ${Object.keys(locales).length} locale(s): ${Object.keys(locales).join(', ')}`);