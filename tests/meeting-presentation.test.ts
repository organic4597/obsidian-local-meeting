import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Meeting} from '../src/model';
import {participantIds,candidateGroups,reviewGroups,compactStatus,numberCandidateGroups,speakerModelSummary,speakerDetectionSummary,speakerProcessingSummary} from '../src/meeting-presentation';
const base:Meeting={id:'m',note:'m.md',directory:'/tmp',started:'',speakers:{speaker_1:'진행자',final_old:'새 화자 4',final_named:'개발자'},segments:[{id:'a',text:'대사',speaker:'final_old',start:0,end:1,reviewReasons:['새로 분리된 화자 이름 확인 필요']}],rendered:{}};
test('unconfirmed legacy clusters are separated without modifying names or dialogue',()=>{const m=structuredClone(base),before=structuredClone(m);assert.deepEqual(participantIds(m),['final_old','speaker_1','final_named']);assert.equal(candidateGroups(m).length,1);assert.deepEqual(m,before);m.segments[0]!.speakerLocked=true;assert.ok(participantIds(m).includes('final_old'));});
test('hundreds of repeated flags become a small number of groups without deleting review data',()=>{const m=structuredClone(base);m.segments=Array.from({length:100},(_,i)=>({id:String(i),text:'네',speaker:'overlap',start:i*1000,end:i*1000+500,reviewReasons:['종료 후 동시 발언 확인 필요']}));assert.equal(reviewGroups(m).length,1);assert.equal(reviewGroups(m)[0]!.segments.length,100);assert.equal(m.segments.length,100);});
test('idle state reports ready or completed rather than zero queues and large review badges',()=>{assert.equal(compactStatus('대기',false,false,false,'',false),'준비');assert.equal(compactStatus('AI 정리 완료',false,false,false,'',true),'완료');assert.equal(compactStatus('녹음',true,false,false,'',true),'녹음 중');assert.equal(compactStatus('종료 후',true,true,false,'',true),'정리 중');assert.equal(compactStatus('오류',false,false,false,'실패',true),'오류');});

test('legacy unresolved clusters get distinct labels without changing ambiguous or locked text',()=>{const m=structuredClone(base);m.speakers={speaker_1:'화자 1'};m.speakerCandidates={candidate_a:{label:'미확정 음성 그룹',passId:'x'},candidate_b:{label:'미확정 음성 그룹',passId:'x'}};m.segments=[{id:'a',text:'수정한 내용',speaker:'unknown',start:0,end:1,candidates:[{speaker:'candidate_a',activity:.9,activeSeconds:1}]},{id:'b',text:'b',speaker:'unknown',start:1,end:2,candidates:[{speaker:'candidate_b',activity:.9,activeSeconds:1}]},{id:'c',text:'c',speaker:'unknown',speakerLocked:true,start:2,end:3,candidates:[{speaker:'candidate_a',activity:.9,activeSeconds:1}]},{id:'d',text:'d',speaker:'unknown',start:3,end:4,candidates:[{speaker:'candidate_b',activity:.5,activeSeconds:1}]}];assert.deepEqual(numberCandidateGroups(m),['a','b']);assert.equal(m.speakers.candidate_a,'화자 2');assert.equal(m.speakers.candidate_b,'화자 3');assert.equal(m.segments[0]!.text,'수정한 내용');assert.equal(m.segments[2]!.speaker,'unknown');assert.equal(m.segments[3]!.speaker,'unknown');assert.deepEqual(numberCandidateGroups(m),[]);});

test('source fallback summary shows automatic estimation and never shows online zero groups',()=>{
 const m={...structuredClone(base),sourceSeparated:true,speakerCount:2,speakerCountMode:'exact' as const,remoteSpeakerCount:3,remoteSpeakerCountMode:'exact' as const,speakerRefinement:{detected:2,expected:0,warning:'',processingSeconds:4}};
 assert.equal(speakerModelSummary(m),'자동 추정');
 assert.equal(speakerDetectionSummary(m),'2개 음성 그룹');
 assert.doesNotMatch(`${speakerModelSummary(m)} · ${speakerDetectionSummary(m)}`,/온라인/);
});
test('source-separated summary distinguishes microphone and online counts and detected groups',()=>{
 const m={...structuredClone(base),sourceSeparated:true,speakerCount:2,speakerCountMode:'maximum' as const,remoteSpeakerCount:3,remoteSpeakerCountMode:'exact' as const,speakerRefinement:{detected:1,expected:1,remoteDetected:2,warning:'',processingSeconds:4}};
 assert.equal(speakerModelSummary(m),'마이크 쪽 1명 상한 · 온라인 3명 고정');
 assert.equal(speakerDetectionSummary(m),'로컬 1개 음성 그룹 · 온라인 2개 음성 그룹');
});

test('speaker processing summary reuses detection wording and processing time',()=>{
 const fallback={...structuredClone(base),sourceSeparated:true,speakerRefinement:{detected:2,expected:0,warning:'',processingSeconds:4}};
 assert.equal(speakerProcessingSummary(fallback),'종료 후 2개 화자 구분 · 4.0초');
 const source={...structuredClone(base),sourceSeparated:true,speakerRefinement:{detected:1,expected:1,remoteDetected:2,warning:'',processingSeconds:4}};
 assert.equal(speakerProcessingSummary(source),'종료 후 로컬 1개 · 온라인 2개 화자 구분 · 4.0초');
});

test('removing a participant preserves words, transfers utterances and retains undo history',async()=>{const {removeParticipant}=await import('../src/meeting-presentation');const m=structuredClone(base);m.speakers={a:'화자 1',b:'김'};m.speakerCandidates={a:{label:'화자 1',passId:'pass'}};m.speakerClusters={community_00:'a'};m.segments=[{id:'a1',text:'직접 확인한 내용',speaker:'a',start:0,end:1000,candidates:[{speaker:'a',activity:1,activeSeconds:1}]}];assert.deepEqual(removeParticipant(m,'a','b'),['a1']);assert.equal(m.segments[0]!.text,'직접 확인한 내용');assert.equal(m.segments[0]!.speaker,'b');assert.equal(m.segments[0]!.history![0]!.before.speaker,'a');assert.equal(m.speakers.a,undefined);assert.deepEqual(m.segments[0]!.candidates,[]);assert.ok(m.speakerClusterConflicts!.includes('community_00'));});
test('removal refuses an edited or deleted anchor and makes no change',async()=>{const {removeParticipant}=await import('../src/meeting-presentation');const m=structuredClone(base);m.anchors={a:{from:0,to:2,locked:true}};const before=structuredClone(m);assert.throws(()=>removeParticipant(m,'final_old','unknown'),/직접 수정/);assert.deepEqual(m,before);});

test('restore only unchanged deleted audio-group assignments and preserve later edits',async()=>{const {removeParticipant,restoreDeletedGroups}=await import('../src/meeting-presentation');const m=structuredClone(base),pass='a'.repeat(64),id='candidate_'+pass.slice(0,16)+'_community_00';m.speakerPassId=pass;m.speakers={[id]:'화자 1',person:'이름'};m.speakerCandidates={[id]:{label:'화자 1',passId:pass}};m.speakerClusters={community_00:id};m.segments=[{id:'a',text:'원래 말',speaker:id,start:0,end:1000},{id:'b',text:'사용자 편집',speaker:id,start:1000,end:2000}];removeParticipant(m,id,'unknown');m.segments[1]!.text='이후 수정';assert.deepEqual(restoreDeletedGroups(m),['a']);assert.equal(m.segments[0]!.speaker,id);assert.equal(m.speakers[id],'화자 1');assert.equal(m.segments[1]!.speaker,'unknown');assert.equal(m.segments[1]!.text,'이후 수정');assert.equal(m.speakerClusters!.community_00,id);assert.deepEqual(restoreDeletedGroups(m),[]);});
