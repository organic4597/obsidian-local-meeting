import {t as i18nT} from './i18n';
import {readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
const SEMVER=/^(\d+)\.(\d+)\.(\d+)(?:-[A-Za-z0-9.-]+)?$/;
const COMPATIBILITY_MARKERS=['worker/i18n.py','worker/locales/en.json','locales/en.json'] as const;
function compareSemver(a:string,b:string){
 const ma=SEMVER.exec(a),mb=SEMVER.exec(b);
 if(!ma||!mb)return a.localeCompare(b);
 for(let i=1;i<=3;i++){const diff=Number(ma[i])-Number(mb[i]);if(diff!==0)return diff;}
 return 0;
}
function compareSemverDesc(a:string,b:string){return compareSemver(b,a);}
function supportRoots(pluginDirectory:string,home:string,version:string){
 const supportRoot=join(home,'Library','Application Support','obsidian-local-meeting','runtime','support');
 const roots=[join(supportRoot,version)];
 try{
  const installed=readdirSync(supportRoot).filter(name=>name!==version&&SEMVER.test(name)).sort(compareSemverDesc);
  for(const dir of installed)roots.push(join(supportRoot,dir));
 }catch{/* Support root may not exist yet. */}
 roots.push(pluginDirectory);
 return roots;
}
function hasFile(root:string,relative:string){try{return statSync(join(root,relative)).isFile();}catch{return false;}}
function compatibleSupportTree(root:string){return COMPATIBILITY_MARKERS.every(relative=>hasFile(root,relative));}
function validRelative(relative:string){return /^(worker|native|locales)\//.test(relative)&&!relative.split('/').some(p=>!p||p==='.'||p==='..')&&!relative.includes('\\');}
/** Resolve user-installed support files. Prefers exact version, then latest compatible companion, then plugin folder. Never installs or downloads code. */
export function supportFile(pluginDirectory:string,home:string,version:string,relative:string,requireCompatible=false){
 if(!SEMVER.test(version))throw new Error(i18nT('지원 파일 버전이 올바르지 않습니다.'));
 if(!validRelative(relative))throw new Error(i18nT('지원 파일 경로가 올바르지 않습니다.'));
 const roots=supportRoots(pluginDirectory,home,version),candidates=requireCompatible?roots.filter(compatibleSupportTree):roots;
 for(const root of candidates)if(hasFile(root,relative))return join(root,relative);
 return join(roots[0]!,relative);
}

/** Require every runtime file from one compatible support tree, never an old/new mixture. */
export function supportSetComplete(pluginDirectory:string,home:string,version:string,required:readonly string[]){
 if(!SEMVER.test(version))return false;
 return supportRoots(pluginDirectory,home,version).some(root=>required.every(relative=>validRelative(relative)&&hasFile(root,relative)));
}

export type SupportState='ok'|'missing'|'outdated'|'incompatible';
export interface SupportStatus {state:SupportState;required:string;installed?:string;}

/** Distinguish a missing support package from an installed-but-incompatible one. */
export function supportStatus(pluginDirectory:string,home:string,version:string,required:readonly string[]):SupportStatus{
 if(!SEMVER.test(version))return {state:'missing',required:version};
 if(supportRoots(pluginDirectory,home,version).some(root=>compatibleSupportTree(root)&&required.every(relative=>validRelative(relative)&&hasFile(root,relative))))return {state:'ok',required:version};
 const supportRoot=join(home,'Library','Application Support','obsidian-local-meeting','runtime','support');
 let installed:string[]=[];
 try{installed=readdirSync(supportRoot).filter(name=>SEMVER.test(name)).sort(compareSemverDesc);}catch{/* Support root may not exist yet. */}
 const latest=installed[0];
 if(!latest)return {state:'missing',required:version};
 return {state:compareSemver(latest,version)<0?'outdated':'incompatible',required:version,installed:latest};
}
