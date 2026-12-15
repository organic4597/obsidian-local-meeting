# Source-Separated Capture and Diarization Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 시스템/앱 녹음에서 마이크와 온라인 오디오를 분리 보존하고, 마이크 쪽 인원수 설정을 적용해 로컬/온라인 화자를 섞지 않고 전사에 반영한다.

**Architecture:** 기존 모노 `recording.wav`와 ASR 큐는 유지하면서 `sources/microphone.wav`·`sources/system.wav`를 추가한다. Community-1은 소스별로 실행하고 출처가 다른 화자 ID를 붙여 하나의 `speaker_refinement` 이벤트로 병합한다. 기존 세션과 마이크 전용 녹음은 기존 경로를 그대로 사용한다.

**Tech Stack:** Python 3.11, numpy/scipy, Swift helper가 제공하는 48kHz Float32 인터리브 입력, Community-1/MPS, TypeScript, Obsidian

**Spec:** `docs/superpowers/specs/2026-12-15-source-separated-capture-design.md`

**Depends on:** `docs/superpowers/plans/2026-12-15-visual-app-picker.md`의 다중 PID 전달. 단, 소스 캡처 자체는 기존 `--pid`로도 테스트할 수 있다.

## Global Constraints

- `recording.wav`는 계속 16kHz 모노 PCM16이어야 한다.
- 소스 WAV는 16kHz 모노 PCM16이며 믹스와 샘플 수가 같아야 한다.
- 소스별 ASR을 실행하지 않는다. ASR은 기존 믹스 큐를 한 번만 사용한다.
- 시스템/앱 녹음의 `speakerCount`/`speakerCountMode`는 마이크 쪽 인원수다.
- 온라인 인원은 기본 `remoteSpeakerCount=0`, `remoteSpeakerCountMode='maximum'`으로 자동 추정한다.
- 음성 프로필 특징은 동의받은 로컬 마이크 소스에서만 추출한다. 온라인 상대 음성을 자동 등록하지 않는다.
- 소스 분리 모드의 실시간 잠정 화자 라벨은 끈다. 실시간 고스트 전사는 유지한다.
- 소스 파일 쓰기 실패를 조용히 무시하지 않는다.
- 브라우저 확장과 탭 단위 캡처는 구현하지 않는다.

## Review Focus

- 한쪽 소스 WAV만 남거나 길이가 다르면 믹스 기반 분석으로 폴백하고 진단에 남겨야 한다.
- 로컬과 온라인에서 같은 `SPEAKER_00`이 나와도 하나의 화자로 합쳐지면 안 된다.
- 마이크 인원 `exact=1`이 온라인 인원까지 1명으로 제한하면 안 된다.
- 소스 파일 쓰기 실패·디스크 부족이 성공한 녹음처럼 보이면 안 된다.
- 음성 프로필에 온라인 상대 목소리가 섞이면 안 된다.

---

### Task 1: 소스 WAV 라이터와 매니페스트

**Files:**
- Create: `worker/source_audio.py`
- Test: `tests/test_source_audio.py`

**Interfaces:**
- Consumes: `ContinuousWav` from `worker/recording.py`, `write_atomic` from `worker/quality.py`
- Produces:

```python
class SourceAudioWriter:
    def __init__(self, root, rate=16000)
    def append(self, microphone_pcm:bytes, system_pcm:bytes)
    def close(self)
    def abort(self)
    @property
    def frames(self) -> int

def read_source_manifest(root) -> dict | None
def valid_source_pair(root) -> bool
def source_digest(root) -> str
```

- [ ] **Step 1: Write the failing tests**

```python
import json, sys, tempfile, unittest, wave
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from source_audio import SourceAudioWriter, read_source_manifest, valid_source_pair, source_digest

class SourceAudioTest(unittest.TestCase):
    def test_writes_aligned_sources_and_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            w=SourceAudioWriter(tmp)
            w.append(b'\x01\x00'*160, b'\x02\x00'*160)
            w.append(b'\x03\x00'*160, b'\x04\x00'*160)
            w.close()
            from recording import ContinuousWav
            mix=ContinuousWav(Path(tmp)/'recording.wav')
            mix.append(b'\x00\x00'*320)
            mix.close()
            for name, expected in [('microphone',1),('system',2)]:
                with wave.open(str(Path(tmp)/'sources'/f'{name}.wav'),'rb') as audio:
                    self.assertEqual((audio.getnchannels(),audio.getsampwidth(),audio.getframerate(),audio.getnframes()),(1,2,16000,320))
            manifest=read_source_manifest(tmp)
            self.assertTrue(manifest['complete'])
            self.assertEqual(manifest['frames'],320)
            self.assertTrue(valid_source_pair(tmp))
            self.assertEqual(len(source_digest(tmp)),64)

    def test_incomplete_or_mismatched_sources_are_rejected(self):
        with tempfile.TemporaryDirectory() as tmp:
            w=SourceAudioWriter(tmp)
            w.append(b'\x01\x00'*160, b'\x02\x00'*160)
            w.abort()
            self.assertFalse(valid_source_pair(tmp))
            self.assertFalse(read_source_manifest(tmp)['complete'])
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_source_audio -v`
Expected: FAIL because `source_audio` does not exist.

- [ ] **Step 3: Implement `worker/source_audio.py`**

`SourceAudioWriter`는 `sources/microphone.wav`와 `sources/system.wav`를 `ContinuousWav`로 연다. 두 PCM의 바이트 길이가 다르면 `ValueError`를 발생시킨다. 생성 시 `sources.json`에 `schemaVersion:1`, `sampleRate:16000`, `channels`, `complete:false`를 쓰고, `close()`에서 두 파일을 모두 닫은 뒤 `complete:true`, `frames`, `createdAt`을 기록한다. 한쪽 닫기가 실패해도 다른 쪽을 닫고 매니페스트를 미완료로 남긴다. `abort()`는 파일을 닫고 `complete:false`를 유지한다.

`read_source_manifest()`는 JSON이 없거나 형식이 잘못되면 `None`을 반환한다. 매니페스트의 임의 경로를 신뢰하지 말고 소스 파일은 항상 고정 경로 `sources/microphone.wav`, `sources/system.wav`로 연다. `valid_source_pair()`는 `complete is True`, `frames`가 bool이 아닌 int인지, 마이크·시스템·`recording.wav` 세 파일이 모두 `(1,2,16000)` 형식이고 프레임 수가 같은지 확인한다. `source_digest()`는 두 고정 경로 파일 바이트의 SHA-256을 순서대로 계산한다.

- [ ] **Step 4: Run tests to verify they pass**

Run: `.venv/bin/python -m unittest tests.test_source_audio -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/source_audio.py tests/test_source_audio.py
git commit -m "feat(audio): add aligned source wav writer"
```

### Task 2: SystemCapture에서 소스를 분리 보존

**Files:**
- Modify: `worker/system_capture.py:18-24`
- Modify: `worker/system_capture.py:49-67`
- Test: `tests/test_system_capture.py`

**Interfaces:**
- Consumes: `SourceAudioWriter`, `read_source_manifest` from `worker/source_audio.py`
- Produces: `SystemCapture.diagnostics['sourceSeparated'] = True`, `sources/microphone.wav`, `sources/system.wav`

- [ ] **Step 1: Write the failing test**

```python
def test_writes_source_sidecars_aligned_with_mix(self):
    with tempfile.TemporaryDirectory() as tmp:
        h=self.helper(tmp,"""import struct,sys
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
block=struct.pack('<ff',.2,.4)*4800
for i in range(10):sys.stdout.buffer.write(block);sys.stdout.buffer.flush()
sys.stdin.readline()
""")
        events=[];c=SystemCapture(tmp,events.append,h,app_pid=123,seconds=2);c.start()
        deadline=time.monotonic()+5
        while c.diagnostics['samples']<16000 and time.monotonic()<deadline:time.sleep(.02)
        c.stop()
        with wave.open(str(Path(tmp)/'recording.wav'),'rb') as mix, wave.open(str(Path(tmp)/'sources/microphone.wav'),'rb') as mic, wave.open(str(Path(tmp)/'sources/system.wav'),'rb') as system:
            self.assertEqual(mix.getnframes(),mic.getnframes())
            self.assertEqual(mix.getnframes(),system.getnframes())
            import numpy as np
            self.assertAlmostEqual(float(np.frombuffer(mic.readframes(mic.getnframes()),dtype='<i2')[1000:].mean())/32767,.2,places=2)
            self.assertAlmostEqual(float(np.frombuffer(system.readframes(system.getnframes()),dtype='<i2')[1000:].mean())/32767,.4,places=2)
        from source_audio import read_source_manifest
        self.assertTrue(read_source_manifest(tmp)['complete'])
        self.assertTrue(c.diagnostics['sourceSeparated'])
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/python -m unittest tests.test_system_capture.SystemCaptureTest.test_writes_source_sidecars_aligned_with_mix -v`
Expected: FAIL because `sources/microphone.wav` is not created.

- [ ] **Step 3: Implement per-channel filtering and source writing**

`SystemCapture.start()`에서 `SourceAudioWriter(self.root)`를 만든다. `_read()`에서 `frames[:,0]`과 `frames[:,1]`을 각각 `sosfilt`로 필터링하고, 채널별 `zi`는 `(sos.shape[0], 2)`로 초기화한다. 기존 다운샘플 위상을 유지해 마이크·시스템·믹스의 샘플 수를 맞춘다.

각 블록에서 마이크/시스템 PCM16을 만든 뒤 `source_writer.append()`를 호출하고, 기존 믹스 PCM은 `self.callback()`으로 보낸다. 정상 종료 시 `source_writer.close()`, 예외 시 `source_writer.abort()`를 호출한다. `start()`의 기존 예외 경로에서도 `source_writer.abort()`를 호출한다. 소스 라이터 생성·쓰기 실패는 `self.error`로 전파해 녹음을 중단한다.

- [ ] **Step 4: Run tests**

Run: `.venv/bin/python -m unittest tests.test_system_capture tests.test_source_audio -v`
Expected: PASS, including the existing mono mix test.

- [ ] **Step 5: Commit**

```bash
git add worker/system_capture.py tests/test_system_capture.py
git commit -m "feat(capture): preserve microphone and system source wavs"
```

### Task 3: Community-1 소스별 화자 분석

**Files:**
- Modify: `worker/community_diarize.py:12-60`
- Modify: `worker/voice_features.py:16-31`
- Test: `tests/test_community_diarize_sources.py`
- Test: `tests/test_voice_features.py`

**Interfaces:**
- Consumes: `valid_source_pair`, `source_digest` from `worker/source_audio.py`
- Produces:

```python
def read_mono_wav(path) -> tuple[object, int]
def diarize_waveform(pipeline, pcm, options, prefix, source, duration) -> list[dict]
def run(root, model, count=0, mode='maximum', emit=print, output_root=None, remote_count=0, remote_mode='maximum')
```

- [ ] **Step 1: Write the failing test**

```python
import json, sys, tempfile, unittest, wave
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from source_audio import SourceAudioWriter
from community_diarize import run

class Segment:
    def __init__(self,start,end): self.start=start; self.end=end
class Diarization:
    def itertracks(self,yield_label=True):
        yield Segment(0,1),None,'SPEAKER_00'
    def labels(self): return ['SPEAKER_00']
class Output:
    speaker_diarization=Diarization()
    speaker_embeddings=None
class FakePipeline:
    def to(self,device): return self
    def __call__(self,payload,**options): return Output()

class SourceDiarizationTest(unittest.TestCase):
    def test_local_and_remote_turns_keep_source_identity(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp)
            for name in ['config.yaml','segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz']:
                p=Path(model)/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b'x')
            with wave.open(str(root/'recording.wav'),'wb') as w:
                w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(b'\0\0'*16000)
            writer=SourceAudioWriter(root)
            writer.append(b'\x01\x00'*16000,b'\x02\x00'*16000)
            writer.close()
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':False}))
            with patch('torch.backends.mps.is_available',return_value=True), patch('torch.mps.synchronize'), patch('pyannote.audio.Pipeline.from_pretrained',return_value=FakePipeline()):
                result=run(root,model,count=1,mode='exact',remote_count=2,remote_mode='exact',emit=lambda _:None)
            speakers={t['speaker'] for t in result['turns']}
            self.assertEqual(speakers,{'local_SPEAKER_00','remote_SPEAKER_00'})
            self.assertEqual({t['source'] for t in result['turns']},{'microphone','system'})
            self.assertEqual(result['speakerCount'],1)
            self.assertEqual(result['remoteSpeakerCount'],2)

    def test_source_fallback_uses_auto_count_for_mixed_audio(self):
        class RecordingPipeline(FakePipeline):
            def __init__(self): self.options=[]
            def __call__(self,payload,**options): self.options.append(options); return Output()
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp)
            for name in ['config.yaml','segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz']:
                p=Path(model)/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b'x')
            with wave.open(str(root/'recording.wav'),'wb') as w:
                w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(b'\0\0'*16000)
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':False,'sourceSeparated':True,'speakerCount':2}))
            pipeline=RecordingPipeline()
            with patch('torch.backends.mps.is_available',return_value=True), patch('torch.mps.synchronize'), patch('pyannote.audio.Pipeline.from_pretrained',return_value=pipeline):
                result=run(root,model,count=2,mode='exact',emit=lambda _:None)
            self.assertEqual(pipeline.options,[{}])
            self.assertEqual(result['sourceFallback'],'mixed-auto')
            self.assertEqual(result['speakerCount'],0)

    def test_partial_source_failure_does_not_emit_final_result(self):
        class FailingPipeline(FakePipeline):
            def __init__(self): self.calls=0
            def __call__(self,payload,**options):
                self.calls+=1
                if self.calls==2: raise RuntimeError('remote failed')
                return Output()
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as model:
            root=Path(tmp)
            for name in ['config.yaml','segmentation/pytorch_model.bin','embedding/pytorch_model.bin','plda/plda.npz','plda/xvec_transform.npz']:
                p=Path(model)/name;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(b'x')
            with wave.open(str(root/'recording.wav'),'wb') as w:
                w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(b'\0\0'*16000)
            writer=SourceAudioWriter(root);writer.append(b'\x01\x00'*16000,b'\x02\x00'*16000);writer.close()
            (root/'pipeline.json').write_text(json.dumps({'voiceProfiles':False}))
            with patch('torch.backends.mps.is_available',return_value=True), patch('torch.mps.synchronize'), patch('pyannote.audio.Pipeline.from_pretrained',return_value=FailingPipeline()):
                with self.assertRaises(RuntimeError): run(root,model,count=1,mode='exact',emit=lambda _:None)
            self.assertFalse((root/'community-refinement.json').exists())
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/python -m unittest tests.test_community_diarize_sources -v`
Expected: FAIL because source mode and remote options are not implemented.

- [ ] **Step 3: Implement source-aware diarization**

`community_diarize.py`를 다음처럼 나눈다.

- `read_mono_wav(path)`는 `(16000,1,2)` 형식만 허용하고 float32 PCM과 duration을 반환한다.
- `diarize_waveform(pipeline, pcm, options, prefix, source, duration)`는 기존 turn 생성 규칙을 재사용하되 `speaker`를 `local_SPEAKER_00`처럼 만들고 `source`를 추가한다.
- `run()`은 `valid_source_pair(root)`가 참이면 모델을 한 번 로드하고 마이크/시스템을 각각 분석한다. 마이크에는 `bounds(count,mode)`, 시스템에는 `bounds(remote_count,remote_mode)`를 적용한다.
- 한쪽 소스 분석이라도 예외가 나면 최종 결과를 쓰지 않고 예외를 전파한다. `community_pipeline`이 단계 실패로 처리하며, 성공한 쪽 turn도 확정 화자로 방출하지 않는다.
- `pass_id`에는 두 소스 digest와 두 인원수 옵션을 포함한다.
- `voiceProfiles`가 켜져 있으면 마이크 분석 결과로만 `voice-features.json`을 만든다. `features_from_output(..., speaker_prefix='local_', strip_speaker_prefix=False)`로 호출해 클러스터가 `local_SPEAKER_00`이 되게 하고, `speakerClusters` 키와 일치시킨다. 믹스 모드의 `community_00` 동작은 유지한다.
- `tests/test_voice_features.py`에 소스 접두사 클러스터 테스트를 추가하고, `tests/test_community_diarize_sources.py`에서는 4초 이상 로컬 turn과 256차원 임베딩을 가진 가짜 출력으로 `voice-features.json`의 `local_SPEAKER_00` 클러스터를 검증한다.
- 결과에 `speakerCount`, `speakerCountMode`, `remoteSpeakerCount`, `remoteSpeakerCountMode`, `detectedLocalSpeakers`, `detectedRemoteSpeakers`를 기록한다.
- `config.sourceSeparated is True`인데 소스 쌍이 유효하지 않으면 믹스 경로로 폴백하되 `bounds(0,'maximum')`을 사용하고 결과에 `sourceFallback:'mixed-auto'`, `speakerCount:0`, `speakerCountMode:'maximum'`을 기록한다. 일반 모노 세션은 기존 `count`/`mode`를 그대로 사용한다.

- [ ] **Step 4: Run tests**

Run: `.venv/bin/python -m unittest tests.test_community_diarize_sources -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/community_diarize.py worker/voice_features.py tests/test_community_diarize_sources.py tests/test_voice_features.py
git commit -m "feat(diarization): separate local and remote source speakers"
```

### Task 4: 후처리 단계 지문과 원격 인원 옵션 연결

**Files:**
- Modify: `worker/community_pipeline.py:7-19`
- Modify: `worker/community_pipeline.py:41`
- Test: `tests/test_community_pipeline_sources.py`

**Interfaces:**
- Consumes: `valid_source_pair`, `source_digest` from `worker/source_audio.py`
- Produces:

```python
def source_stage_inputs(root, config) -> dict
```

- [ ] **Step 1: Write the failing test**

```python
import sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'worker'))
from source_audio import SourceAudioWriter
from community_pipeline import source_stage_inputs
from recording import ContinuousWav

class SourcePipelineTest(unittest.TestCase):
    def test_source_stage_inputs_include_digest_and_remote_bounds(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            writer=SourceAudioWriter(root)
            writer.append(b'\x01\x00'*160,b'\x02\x00'*160)
            writer.close()
            mix=ContinuousWav(root/'recording.wav')
            mix.append(b'\x00\x00'*160)
            mix.close()
            result=source_stage_inputs(root,{'remoteSpeakerCount':3,'remoteSpeakerCountMode':'exact'})
            self.assertEqual(result['remoteCount'],3)
            self.assertEqual(result['remoteMode'],'exact')
            self.assertEqual(len(result['sources']),64)

    def test_missing_sources_mark_mixed_auto_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            result=source_stage_inputs(Path(tmp),{'sourceSeparated':True,'speakerCount':2})
            self.assertEqual(result,{'sourceFallback':'mixed-auto'})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/python -m unittest tests.test_community_pipeline_sources -v`
Expected: FAIL because `source_stage_inputs` does not exist.

- [ ] **Step 3: Implement stage inputs and CLI options**

`community_pipeline.finalize()`는 `source_stage_inputs()`를 `stages.run('diarization', ...)` 입력에 병합한다. `community_diarize.py` 명령에 `--remote-count`, `--remote-mode`를 추가한다. 소스 쌍이 유효하면 `sources` digest와 원격 인원 옵션을 반환하고, `sourceSeparated`가 아닌 일반 모노 세션은 빈 객체를 반환한다. `sourceSeparated`인데 소스 쌍이 없으면 `{'sourceFallback':'mixed-auto'}`를 반환한다. 이 경우 실제 실행과 캐시 키가 어긋나지 않도록 `count=0`, `mode='maximum'`, `remoteCount=0`, `remoteMode='maximum'`으로 명령과 단계 입력을 함께 바꾼다.

- [ ] **Step 4: Run tests**

Run: `.venv/bin/python -m unittest tests.test_community_pipeline_sources -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/community_pipeline.py tests/test_community_pipeline_sources.py
git commit -m "feat(postprocess): fingerprint source audio and remote bounds"
```

### Task 5: 회의 설정·파이프라인에 로컬/온라인 인원 저장

**Files:**
- Modify: `src/model.ts:10`
- Modify: `src/meeting-setup.ts:4-6`
- Modify: `src/meeting-setup.ts:27-36`
- Modify: `src/main.ts:493-497`
- Modify: `src/meeting-files.ts:6`
- Modify: `src/meeting-files.ts:25-27`
- Modify: `src/views/meeting-view.ts:292`
- Test: `tests/meeting-files.test.ts`
- Test: `tests/meeting-setup.test.ts`

**Interfaces:**
- Produces:

```ts
export interface ParticipantLimit {count:number;mode:'maximum'|'exact';}
export interface MeetingSetup extends ParticipantLimit {
  diarizationEnabled:boolean;
  audio:'microphone'|'system'|'app';
  audioApp?:AudioOption;
  audioPids?:number[];
  remoteCount:number;
  remoteMode:'maximum'|'exact';
  voiceProfiles:boolean;
  liveSpeakers:boolean;
  folder:string;
}
export function speakerCountLabels(audio:MeetingSetup['audio']):
  {name:string;desc:string;modeName:string;modeDesc:string};
export function validateParticipantCounts(value:{
  audio:MeetingSetup['audio'];
  diarizationEnabled?:boolean;
  count:number;
  mode:'maximum'|'exact';
  remoteCount:number;
  remoteMode:'maximum'|'exact';
}): string|null;
```

- [ ] **Step 1: Write the failing test**

```ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {meetingNoteHeader} from '../src/meeting-files';

test('source-separated note header distinguishes local and remote counts',()=>{
  const text=meetingNoteHeader({started:'2026-12-15T00:00:00Z',folder:'회의록',metadata:{speakerCount:2,speakerCountMode:'exact',remoteSpeakerCount:3,remoteSpeakerCountMode:'maximum',audio:'system',sourceSeparated:true}});
  assert.match(text,/마이크 쪽 인원 설정: 2명 \(고정\)/);
  assert.match(text,/온라인 인원 설정: 3명 \(최대\)/);
});
```

`tests/meeting-setup.test.ts`에는 다음 순수 함수 테스트를 추가한다.

```ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {speakerCountLabels,validateParticipantCounts} from '../src/meeting-setup';

test('system and app audio use microphone-side speaker count labels',()=>{
  assert.equal(speakerCountLabels('system').name,'마이크 쪽 인원');
  assert.equal(speakerCountLabels('app').modeName,'마이크 쪽 인원 적용 방식');
  assert.equal(speakerCountLabels('microphone').name,'말할 수 있는 최대 인원');
});

test('online exact zero is rejected only for system and app audio',()=>{
  const base={diarizationEnabled:true,count:2,mode:'exact' as const,remoteCount:0,remoteMode:'exact' as const};
  assert.match(validateParticipantCounts({...base,audio:'system'})??'',/온라인 쪽 인원/);
  assert.equal(validateParticipantCounts({...base,audio:'microphone'}),null);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/meeting-files.test.ts tests/meeting-setup.test.ts`
Expected: FAIL because metadata fields, labels, and validation helpers are not implemented.

- [ ] **Step 3: Implement settings and pipeline fields**

- `Meeting`에 `remoteSpeakerCount?`, `remoteSpeakerCountMode?`, `sourceSeparated?:boolean`을 추가한다.
- `MeetingSetup`에 `remoteCount`, `remoteMode`를 추가하고 `ask()` 기본값을 `0`, `'maximum'`으로 둔다.
- `speakerCountLabels(audio)`와 `validateParticipantCounts(value)` 순수 함수를 추출한다. 시스템/앱에서만 온라인 인원을 검증하고 마이크 전용에서는 온라인 설정을 무시한다.
- `MeetingSetupModal`은 시스템/앱 선택 시 기존 인원수 라벨을 `마이크 쪽 인원`으로 바꾸고, 고급 영역에 `온라인 쪽 인원`과 적용 방식을 추가한다. 온라인 인원 `0`은 자동 추정이며 `remoteMode==='exact' && remoteCount===0`은 거부한다.
- `main.ts`는 `pipeline.json`과 `NotePreparation.metadata`에 `remoteSpeakerCount`, `remoteSpeakerCountMode`, `sourceSeparated`를 기록하고 `this.meeting`에도 같은 값을 저장한다. `sourceSeparated`는 `audio !== 'microphone'`이면 화자 구분 On/Off와 무관하게 true다.
- `meetingNoteHeader()`는 소스 분리 회의에서 `마이크 쪽 인원 설정`과 `온라인 인원 설정`을 각각 표시한다.
- `meeting-view.ts`의 화자 모델 안내도 소스 분리 회의에서는 `마이크 쪽 N명 · 온라인 M명`을 표시한다.

- [ ] **Step 4: Run tests and typecheck**

Run: `npx tsx --test tests/meeting-files.test.ts tests/meeting-setup.test.ts && npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/model.ts src/meeting-setup.ts src/main.ts src/meeting-files.ts tests/meeting-files.test.ts tests/meeting-setup.test.ts
git commit -m "feat(settings): separate local and remote speaker counts"
```

### Task 6: 소스별 화자 이름과 병합 안전성

**Files:**
- Modify: `src/model.ts:16`
- Modify: `src/speaker-refinement.ts:39-45`
- Modify: `src/meeting-presentation.ts`
- Modify: `src/views/meeting-view.ts`
- Test: `tests/source-speakers.test.ts`
- Test: `tests/meeting-presentation.test.ts`

**Interfaces:**
- Consumes: `SpeakerRefinement` turns with `source` and `local_`/`remote_` IDs
- Produces: `SpeakerTurn.source?:'microphone'|'system'`, `SpeakerRefinement.speakerCount?`, `SpeakerRefinement.speakerCountMode?`, `SpeakerRefinement.remoteSpeakerCount?`, `SpeakerRefinement.remoteSpeakerCountMode?`, `SpeakerRefinement.detectedLocalSpeakers?`, `SpeakerRefinement.detectedRemoteSpeakers?`, `Meeting.speakerRefinement.remoteDetected?`, `speakerModelSummary(meeting)`, `speakerDetectionSummary(meeting)`, `speakerProcessingSummary(meeting)`, default display names `로컬 N`, `온라인 N`

- [ ] **Step 1: Write the failing test**

```ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {speakerName, parseEvent, Meeting, SpeakerRefinement} from '../src/model';
import {refineSpeakers} from '../src/speaker-refinement';

test('source speaker names are distinct',()=>{
  assert.equal(speakerName({speaker:'local_1'} as any,{}),'로컬 1');
  assert.equal(speakerName({speaker:'remote_1'} as any,{}),'온라인 1');
});

test('same cluster number from different sources never shares a speaker',()=>{
  const m={id:'m',note:'n',directory:'d',started:'',speakers:{},segments:[{id:'s1',start:0,end:1000,text:'로컬',speaker:'unknown'},{id:'s2',start:1000,end:2000,text:'온라인',speaker:'unknown'}],rendered:{},paragraphPauseMs:2500,pipelineVersion:3,transcriptMode:'text-only',presentation:'ghost'} as unknown as Meeting;
  const pass={type:'speaker_refinement',session:'m',passId:'p',preset:'community-1-mps',turns:[{start:0,end:1000,speaker:'local_SPEAKER_00',source:'microphone'},{start:1000,end:2000,speaker:'remote_SPEAKER_00',source:'system'}],detectedSpeakers:2,detectedLocalSpeakers:1,detectedRemoteSpeakers:1,processingSeconds:0,speakerCount:1,speakerCountMode:'exact'} as SpeakerRefinement;
  refineSpeakers(m,pass,1);
  assert.equal(m.segments[0]!.speaker,'auto_local_SPEAKER_00');
  assert.equal(m.segments[1]!.speaker,'auto_remote_SPEAKER_00');
  assert.notEqual(m.segments[0]!.speaker,m.segments[1]!.speaker);
  assert.equal(m.speakerRefinement?.detected,1);
  assert.equal(m.speakerRefinement?.remoteDetected,1);
});

test('source-separated detected speakers allow up to 64 total',()=>{
  const turns=[
    ...Array.from({length:32},(_,i)=>({start:i*1000,end:i*1000+500,speaker:`local_SPEAKER_${String(i).padStart(2,'0')}`,source:'microphone'})),
    {start:32000,end:32500,speaker:'remote_SPEAKER_00',source:'system'},
  ];
  const event={type:'speaker_refinement',session:'m',passId:'p'.repeat(64),preset:'community-1-mps',turns,detectedSpeakers:33,detectedLocalSpeakers:32,detectedRemoteSpeakers:1,processingSeconds:0,speakerCount:32,speakerCountMode:'exact',remoteSpeakerCount:1,remoteSpeakerCountMode:'exact'};
  assert.equal(parseEvent(JSON.stringify(event)).type,'speaker_refinement');
  assert.throws(()=>parseEvent(JSON.stringify({...event,detectedSpeakers:65})),/화자 결과/);
  const mixed={...event,turns:Array.from({length:33},(_,i)=>({start:i*1000,end:i*1000+500,speaker:`community_${String(i).padStart(2,'0')}`})),detectedSpeakers:33,detectedLocalSpeakers:undefined,detectedRemoteSpeakers:undefined,speakerCount:0,remoteSpeakerCount:0};
  assert.throws(()=>parseEvent(JSON.stringify(mixed)),/화자 결과/);
});
```

`tests/meeting-presentation.test.ts`에는 다음 순수 함수 테스트를 추가한다.

```ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {speakerModelSummary,speakerDetectionSummary,speakerProcessingSummary} from '../src/meeting-presentation';
import {Meeting} from '../src/model';

test('source fallback summary does not show online zero',()=>{
  const m={sourceSeparated:true,speakerCount:2,speakerCountMode:'exact',remoteSpeakerCount:3,remoteSpeakerCountMode:'maximum',speakerRefinement:{detected:2,expected:0,warning:'',processingSeconds:1}} as unknown as Meeting;
  assert.match(speakerModelSummary(m),/자동 추정/);
  assert.doesNotMatch(speakerModelSummary(m),/온라인 0/);
  assert.equal(speakerDetectionSummary(m),'2개 음성 그룹');
  assert.equal(speakerProcessingSummary(m),'종료 후 2개 화자 구분 · 1.0초');
});

test('source separated summary distinguishes local and remote counts',()=>{
  const m={sourceSeparated:true,speakerCount:2,speakerCountMode:'exact',remoteSpeakerCount:3,remoteSpeakerCountMode:'maximum',speakerRefinement:{detected:1,expected:2,remoteDetected:1,warning:'',processingSeconds:1}} as unknown as Meeting;
  assert.match(speakerModelSummary(m),/마이크 쪽 2명 고정/);
  assert.match(speakerModelSummary(m),/온라인 3명 최대/);
  assert.match(speakerDetectionSummary(m),/로컬 1개/);
  assert.match(speakerDetectionSummary(m),/온라인 1개/);
  assert.equal(speakerProcessingSummary(m),'종료 후 로컬 1개 · 온라인 1개 화자 구분 · 1.0초');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/source-speakers.test.ts`
Expected: FAIL because source prefixes are not named and may be treated as generic clusters.

- [ ] **Step 3: Implement source labels**

`model.ts`의 `SpeakerTurn`에 `source?:'microphone'|'system'`을 추가하고, `SpeakerRefinement`에 `speakerCount?`, `speakerCountMode?`, `remoteSpeakerCount?`, `remoteSpeakerCountMode?`, `detectedLocalSpeakers?`, `detectedRemoteSpeakers?`를 추가한다. `Meeting.speakerRefinement`에는 `remoteDetected?`를 추가한다. `parseEvent`의 `detectedSpeakers` 상한은 소스 분리 이벤트에서만 소스별 상한의 합인 64로 늘리고, `detectedLocalSpeakers`/`detectedRemoteSpeakers`는 각각 32로 유지한다. 믹스·레거시·`sourceFallback` 이벤트는 기존 32 상한을 유지한다. `speakerName()`은 `local_`을 `로컬 `, `remote_`를 `온라인 `로 바꾼다. `speaker-refinement.ts`는 새 클러스터의 기본 이름을 `로컬 N`/`온라인 N`으로 만들고, 같은 소스 안에서만 번호를 매긴다. `auto_` 접두사가 붙은 ID도 같은 규칙을 따른다. 경고와 `meeting.speakerRefinement.detected`는 `detectedLocalSpeakers ?? detectedSpeakers`를 사용하고, `expected`는 `speakerCount ?? expected`를 사용해 소스 폴백 시 0이 되게 한다. `remoteDetected`에는 `detectedRemoteSpeakers`를 저장한다.

`meeting-presentation.ts`에 `speakerModelSummary(meeting)`, `speakerDetectionSummary(meeting)`, `speakerProcessingSummary(meeting)`를 추가한다. `sourceSeparated && remoteDetected !== undefined`일 때만 로컬/온라인을 나눠 표시하고, 폴백·일반 믹스는 `자동 추정`과 총 검출 수로 표시한다. `meeting-view.ts`의 참여자·고급 영역 문구가 이 함수를 사용하게 한다.

- [ ] **Step 4: Run tests**

Run: `npx tsx --test tests/source-speakers.test.ts tests/aligned-speakers.test.ts tests/meeting-presentation.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/model.ts src/speaker-refinement.ts src/meeting-presentation.ts src/views/meeting-view.ts tests/source-speakers.test.ts tests/meeting-presentation.test.ts
git commit -m "feat(speakers): label local and remote source speakers"
```

### Task 7: 소스 분리 모드의 실시간 잠정 화자 비활성화

**Files:**
- Modify: `worker/text_worker.py:38-42`
- Test: `tests/test_text_pipeline.py`

**Interfaces:**
- Produces:

```python
def live_speakers_enabled(config, *, done, resume, input_wav, realtime) -> bool
```

- [ ] **Step 1: Write the failing test**

```python
def test_source_separated_mode_disables_live_speaker_labels(self):
    from text_worker import live_speakers_enabled
    config={'diarizationEnabled':True,'liveSpeakers':True,'sourceSeparated':True}
    self.assertFalse(live_speakers_enabled(config,done=False,resume=False,input_wav=None,realtime=False))
    config['sourceSeparated']=False
    self.assertTrue(live_speakers_enabled(config,done=False,resume=False,input_wav=None,realtime=False))
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/python -m unittest tests.test_text_pipeline -v`
Expected: FAIL because `live_speakers_enabled` does not exist.

- [ ] **Step 3: Extract and apply the predicate**

`text_worker.py`의 기존 조건을 `live_speakers_enabled()`로 추출한다. `sourceSeparated is True`면 false를 반환한다. 기존 `done`, `resume`, `input_wav`, `realtime` 조건은 그대로 유지한다.

- [ ] **Step 4: Run tests**

Run: `.venv/bin/python -m unittest tests.test_text_pipeline -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add worker/text_worker.py tests/test_text_pipeline.py
git commit -m "fix(live): avoid mixed-source provisional speaker labels"
```

### Task 8: 문서·로드맵·전체 검증

**Files:**
- Modify: `road_map.md`
- Modify: `docs/STATUS.ko.md`
- Modify: `docs/INSTALL.ko.md`
- Modify: `docs/PRIVACY.ko.md`
- Modify: `docs/DEVELOPMENT.md`

- [ ] **Step 1: Document the new capture contract**

시스템/앱 녹음의 `sources/microphone.wav`, `sources/system.wav`, `sources.json`을 설명한다. 저장 공간이 믹스 포함 시간당 약 345MB로 늘어난다는 점, 소스 분리 모드의 실시간 잠정 화자 라벨이 꺼진다는 점, 온라인 음성이 음성 프로필에 등록되지 않는다는 점을 명시한다.

- [ ] **Step 2: Update roadmap**

`road_map.md`에 P1-4 `시각적 앱 선택 + 소스 분리 캡처·로컬/온라인 화자 귀속`을 추가하고, 자동 테스트와 실제 E2E가 끝난 범위만 `[완료]`로 표시한다. P2-2 PCM 정리 항목에 `sources/*.wav`를 포함한다.

- [ ] **Step 3: Run full verification**

Run: `npm run lint:community && npm run check && npm run package:distribution`
Expected: all commands exit 0, TypeScript/Python tests pass.

- [ ] **Step 4: Run native build verification**

Run: `scripts/build_native.sh`
Expected: exit 0.

- [ ] **Step 5: Commit**

```bash
git add road_map.md docs/STATUS.ko.md docs/INSTALL.ko.md docs/PRIVACY.ko.md docs/DEVELOPMENT.md
git commit -m "docs: add source-separated capture roadmap and usage"
```