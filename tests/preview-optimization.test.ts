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

test('actual rendered display timing separates requests, typing frames, background, manual scroll and sessions',async()=>{
 const {PreviewDisplayTrace}=await import('../src/preview-timing');
 const trace=new PreviewDisplayTrace();
 trace.markFirstVoiced('m',50);
 assert.equal(trace.request('m','첫 발화',{at:100,audioMs:1000,recordingMs:1800}),true);
 assert.equal(trace.rendered('m','',{at:105}),false);
 assert.equal(trace.rendered('m','첫 발화',{at:110}),true); // first valid visible letter
 assert.equal(trace.request('m','첫 발화',{at:115}),false); // unchanged model request
 assert.equal(trace.rendered('m','첫 발화',{at:130}),false); // no screen change after token recorded
 assert.equal(trace.request('m','첫 발화와 추가',{at:1100,audioMs:2000,recordingMs:3000}),true);
 assert.equal(trace.rendered('m','첫 발화',{at:1105}),false); // prefix unchanged: not a new visible update yet
 assert.equal(trace.rendered('m','첫 발화와',{at:1200}),true); // first visible content change for new request
 assert.equal(trace.rendered('m','첫 발화와 추가',{at:1230}),false); // typing frames for same request are ignored
 assert.equal(trace.request('m','숨김 갱신',{at:1300,audioMs:3000,recordingMs:4000}),true);
 assert.equal(trace.rendered('m','숨김 갱신',{at:1400,hidden:true}),true);
 assert.equal(trace.request('m','스크롤 갱신',{at:1500,audioMs:3500,recordingMs:4500}),true);
 assert.equal(trace.rendered('m','스크롤 갱신',{at:1600,manualScroll:true}),true);
 assert.equal(trace.request('m','다음 갱신',{at:2100,audioMs:4000,recordingMs:4500}),true);
 assert.equal(trace.rendered('m','다음 갱신',{at:2200}),true);
 const summary=trace.summary();
 assert.equal(summary.firstDisplayCount,1);
 assert.equal(summary.foregroundUpdates,2);
 assert.equal(summary.hiddenUpdates,1);
 assert.equal(summary.manualScrollUpdates,1);
 assert.equal(summary.firstDisplayLatencyMs.p95,60); // 110 - first voiced 50
 assert.equal(summary.firstUpdateIntervalMs.p95,1090); // first display -> first visible model update
 assert.equal(summary.updateIntervalMs.count,1); // 1200->2200; hidden/manual excluded
 assert.equal(summary.updateIntervalMs.max,1000);
 assert.equal(summary.displayLagMs.count,3);
 const exported=JSON.stringify(trace.export());
 assert.doesNotMatch(exported,/첫 발화|추가|숨김|스크롤|다음/);
 assert.doesNotMatch(exported,/"m"/);
 assert.equal(trace.export().events[0]!.requestedToVisibleMs,10);

 const sessions=new PreviewDisplayTrace();
 for(const [at,text] of [[100,'A1'],[200,'A2'],[300,'A3']] as const){sessions.request('A',text,{at:at-10});sessions.rendered('A',text,{at});}
 for(const [at,text] of [[1000,'B1'],[1100,'B2'],[1200,'B3']] as const){sessions.request('B',text,{at:at-10});sessions.rendered('B',text,{at});}
 const separate=sessions.summary();
 assert.equal(separate.firstDisplayCount,2);
 assert.equal(separate.updateIntervalMs.count,2);
 assert.equal(separate.updateIntervalMs.max,100);
 assert.equal(sessions.export('B').events.length,3);
 assert.equal(sessions.export('B').summary.firstDisplayCount,1);
 const finished=sessions.end('A');
 assert.equal(sessions.export('A').events.length,0);
 assert.equal(sessions.export('A').summary.firstDisplayCount,1);
 assert.equal(sessions.export('other').summary.firstDisplayCount,0);
 assert.equal(finished?.firstDisplayCount,1);
 assert.doesNotMatch(JSON.stringify(sessions.export()),/A1|A2|B1|B2/);

 const gaps=new PreviewDisplayTrace();
 gaps.request('g','초기',{at:10});gaps.rendered('g','초기',{at:20});
 gaps.request('g','확정',{at:900,final:true});gaps.rendered('g','확정',{at:910});
 gaps.request('g','다음 발화',{at:5000});gaps.rendered('g','다음 발화',{at:5010});
 assert.equal(gaps.summary().updateIntervalMs.count,0); // final output and silence gap are not continuous updates
});
