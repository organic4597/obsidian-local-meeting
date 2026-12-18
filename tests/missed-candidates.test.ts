import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Meeting,Retranscription} from '../src/model';
import {gapCandidates,buildMissedSegment,insertMissedSegment} from '../src/missed-candidates';

const meeting=():Meeting=>({id:'m',note:'m.md',directory:'/tmp/m',started:'',speakers:{community_1:'민수'},speakerClusters:{'community_1':'community_1'},segments:[{id:'s1',speaker:'community_1',start:0,end:1000,text:'기존 말'}],rendered:{}});
const candidate=(overrides:Partial<Retranscription>={}):Retranscription=>({id:'gap_000000001500_000000002500',kind:'gap',start:1500,end:2500,text:'누락된 응답',sourceText:'',reason:'누락 의심 구간',state:'candidate',speaker:'community_1',...overrides});

test('gap candidates honor dismissed and applied decisions across reloads',()=>{
 const m=meeting();
 assert.equal(gapCandidates({'x':candidate()},m).length,1);
 m.retranscriptionDecisions={'x':'dismissed'};
 assert.equal(gapCandidates({'x':candidate()},m)[0]!.state,'dismissed');
 m.retranscriptionDecisions={'x':'applied'};
 assert.equal(gapCandidates({'x':candidate()},m).length,0);
 m.retranscriptionDecisions={};m.segments.push({id:'x',speaker:'unknown',start:1500,end:2500,text:'반영됨'});
 assert.equal(gapCandidates({'x':candidate()},m).length,0);
});
test('approving a missed candidate creates a stable segment in sorted position with mapped speaker',()=>{
 const m=meeting();m.missedCandidates=[candidate()];
 const segment=buildMissedSegment(m,m.missedCandidates![0]!);
 assert.equal(segment.id,'gap_000000001500_000000002500');assert.equal(segment.speaker,'community_1');assert.equal(segment.text,'누락된 응답');assert.equal(segment.textState,'stable');
 m.missedCandidates!.push(candidate({id:'gap_000000003000_000000004000',start:3000,end:4000}));
 insertMissedSegment(m,segment);insertMissedSegment(m,buildMissedSegment(m,m.missedCandidates![1]!));
 assert.deepEqual(m.segments.map(s=>s.start),[0,1500,3000]);
});
test('stale overlapping candidate is rejected and unknown speaker is not invented',()=>{
 const m=meeting();m.missedCandidates=[candidate({start:500,end:2000})];
 assert.throws(()=>buildMissedSegment(m,m.missedCandidates![0]!),/겹치는 발화/);
 m.missedCandidates=[candidate({speaker:'unmapped'})];
 assert.equal(buildMissedSegment(m,m.missedCandidates![0]!).speaker,'unknown');
 m.retranscriptionDecisions={x:'dismissed'};m.missedCandidates=[candidate({id:'x',state:'dismissed'})];
 assert.throws(()=>buildMissedSegment(m,m.missedCandidates![0]!),/찾을 수 없습니다/);
});

test('candidate speaker label resolves refined meeting mapping for display',async()=>{
 const {missedSpeakerLabel}=await import('../src/missed-candidates');
 const m=meeting();
 assert.equal(missedSpeakerLabel(candidate(),m),'민수');
 m.speakers={auto_community_abc:'영희'};m.speakerClusters={community_1:'auto_community_abc'};
 assert.equal(missedSpeakerLabel(candidate(),m),'영희');
 assert.equal(missedSpeakerLabel(candidate({speaker:'unknown'}),m),'');
});
