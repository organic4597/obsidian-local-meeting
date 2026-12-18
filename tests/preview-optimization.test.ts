import {test} from 'node:test';
import assert from 'node:assert/strict';
import {previewChunks} from '../src/preview-text';
import {segmentPlaybackRange} from '../src/segment-playback';

test('preview chunk patch updates only the changing tail of long transcripts',()=>{
 const base='가'.repeat(2048)+'첫 번째 발언';
 const appended=base+' 그리고 이어지는 말';
 const patch=previewChunks(base,appended,512);
 assert.equal(patch.from,4);
 assert.equal(patch.chunks.length,1);
 assert.equal(patch.chunks[0],base.slice(2048)+' 그리고 이어지는 말');
 const rewritten=base.slice(0,2030)+'수정된 발언';
 const revision=previewChunks(base,rewritten,512);
 assert.equal(revision.from,3);
 assert.equal(revision.chunks.join(''),rewritten.slice(3*512));
 assert.equal(previewChunks(appended,appended,512).chunks.length,0);
 const shortened=previewChunks(appended,'짧음',512);
 assert.deepEqual(shortened,{from:0,chunks:['짧음']});
});

test('playback padding is separate from frames and never overlaps the next speaker',()=>{
 const segments=[
  {id:'a',speaker:'s1',start:10000,end:13000,text:'첫 답변'},
  {id:'b',speaker:'s2',start:13500,end:16000,text:'다음 발화'},
  {id:'c',speaker:'s1',start:20000,end:22000,text:'같은 화자 이어서'}
 ];
 const words=[{start:10400,end:12750}];
 const first=segmentPlaybackRange(segments[0]!,segments,words,{leadMs:1000,tailMs:1000});
 assert.deepEqual(first,{start:9000,end:13500,lastWordEnd:12750});
 const same=segmentPlaybackRange(segments[2]!,segments,[],{leadMs:1000,tailMs:1000});
 assert.deepEqual(same,{start:19000,end:23000,lastWordEnd:null});
 const nextDifferent=segmentPlaybackRange({id:'x',speaker:'s1',start:10000,end:12000,text:'x'},[
  {id:'x',speaker:'s1',start:10000,end:12000,text:'x'},
  {id:'y',speaker:'s2',start:12200,end:14000,text:'y'}
 ],[],{leadMs:0,tailMs:1000});
 assert.equal(nextDifferent.end,12200);
 const capped=segmentPlaybackRange(segments[2]!,segments,[],{leadMs:1000,tailMs:1000,maxDurationMs:1500});
 assert.equal(capped.end-capped.start,1500);
 assert.throws(()=>segmentPlaybackRange(segments[0]!,segments,[],{leadMs:-1}));
 assert.throws(()=>segmentPlaybackRange(segments[0]!,segments,[],{tailMs:10001}));
});

test('display timing deduplicates unchanged text and separates background updates without exporting text',async()=>{
 const {PreviewDisplayTrace}=await import('../src/preview-timing');
 const trace=new PreviewDisplayTrace();
 trace.markIpc(100);
 assert.equal(trace.record('m','첫 발화',{at:110,audioMs:1000,recordingMs:1800}),true);
 assert.equal(trace.record('m','첫 발화',{at:150,audioMs:1000,recordingMs:1900}),false);
 assert.equal(trace.record('m','',{at:160}),false);
 assert.equal(trace.record('m','첫 발화와 추가',{at:1200,audioMs:2000,recordingMs:3000}),true);
 assert.equal(trace.record('m','숨김 갱신',{at:1400,audioMs:2000,recordingMs:5000,hidden:true}),true);
 assert.equal(trace.record('m','다음 갱신',{at:2200,audioMs:4000,recordingMs:4500}),true);
 const summary=trace.summary();
 assert.equal(summary.firstDisplayCount,1);
 assert.equal(summary.foregroundUpdates,2);
 assert.equal(summary.backgroundUpdates,1);
 assert.equal(summary.updateIntervalMs.count,1);
 assert.equal(summary.updateIntervalMs.max,1000);
 assert.equal(summary.displayLagMs.count,3);
 const exported=JSON.stringify(trace.export());
 assert.doesNotMatch(exported,/첫 발화|추가|숨김|다음/);
 assert.doesNotMatch(exported,/m"/);
 assert.equal(trace.export().events[0]!.ipcToDisplayMs,10);
});
