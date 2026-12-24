import {isObject} from './json-value';
import {AudioPermissions,normalizeAudioPermissions} from './audio-permissions';

export interface AudioList {apps:AudioOption[];permissions:AudioPermissions|null;}
export interface AudioWindow {title:string;thumbnailPath?:string}
export interface AudioOption {
  id:string;
  name:string;
  bundleId?:string;
  appPid?:number;
  iconPath?:string;
  pids:number[];
  windows:AudioWindow[];
}

const MAX_APPS=100;
const MAX_PIDS=64;
const MAX_WINDOWS=8;
const MAX_NAME=200;
const MAX_TITLE=300;
const MAX_PATH=2000;

function text(value:unknown,max:number,required=false){
  if(typeof value!=='string')return undefined;
  const trimmed=value.trim();
  if(required&&!trimmed)return undefined;
  return trimmed?trimmed.slice(0,max):undefined;
}

function positivePid(value:unknown){
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>0?value:undefined;
}

export function normalizeAudioOptions(value:unknown):AudioOption[]{
  if(!Array.isArray(value))return [];
  const result:AudioOption[]=[];
  for(const raw of value){
    if(result.length>=MAX_APPS)break;
    if(!isObject(raw))continue;
    const name=text(raw.name,MAX_NAME,true);
    if(!name||!Array.isArray(raw.pids))continue;
    const pids:number[]=[];
    const seen=new Set<number>();
    for(const item of raw.pids){
      const pid=positivePid(item);
      if(pid===undefined||seen.has(pid))continue;
      seen.add(pid);
      pids.push(pid);
      if(pids.length>=MAX_PIDS)break;
    }
    if(!pids.length)continue;
    const bundleId=text(raw.bundleId,MAX_NAME);
    const id=text(raw.id,MAX_NAME)??(bundleId?`app:${bundleId}`:`app:${pids.join('.')}`);
    const appPid=positivePid(raw.appPid);
    const iconPath=text(raw.iconPath,MAX_PATH);
    const windows:AudioWindow[]=[];
    if(Array.isArray(raw.windows)){
      for(const item of raw.windows){
        if(windows.length>=MAX_WINDOWS)break;
        if(!isObject(item))continue;
        const title=text(item.title,MAX_TITLE,true);
        if(!title)continue;
        const thumbnailPath=text(item.thumbnailPath,MAX_PATH);
        windows.push(thumbnailPath?{title,thumbnailPath}:{title});
      }
    }
    result.push({
      id,
      name,
      ...(bundleId?{bundleId}:{}),
      ...(appPid!==undefined?{appPid}:{}),
      ...(iconPath?{iconPath}:{}),
      pids,
      windows,
    });
  }
  return result;
}

/** Accept both the legacy app array and the newer list object with permission status. */
export function normalizeAudioList(value:unknown):AudioList{
  if(Array.isArray(value))return {apps:normalizeAudioOptions(value),permissions:null};
  if(!isObject(value))return {apps:[],permissions:null};
  return {apps:normalizeAudioOptions(value.apps),permissions:normalizeAudioPermissions(value)};
}
