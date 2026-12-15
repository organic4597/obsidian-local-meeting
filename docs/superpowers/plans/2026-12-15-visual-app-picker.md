# Visual App Picker Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사용자가 PID 대신 앱 아이콘·이름·창 정보를 보고 녹음할 앱을 고르고, 선택한 앱의 모든 오디오 프로세스를 캡처한다.

**Architecture:** Swift helper가 오디오 프로세스를 상위 앱으로 묶고 아이콘/창 메타데이터를 JSON으로 제공한다. TypeScript는 순수 정규화 함수와 Obsidian 모달로 이를 표시하고, 선택된 PID 배열을 Python 워커까지 전달한다. 썸네일 실패는 아이콘 목록으로 폴백한다.

**Tech Stack:** Swift 5 / CoreAudio / AppKit / ScreenCaptureKit, TypeScript, Obsidian Modal API, Python 3.11

**Spec:** `docs/superpowers/specs/2026-12-15-source-separated-capture-design.md`

## Global Constraints

- 브라우저 확장과 탭 단위 캡처는 구현하지 않는다.
- 창을 선택해도 실제 캡처는 프로세스 단위이며, UI에 "선택한 앱의 소리를 녹음합니다"라고 명시한다.
- 사용자에게 PID를 표시하지 않는다.
- 썸네일·창 정보 권한이 없어도 앱 아이콘·이름으로 선택할 수 있어야 한다.
- 기존 `--pid` 및 `audioPid` 호출은 읽을 수 있게 유지한다.
- 모든 처리는 로컬이며 새 네트워크 호출을 추가하지 않는다.

## Review Focus

- Chrome/Discord의 오디오 보조 프로세스가 상위 앱으로 묶이지 않으면 사용자가 앱을 골라도 무음이 될 수 있다.
- 썸네일 권한 거부·ScreenCaptureKit 오류가 앱 목록 전체 실패로 번지면 안 된다.
- 앱이 목록 조회 후 종료되면 캡처 시작 오류가 명확해야 하며 다른 앱으로 조용히 전환하면 안 된다.
- 중복 PID·비정상 JSON·과도한 창/아이콘 데이터가 UI나 워커를 멈추게 하면 안 된다.
- 다중 PID 전달 시 기존 단일 PID 녹음과 전체 시스템 녹음이 회귀하면 안 된다.

---

### Task 1: 오디오 앱 목록 정규화

**Files:**
- Create: `src/audio-apps.ts`
- Test: `tests/audio-apps.test.ts`

**Interfaces:**
- Consumes: `isObject` from `src/json-value.ts`
- Produces:

```ts
export interface AudioWindow { title:string; thumbnailPath?:string }
export interface AudioOption {
  id:string;
  name:string;
  bundleId?:string;
  appPid?:number;
  iconPath?:string;
  pids:number[];
  windows:AudioWindow[];
}
export function normalizeAudioOptions(value:unknown):AudioOption[];
```

- [ ] **Step 1: Write the failing tests**

```ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeAudioOptions} from '../src/audio-apps';

test('normalizes app groups and removes duplicate or invalid pids',()=>{
  const result=normalizeAudioOptions([
    {id:'chrome',name:'Google Chrome',bundleId:'com.google.Chrome',appPid:100,pids:[101,101,102],windows:[{title:'Meet'}]},
    {name:'Discord',pids:[202],windows:[]},
    {name:'bad',pids:[0,-1,'3']},
    null,
  ]);
  assert.deepEqual(result.map(o=>({id:o.id,name:o.name,pids:o.pids,windows:o.windows.map(w=>w.title)})),[
    {id:'chrome',name:'Google Chrome',pids:[101,102],windows:['Meet']},
    {id:'app:202',name:'Discord',pids:[202],windows:[]},
  ]);
  assert.equal(result[0]!.bundleId,'com.google.Chrome');
  assert.equal(result[0]!.appPid,100);
});

test('caps app, window and path sizes and tolerates missing optional fields',()=>{
  const result=normalizeAudioOptions(Array.from({length:150},(_,i)=>({name:`App ${i}`,pids:[i+1],windows:Array.from({length:20},(_,j)=>({title:`W${j}`}))})));
  assert.equal(result.length,100);
  assert.equal(result[0]!.windows.length,8);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/audio-apps.test.ts`
Expected: FAIL because `src/audio-apps.ts` does not exist.

- [ ] **Step 3: Implement `normalizeAudioOptions`**

`src/audio-apps.ts`에서 `isObject`로 각 항목을 검증한다. `pids`는 양의 안전한 정수만 남기고 중복을 제거하며 앱당 최대 64개로 제한한다. `appPid`는 양의 안전한 정수일 때만 보존한다. 앱은 최대 100개, 창은 앱당 최대 8개, 이름은 200자, 창 제목은 300자, 경로는 2000자로 제한한다. `id`가 없으면 `app:<bundleId>` 또는 `app:<pids join('.')>`을 사용한다.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test tests/audio-apps.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/audio-apps.ts tests/audio-apps.test.ts
git commit -m "feat(audio): normalize visual app picker options"
```

### Task 2: Swift helper 앱 그룹·아이콘·창 정보와 다중 PID 캡처

**Files:**
- Modify: `native/SystemAudioBridge.swift:22-42`
- Modify: `native/SystemAudioBridge.swift:246-253`
- Modify: `scripts/build_native.sh:7`

**Interfaces:**
- Consumes: Core Audio process objects, `NSRunningApplication`, ScreenCaptureKit `SCShareableContent`/`SCScreenshotManager`
- Produces: `LocalMeetingAudio --list` JSON array of `AudioOption` and `LocalMeetingAudio --pids 101,102` capture mode

- [ ] **Step 1: Extend `--list` output**

`processes()`를 앱 그룹 생성 함수로 교체한다. 각 오디오 PID에 대해 `NSRunningApplication`을 찾고, 보조 프로세스면 부모 PID를 따라 올라가 가장 가까운 `activationPolicy == .regular` 앱에 묶는다. 부모 탐색이 실패하면 실행 중인 일반 앱의 `bundleId`가 오디오 프로세스 `bundleId`의 접두사인지로 묶고, 그래도 실패하면 해당 프로세스를 단독 앱으로 표시한다. `SCShareableContent`는 `audioApps()`에서 한 번만 조회해 모든 앱의 창 매칭에 재사용하고, 실패하면 창 정보 없이 앱 그룹만 반환한다. 결과는 다음 필드를 가진다.

```json
{
  "id": "com.google.Chrome",
  "name": "Google Chrome",
  "bundleId": "com.google.Chrome",
  "appPid": 100,
  "iconPath": "/tmp/local-meeting-audio/.../chrome.png",
  "pids": [101, 102],
  "windows": [{"title": "Meet", "thumbnailPath": "/tmp/local-meeting-audio/.../window.png"}]
}
```

- [ ] **Step 2: Add icon and thumbnail caches**

`NSTemporaryDirectory()/local-meeting-audio/` 아래에 32×32 아이콘과 최대 320×200 썸네일 PNG를 쓴다. 앱당 창은 8개, 전체 썸네일은 12개로 제한하고 썸네일 생성 총시간은 2초, 개별 대기는 최대 0.35초로 제한한다. ScreenCaptureKit 조회나 썸네일 생성이 실패하면 `windows: []` 또는 `thumbnailPath` 생략으로 폴백하고 `--list` 전체를 실패시키지 않는다.

- [ ] **Step 3: Add multi-PID CLI**

`--pids 101,102`를 파싱해 `capture([101,102])`를 호출한다. 양의 정수만 허용하고 최대 64개로 제한한다. 기존 `--pid 101`도 계속 `capture([101])`로 동작하게 한다. `--list`는 기존 `pid/name` 필드를 더 이상 노출하지 않는다.

앱 캡처에는 `--watch-app-pid <appPid>`를 함께 받는다. `appPid`가 있으면 `NSRunningApplication` 종료를 감시해 `state.fail("선택한 앱이 종료되어 녹음을 중지했습니다.")`로 캡처를 끝낸다. `appPid` 유무와 무관하게 오디오 PID 중 일부가 종료돼도 남은 프로세스로 계속하고, 모든 오디오 PID가 종료되면 무음 녹음을 막기 위해 중단한다. 오디오 PID 집합은 시작 시 고정하며 새 PID를 자동 추가하지 않는다.

- [ ] **Step 4: Link ScreenCaptureKit**

`scripts/build_native.sh`의 `swiftc`에 `-framework ScreenCaptureKit`를 추가한다.

- [ ] **Step 5: Build and verify JSON**

Run: `scripts/build_native.sh && 'dist/native/Local Meeting Audio.app/Contents/MacOS/LocalMeetingAudio' --list | python3 -c 'import json,sys; x=json.load(sys.stdin); assert isinstance(x,list); assert all(isinstance(a.get("name"),str) and isinstance(a.get("pids"),list) and a["pids"] for a in x); print(len(x),"apps")'`
Expected: 빌드 성공, JSON 스키마 통과. 오디오 앱이 없으면 `0 apps`도 허용.

- [ ] **Step 6: Commit**

```bash
git add native/SystemAudioBridge.swift scripts/build_native.sh
git commit -m "feat(native): expose app groups and multi-pid audio capture"
```

### Task 3: Obsidian 앱 선택 모달

**Files:**
- Create: `src/audio-app-picker.ts`
- Modify: `src/meeting-setup.ts:6`
- Modify: `src/meeting-setup.ts:33`

**Interfaces:**
- Consumes: `AudioOption`, `normalizeAudioOptions` from `src/audio-apps.ts`
- Produces:

```ts
export class AudioAppPickerModal extends Modal {
  constructor(app:App, options:AudioOption[], done:(option:AudioOption|null)=>void);
}
export interface MeetingSetup extends ParticipantLimit {
  diarizationEnabled:boolean;
  audio:'microphone'|'system'|'app';
  audioApp?:AudioOption;
  audioPids?:number[];
  voiceProfiles:boolean;
  liveSpeakers:boolean;
  folder:string;
}
```

- [ ] **Step 1: Implement `AudioAppPickerModal`**

`AudioAppPickerModal`은 앱 카드를 격자로 표시한다. 각 카드는 `iconPath`를 읽어 `data:image/png;base64,...`로 표시하고, 창 썸네일이 있으면 함께 보여준다. 파일 읽기 실패 시 `setIcon(el,'app-window')`와 앱 이름 첫 글자로 폴백한다. 카드에는 PID를 표시하지 않는다. 앱이 없으면 "소리를 재생 중인 앱이 없습니다"를 표시한다. 선택 시 `done(option)`, 취소 시 `done(null)`을 한 번만 호출하도록 `settled` 가드를 둔다.

- [ ] **Step 2: Replace per-PID dropdown options**

`MeetingSetupModal`의 `녹음할 소리` 드롭다운을 `마이크만`, `마이크 + 전체 시스템 오디오`, `마이크 + 앱 선택…`으로 바꾼다. `app` 선택 시 `AudioAppPickerModal`을 열고, 취소하면 이전 오디오 모드로 되돌린다. 선택한 앱 이름과 "선택한 앱의 소리를 녹음합니다" 안내를 표시한다.

- [ ] **Step 3: Store selected app**

`MeetingSetup`에 `audioApp`과 `audioPids`를 저장한다. `audioPid`는 기존 호출 호환을 위해서만 남긴다. `audio==='app'`이면 `audioApp`과 하나 이상의 `audioPids`를 필수로 검증한다.

- [ ] **Step 4: Verify with typecheck**

Run: `npx tsc --noEmit`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/audio-app-picker.ts src/meeting-setup.ts
git commit -m "feat(ui): add visual app audio picker"
```

### Task 4: 다중 PID를 워커까지 전달

**Files:**
- Modify: `src/main.ts:75`
- Modify: `src/main.ts:475-493`
- Modify: `src/bridge.ts:9`
- Modify: `src/bridge.ts:19`
- Modify: `worker/main.py:75`
- Modify: `worker/text_worker.py:29-32`
- Modify: `worker/system_capture.py:7-13`
- Modify: `worker/system_capture.py:26`
- Test: `tests/test_system_capture.py`

**Interfaces:**
- Consumes: `MeetingSetup.audioPids`, `AudioOption`
- Produces:

```ts
// src/main.ts
private sessionAudio?:{helper:string;pids?:number[];pid?:number;watchAppPid?:number};
// src/bridge.ts
start(..., systemAudio?:{helper:string;pids?:number[];pid?:number;watchAppPid?:number}, ...)
```

```python
# worker/system_capture.py
def __init__(self, root, emit, helper, app_pids=None, app_pid=None, watch_app_pid=None, device=None, rate=16000, seconds=8)
```

- [ ] **Step 1: Write the failing Python test**

```python
def test_multiple_app_pids_are_forwarded_to_helper(self):
    with tempfile.TemporaryDirectory() as tmp:
        marker=Path(tmp)/'args.json'
        h=self.helper(tmp,f"""import json,sys
open({str(marker)!r},'w').write(json.dumps(sys.argv[1:]))
sys.stderr.write('READY 48000 2\\n');sys.stderr.flush()
sys.stdin.readline()
""")
        c=SystemCapture(tmp,lambda _:None,h,app_pids=[101,102],seconds=2)
        c.start()
        deadline=time.monotonic()+5
        while not marker.exists() and time.monotonic()<deadline:time.sleep(.02)
        c.stop()
        args=json.loads(marker.read_text())
        self.assertEqual(args[:2],['--pids','101,102'])
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.venv/bin/python -m unittest tests.test_system_capture.SystemCaptureTest.test_multiple_app_pids_are_forwarded_to_helper -v`
Expected: FAIL because `app_pids` is not accepted.

- [ ] **Step 3: Implement multi-PID plumbing**

- `main.ts`는 `--list` 응답을 `normalizeAudioOptions(JSON.parse(stdout))`로 검증하고 `audioOptions:AudioOption[]`에 저장한다. 썸네일·창 메타데이터를 고려해 `timeoutMs:15000`, `maxStdoutBytes:4*1024*1024`를 사용한다. `participantLimit.audioPids`는 `sessionAudio.pids`로, `audioApp.appPid`는 `sessionAudio.watchAppPid`로 전달한다. 앱 선택 시 `audioPids`가 없으면 시작을 거부한다.
- `bridge.ts`는 `pids`가 있으면 `--system-audio-pids`와 쉼표 목록을 전달하고, 없으면 기존 `pid`를 사용한다. `watchAppPid`가 있으면 `--system-audio-watch-app-pid`를 추가한다.
- `worker/main.py`에 `--system-audio-pids`와 `--system-audio-watch-app-pid`를 추가한다.
- `text_worker.py`는 쉼표 목록을 양의 정수 배열로 파싱해 `SystemCapture(app_pids=..., watch_app_pid=...)`에 넘긴다. 잘못된 값은 시작 오류로 처리한다.
- `SystemCapture`는 `app_pids`와 기존 `app_pid`를 모두 받아 정규화하고, helper에 `--pids 101,102`를 전달한다. `watch_app_pid`가 있으면 `--watch-app-pid`를 추가한다. 양의 정수만 허용하고 최대 64개로 제한하며 빈 목록은 거부한다.

- [ ] **Step 4: Run tests**

Run: `.venv/bin/python -m unittest tests.test_system_capture -v && npx tsx --test tests/audio-apps.test.ts`
Expected: PASS

- [ ] **Step 5: Manual lifecycle check**

Chrome/Discord에서 앱을 선택해 녹음 중 앱을 종료한다. "선택한 앱이 종료되어 녹음을 중지했습니다" 오류가 표시되고 다른 앱 소리로 전환되지 않는지 확인한다. 창 하나만 닫고 앱이 살아 있으면 녹음이 계속되는지 확인한다.

- [ ] **Step 6: Commit**

```bash
git add src/main.ts src/bridge.ts worker/main.py worker/text_worker.py worker/system_capture.py tests/test_system_capture.py
git commit -m "feat(audio): route selected app process groups to capture"
```

### Task 5: 문서 갱신

**Files:**
- Modify: `README.md`
- Modify: `README.en.md`
- Modify: `docs/INSTALL.ko.md`
- Modify: `docs/PRIVACY.ko.md`

- [ ] **Step 1: Document visual app selection**

앱 선택 화면이 아이콘·이름·창 정보를 사용하고 PID를 숨긴다는 점을 설명한다. 창을 선택해도 앱 전체 오디오가 녹음되며 브라우저 탭 단위 캡처는 지원하지 않는다고 명시한다.

- [ ] **Step 2: Document thumbnail permission fallback**

창 썸네일을 가져올 수 없으면 앱 아이콘·이름으로 대체되며, 녹음 자체는 계속할 수 있다고 설명한다.

- [ ] **Step 3: Verify docs**

Run: `git diff --check`
Expected: no output

- [ ] **Step 4: Commit**

```bash
git add README.md README.en.md docs/INSTALL.ko.md docs/PRIVACY.ko.md
git commit -m "docs: explain visual app audio selection"
```