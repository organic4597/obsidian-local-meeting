import {t as i18nT} from './i18n';
import {Segment} from './model';
export interface PlaybackBoundary {start:number;end:number;lastWordEnd:number|null;}
export interface PlaybackBoundaryOptions {leadMs?:number;tailMs?:number;maxDurationMs?:number;}
type BoundarySegment=Pick<Segment,'id'|'start'|'end'|'speaker'> & {text?:string};
/** Playback adds bounded padding without changing stored segment frames or crossing into another speaker's first word. */
export function segmentPlaybackRange(segment:BoundarySegment,segments:readonly BoundarySegment[],words:readonly {start:number;end:number}[]=[],options:PlaybackBoundaryOptions={}):PlaybackBoundary{
 const lead=options.leadMs??1000,tail=options.tailMs??1000,limit=options.maxDurationMs??30000;
 if(!Number.isFinite(segment.start)||!Number.isFinite(segment.end)||segment.start<0||segment.end<segment.start)throw new Error(i18nT('잘못된 재생 구간'));
 if(!Number.isFinite(lead)||!Number.isFinite(tail)||lead<0||tail<0||lead>10000||tail>10000||!Number.isFinite(limit)||limit<=0||limit>600000)throw new Error(i18nT('잘못된 재생 버퍼 범위'));
 const lastWordEnd=words.length?Math.max(...words.map(word=>word.end)):null;
 let start=Math.max(0,segment.start-lead),end=segment.end+tail;
 // Do not let trailing padding pull in the first word of a different speaker.
 const following=segments.filter(other=>other!==segment&&other.start>=segment.end&&other.speaker!==segment.speaker).sort((a,b)=>a.start-b.start)[0];
 if(following)end=Math.min(end,following.start);
 end=Math.min(end,start+limit);
 return {start,end:Math.max(start,end),lastWordEnd};
}
