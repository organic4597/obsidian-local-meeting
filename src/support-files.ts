import {t as i18nT} from './i18n';
import {readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
const SEMVER=/^(\d+)\.(\d+)\.(\d+)(?:-[A-Za-z0-9.-]+)?$/;
function compareSemverDesc(a:string,b:string){
 const ma=SEMVER.exec(a),mb=SEMVER.exec(b);
 if(!ma||!mb)return b.localeCompare(a);
 for(let i=1;i<=3;i++){const diff=Number(mb[i])-Number(ma[i]);if(diff!==0)return diff;}
 return b.localeCompare(a);
}
/** Resolve user-installed support files. Prefers exact version, then latest installed companion, then plugin folder. Never installs or downloads code. */
export function supportFile(pluginDirectory:string,home:string,version:string,relative:string){
 if(!SEMVER.test(version))throw new Error(i18nT('지원 파일 버전이 올바르지 않습니다.'));
 if(!/^(worker|native)\//.test(relative)||relative.split('/').some(p=>!p||p==='.'||p==='..')||relative.includes('\\'))throw new Error(i18nT('지원 파일 경로가 올바르지 않습니다.'));
 const supportRoot=join(home,'Library','Application Support','obsidian-local-meeting','runtime','support');
 const exact=join(supportRoot,version,relative);
 const candidates=[exact];
 try{
  const installed=readdirSync(supportRoot).filter(name=>name!==version&&SEMVER.test(name)).sort(compareSemverDesc);
  for(const dir of installed)candidates.push(join(supportRoot,dir,relative));
 }catch{/* Support root may not exist yet. */}
 candidates.push(join(pluginDirectory,relative));
 for(const candidate of candidates)try{if(statSync(candidate).isFile())return candidate;}catch{/* Try next installed support location. */}
 return exact;
}
