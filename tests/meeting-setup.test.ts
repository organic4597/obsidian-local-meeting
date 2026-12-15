import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {runInNewContext} from 'node:vm';

const requireRepo=createRequire(join(process.cwd(),'package.json'));
const code=buildSync({entryPoints:['src/meeting-setup.ts'],bundle:true,write:false,platform:'node',format:'cjs',external:['obsidian']}).outputFiles![0]!.text;
const module={exports:{} as Record<string,any>};
runInNewContext(code,{module,exports:module.exports,require:(id:string)=>id==='obsidian'?{Modal:class{},Setting:class{},setIcon:()=>{}}:requireRepo(id),process,Buffer,setTimeout,clearTimeout,URL,TextEncoder,TextDecoder});
const {speakerCountLabels,validateParticipantCounts}=module.exports;
const counts={count:1,mode:'exact',remoteCount:0,remoteMode:'exact'};

test('system and app audio use microphone-side speaker count labels',()=>{
  for(const audio of ['system','app'] as const){
    const labels=speakerCountLabels(audio);
    assert.match(labels.name,/마이크 쪽 인원/);
    assert.match(labels.desc,/온라인 소리는 별도 화자로 분석합니다\. 마이크 주변 인원을 입력하세요\./);
    assert.match(labels.modeName,/마이크 쪽 인원 적용 방식/);
    assert.match(labels.modeDesc,/마이크 소리에만 적용/);
  }
  const microphone=speakerCountLabels('microphone');
  assert.equal(microphone.name,'말할 수 있는 최대 인원');
  assert.equal(microphone.modeName,'화자 수 적용 방식');
});

test('online exact zero count is rejected only for system and app audio',()=>{
  assert.equal(validateParticipantCounts({audio:'microphone',...counts}),null);
  for(const audio of ['system','app'] as const){
    assert.match(validateParticipantCounts({audio,...counts})??'',/온라인 쪽 인원/);
    assert.equal(validateParticipantCounts({audio,count:1,mode:'exact',remoteCount:1,remoteMode:'exact'}),null);
    assert.equal(validateParticipantCounts({audio,count:1,mode:'exact',remoteCount:0,remoteMode:'maximum'}),null);
  }
});

test('microphone-only setup ignores invalid online settings but still validates local counts',()=>{
  assert.equal(validateParticipantCounts({audio:'microphone',count:2,mode:'maximum',remoteCount:99,remoteMode:'exact'}),null);
  assert.match(validateParticipantCounts({audio:'microphone',count:0,mode:'exact',remoteCount:1,remoteMode:'maximum'})??'',/상한은 0~32명/);
  assert.match(validateParticipantCounts({audio:'system',count:1,mode:'exact',remoteCount:33,remoteMode:'maximum'})??'',/온라인 쪽 인원/);
  assert.equal(validateParticipantCounts({audio:'system',diarizationEnabled:false,...counts}),null);
});
