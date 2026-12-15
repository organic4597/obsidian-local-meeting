import {test} from 'node:test';import assert from 'node:assert/strict';import {ChangeSet} from '@codemirror/state';
import {noteClock,timeNoteChanges,timeNoteDocument,timedNotes} from '../src/note-timing';import {Meeting} from '../src/model';
const meeting=():Meeting=>({id:'m',note:'n',directory:'/',started:'',speakers:{},segments:[{id:'s',start:1000,end:3000,speaker:'pending',text:'대사'}],rendered:{}});
test('note timing maps edits while keeping the transcript and original writing intact',()=>{const m=meeting(),clock={audioMs:2000,wallMs:100000,source:'capture-clock' as const,uncertaintyMs:300};timeNoteChanges(m,ChangeSet.of({from:0,insert:'필기'},0),clock);assert.equal(timedNotes(m,'필기')[0]?.nearbySpeech[0],'s');timeNoteChanges(m,ChangeSet.of({from:0,insert:'앞 '},2),null,false);assert.equal(timedNotes(m,'앞 필기')[0]?.text,'필기');timeNoteChanges(m,ChangeSet.of({from:2,to:4,insert:''},4),null);assert.equal(timedNotes(m,'앞 ').length,0);assert.equal(m.segments[0]?.text,'대사');});
test('clock uses captured samples rather than delayed transcription and rejects stale clocks',()=>{assert.equal(noteClock({samples:16000,sampleRate:16000,captureWallTimeMs:100000},100500)?.audioMs,1500);assert.equal(noteClock({samples:16000,sampleRate:16000,captureWallTimeMs:100000},120000),null);});

test('multiple editor instances do not double-map notes and offline edits are never given a recording time',async()=>{const {timeNoteDocument}=await import('../src/note-timing');const m=meeting(),c=ChangeSet.of({from:0,insert:'메모'},0),clock={audioMs:2000,wallMs:100000,source:'capture-clock' as const,uncertaintyMs:300};timeNoteDocument(m,'','메모',c,clock);timeNoteDocument(m,'','메모',c,clock);assert.equal(m.noteTimings?.length,1);assert.equal(timedNotes(m,'메모')[0]?.text,'메모');timeNoteDocument(m,'추가 메모','추가 메모!',ChangeSet.of({from:5,insert:'!'},5),{...clock,wallMs:103000});assert.equal(timedNotes(m,'추가 메모!')[0]?.text,'메모');assert.equal(m.noteTimings?.length,2);assert.equal(timedNotes(m,'추가 메모!')[1]?.text,'!');});

test('reading a closed or externally edited note rebases times without assigning a new capture time',()=>{const m=meeting();m.noteTimingSnapshot='메모';m.noteTimings=[{id:'a',from:0,to:2,start:1000,end:1000,updated:'now',source:'capture-clock',uncertaintyMs:300}];assert.equal(timedNotes(m,'추가 내용\n메모')[0]?.text,'메모');assert.equal(m.noteTimingSnapshot,'메모');assert.equal(timedNotes(m,'전부 교체').length,0);});

test('clock uses the system capture 16kHz output diagnostics and rejects incomplete diagnostics',()=>{
 const diagnostics={device:'기본 마이크 + 전체 시스템 오디오',sampleRate:16000,samples:3200,captureWallTimeMs:100000};
 const clock=noteClock(diagnostics,100200);assert.ok(clock);assert.equal(clock.audioMs,400);assert.equal(clock.source,'capture-clock');assert.ok(clock.uncertaintyMs>=300);
 assert.equal(noteClock({...diagnostics,captureWallTimeMs:undefined},100200),null);
 assert.equal(noteClock({...diagnostics,samples:NaN},100200),null);
});

test('only direct user writing during recording gets a note time; plugin and offline edits do not',()=>{
 const m=meeting(),clock={audioMs:5000,wallMs:100000,source:'capture-clock' as const,uncertaintyMs:300};
 timeNoteDocument(m,'','전사',ChangeSet.of({from:0,insert:'전사'},0),clock,false);
 assert.equal(m.noteTimings?.length??0,0);
 timeNoteDocument(m,'전사','전사내 필기',ChangeSet.of({from:2,insert:'내 필기'},2),clock,true);
 const timed=timedNotes(m,'전사내 필기');assert.equal(timed.length,1);assert.equal(timed[0]?.text,'내 필기');assert.equal(timed[0]?.start,5000);assert.equal(timed[0]?.end,5000);assert.equal(timed[0]?.uncertaintyMs,300);assert.deepEqual(timed[0]?.nearbySpeech,['s']);
 const withPlugin='전사내 필기(자동 전사)';
 timeNoteDocument(m,'전사내 필기',withPlugin,ChangeSet.of({from:6,insert:'(자동 전사)'},6),clock,false);
 assert.equal(timedNotes(m,withPlugin).length,1);
 const offline=withPlugin+'\n오프라인 메모';
 timeNoteDocument(m,withPlugin,offline,ChangeSet.of({from:withPlugin.length,insert:'\n오프라인 메모'},withPlugin.length),null,true);
 const afterOffline=timedNotes(m,offline);assert.equal(afterOffline.length,1);assert.equal(afterOffline[0]?.text,'내 필기');
});
