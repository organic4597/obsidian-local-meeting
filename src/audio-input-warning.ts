import {t as i18nT} from './i18n';
import {timestamp} from './model';

export interface InputErrorRange {startMs:number;endMs:number;status?:string;}
export const INPUT_WARNING_MARKER='<!-- local-meeting-input-warning -->';

export function parseInputErrorRanges(value:unknown):InputErrorRange[]{
 if(!Array.isArray(value))return [];
 const result:InputErrorRange[]=[];
 for(const item of value){
  if(!item||typeof item!=='object')continue;
  const raw=item as Record<string,unknown>,start=Number(raw.startMs),end=Number(raw.endMs);
  if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<start)continue;
  const status=typeof raw.status==='string'?raw.status.replace(/[\r\n]+/g,' ').trim().slice(0,80):undefined;
  result.push({startMs:Math.round(start),endMs:Math.round(end),...(status?{status}:{})});
  if(result.length>=100)break;
 }
 return result;
}

export function mergeInputErrorRanges(...groups:readonly (readonly InputErrorRange[])[]):InputErrorRange[]{
 const seen=new Set<string>(),result:InputErrorRange[]=[];
 for(const group of groups)for(const range of group){
  const key=`${range.startMs}:${range.endMs}:${range.status??''}`;
  if(seen.has(key))continue;
  seen.add(key);result.push(range);if(result.length>=100)return result;
 }
 return result;
}

export function appendInputWarning(note:string,ranges:readonly InputErrorRange[]):string{
 if(!ranges.length||note.includes(INPUT_WARNING_MARKER))return note;
 const lines=ranges.slice(0,20).map(range=>`> - ${timestamp(range.startMs)}–${timestamp(range.endMs)}${range.status?` · ${range.status}`:''}`);
 if(ranges.length>20)lines.push(`> - ${i18nT('외 {count}개', {count:ranges.length-20})}`);
 const block=`\n\n${INPUT_WARNING_MARKER}\n> [!warning] ${i18nT('확인 필요')} — ${i18nT('오디오 입력 오류')}\n> ${i18nT('아래 구간은 오디오 입력 오류로 원음이 끊겼을 수 있습니다. 재생해 확인해 주세요.')}\n${lines.join('\n')}\n`;
 return note.trimEnd()+block;
}
