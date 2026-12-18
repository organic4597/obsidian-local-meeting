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

import {noteWidgets,speechNotes} from '../src/note-timing';
import {previewText,planPreviewCommit} from '../src/live-preview';
const at=(audioMs:number)=>({audioMs,wallMs:100000+audioMs,source:'capture-clock' as const,uncertaintyMs:300});

test('a delayed transcription catches up to the writing clock and only the final display links the note',()=>{
 const m=meeting();m.presentation='ghost';
 timeNoteDocument(m,'','자료 확인',ChangeSet.of({from:0,insert:'자료 확인'},0),at(6200));
 assert.deepEqual(timedNotes(m,'자료 확인')[0]?.overlappingSpeech,[]);
 assert.doesNotMatch(previewText(m),/자료 확인/);
 m.segments.push({id:'later',start:6000,end:7400,speaker:'manual',speakerLocked:true,text:'수정한 대사',textLocked:true});
 assert.match(previewText(m),/수정한 대사\n✎ .*자료 확인/);
 const plan=planPreviewCommit(m,'자료 확인');
 assert.equal(plan.after.split('자료 확인').length,2);
 assert.ok(!plan.after.includes('✎'));
 timeNoteDocument(m,'자료 확인',plan.after,plan.changes,null,false);
 Object.assign(m,{anchors:plan.anchors,noteSnapshot:plan.after,presentation:'document'});
 const atEnd=plan.anchors!.later!.to;
 assert.deepEqual(noteWidgets(m,plan.after),[{at:atEnd,text:'자료 확인'}]);
 assert.deepEqual(noteWidgets(m,'추가\n'+plan.after),[{at:atEnd+3,text:'자료 확인'}]);
 assert.deepEqual(noteWidgets(m,plan.after.replace('자료 확인','')),[]);
 assert.equal(m.segments[1]?.speakerLocked,true);
 assert.equal(m.segments[1]?.textLocked,true);
 assert.equal(m.noteTimings?.length,1);
});

test('adjacent turns, silence and speaker splits use audio ranges without guessing or duplication',()=>{
 const m=meeting();
 m.segments.push({id:'b',start:3000,end:5000,speaker:'b',text:'답변'});
 timeNoteDocument(m,'','가',ChangeSet.of({from:0,insert:'가'},0),at(3000));
 assert.deepEqual(timedNotes(m,'가')[0]?.overlappingSpeech,['b']);
 timeNoteDocument(m,'가','가나',ChangeSet.of({from:1,insert:'나'},1),at(3800));
 m.segments.splice(1,1,{id:'b1',start:3000,end:3400,speaker:'b',text:'답'},{id:'b2',start:3400,end:5000,speaker:'c',text:'변'});
 assert.deepEqual(timedNotes(m,'가나')[0]?.overlappingSpeech,['b1','b2']);
 assert.deepEqual([...speechNotes(m,'가나')],[['b1',['가나']]]);
 m.anchors={b1:{from:0,to:0,deleted:true}};
 assert.deepEqual([...speechNotes(m,'가나')],[['b2',['가나']]]);
 timeNoteDocument(m,'가나','가나\n',ChangeSet.of({from:2,insert:'\n'},2),at(5100));
 timeNoteDocument(m,'가나\n','가나\n질문',ChangeSet.of({from:3,insert:'질문'},3),at(5200));
 const notes=timedNotes(m,'가나\n질문');
 assert.equal(notes.length,2);
 assert.deepEqual(notes[1]?.overlappingSpeech,[]);
 assert.ok(notes[1]?.nearbySpeech.includes('b2'));
 assert.doesNotMatch(previewText(m),/질문/);
});

test('Korean composition replacement keeps the original timestamp across a speaker boundary',()=>{
 const m=meeting();
 m.segments.push({id:'next',start:3000,end:5000,speaker:'b',text:'다음'});
 timeNoteDocument(m,'','ㅁ',ChangeSet.of({from:0,insert:'ㅁ'},0),at(2900));
 timeNoteDocument(m,'ㅁ','메',ChangeSet.of({from:0,to:1,insert:'메'},1),at(3100));
 const notes=timedNotes(m,'메');
 assert.equal(notes.length,1);
 assert.equal(notes[0]?.start,2900);
 assert.equal(notes[0]?.end,3100);
 assert.deepEqual(notes[0]?.overlappingSpeech,['s','next']);
 assert.deepEqual([...speechNotes(m,'메')],[['s',['메']]]);
});
