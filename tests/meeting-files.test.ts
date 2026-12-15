import {test} from 'node:test';
import assert from 'node:assert/strict';
import {meetingNoteHeader} from '../src/meeting-files';

test('source-separated note header distinguishes local and remote counts',()=>{
  const text=meetingNoteHeader({started:'2026-12-15T00:00:00Z',folder:'회의록',metadata:{speakerCount:2,speakerCountMode:'exact',remoteSpeakerCount:3,remoteSpeakerCountMode:'maximum',audio:'system',sourceSeparated:true}});
  assert.match(text,/마이크 쪽 인원 설정: 2명 \(고정\)/);
  assert.match(text,/온라인 인원 설정: 3명 \(최대\)/);
});

test('source-separated note header shows automatic estimation for zero remote count',()=>{
  const text=meetingNoteHeader({started:'2026-12-15T00:00:00Z',folder:'회의록',metadata:{speakerCount:0,speakerCountMode:'maximum',remoteSpeakerCount:0,remoteSpeakerCountMode:'maximum',audio:'app',sourceSeparated:true}});
  assert.match(text,/마이크 쪽 인원 설정: 자동 추정/);
  assert.match(text,/온라인 인원 설정: 자동 추정/);
  assert.match(text,/마이크 \+ 선택한 앱/);
});

test('English note header localizes generated labels without changing meeting data',()=>{
  const text=meetingNoteHeader({started:'2026-12-16T01:02:03Z',folder:'Meetings',metadata:{speakerCount:2,speakerCountMode:'maximum',audio:'microphone'}},'en');
  assert.match(text,/^# 12-16 Meeting Notes/);
  assert.match(text,/Start: 2026-12-16 10:02:03/);
  assert.match(text,/Participants: 2 people \(max\)/);
  assert.match(text,/Recording: Microphone/);
  assert.match(text,/## Notes/);
  assert.doesNotMatch(text,/[가-힣]/);
});
