# 모바일 녹음·맥/PC 후처리 인계 Implementation Plan

**Goal:** iPhone/iPadOS Obsidian 모바일에서 마이크만 녹음하고, 녹음 파일과 세션 manifest를 보관함 인계 스풀에 남긴 뒤, macOS/Windows 호스트 플러그인이 이를 자동으로 가져와 기존 워커로 전사·화자 분석·노트 확정까지 진행한다.

**Architecture:** 플러그인에 `DeviceProfile`(역할 `mobile-capture`/`processing-host`, 플랫폼별 capability)을 추가해 UI와 명령을 분기한다. 모바일은 `pending-handoff`까지만 기록하고, 호스트는 manifest 검증·로컬 세션 가져오기·`--input-wav` 워커 후처리·노트 갱신을 담당한다. 1차 인계 전송은 보관함 동기화 스풀을 사용한다.

**Spec:** `docs/superpowers/specs/2026-12-26-mobile-recording-handoff-design.md`

**선행 조건:** 실제 iPhone/iPad Obsidian WebView에서 마이크 녹음 가능 여부 PoC. 불가능하면 네이티브 iOS/iPadOS 녹음 컴패니언 앱으로 폴백하되 아래 인계 포맷과 호스트 가져오기 작업은 그대로 재사용한다.

## 단계와 작업 순서

- **M0 — 기기 PoC:** iPhone/iPad Obsidian 마이크 권한·파일 형식·포그라운드/백그라운드 지속성 확인.
- **M1 — 기기 감지·분기:** `DeviceProfile`과 모바일/호스트 UI 분리.
- **M2 — 모바일 녹음:** 마이크 녹음·세션 manifest·인계 스풀 저장.
- **M3 — 호스트 인계 처리:** 스캔·검증·중복 방지·로컬 세션 가져오기·워커 연결.
- **M4 — 노트·상태 UX:** 대기/처리/실패/완료 표시, 재시도, 노트 충돌 보호.
- **M5 — 검증·문서:** 자동 테스트, 실제 iPhone/iPad→Mac E2E, Windows 호스트 계약 확인.

### M0 — 실제 기기 녹음 가능성 PoC

**Files:**
- Create: `docs/superpowers/evaluations/2026-12-26-mobile-recording-poc.md`
- Prototype: 임시 Obsidian 모바일 플러그인 또는 PoC 화면 (커밋 전 정리)

**작업:**
- [ ] 실제 iPhone과 iPad의 Obsidian에서 마이크 권한 요청·허용·거부 흐름 확인
- [ ] MediaRecorder/Web Audio/PCM 중 사용 가능한 녹음 경로와 파일 형식 확인
- [ ] 포그라운드 연속 녹음(10분 이상), 화면 잠금, 앱 전환 시 지속 여부 기록
- [ ] WebView 마이크 권한이 막히면 네이티브 컴패니언 앱 폴백 결정 및 문서화
- [ ] 결과를 `mobile-recording-poc.md`에 기록하고 M2 구현 형식 확정

**완료 기준:** 실제 기기에서 녹음 파일을 생성·보관함에 저장하고 Mac에서 열어 변환할 수 있음을 확인하거나, 플러그인 방식 중단과 네이티브 폴백을 결정한다.

### M1 — DeviceProfile과 명령 분기

**Files:**
- Create: `src/device-profile.ts`
- Create: `tests/device-profile.test.ts`
- Modify: `src/main.ts`
- Modify: `src/views/meeting-settings.ts`
- Modify: `src/meeting-setup.ts`
- Modify: `src/install-wizard.ts`
- Modify: `src/audio-permissions.ts`
- Modify: `src/audio-apps.ts`
- Modify: `src/commands.ts` 또는 명령 등록 위치
- Modify: `locales/en.json`, `locales/ko.json`

**Interfaces:**

```ts
export function deviceProfile(env:{
  platform:'ios'|'ipados'|'android'|'macos'|'windows'|'other';
  isMobile:boolean;
  hasLocalRuntime:boolean;
  handoffFormatVersion?:number;
}):DeviceProfile;
```

- [ ] `device-profile.test.ts` 작성: iPhone/iPad → `mobile-capture`, macOS/Windows → `processing-host`, Android/misunknown은 이번 범위 밖으로 명시적 오류 또는 숨김.
- [ ] Obsidian 모바일 `Platform` API로 iPhone/iPad 구분 가능 여부 확인, 불가능하면 `ios-family` + capability 기반 분류.
- [ ] 모바일에서는 녹음·인계 상태 명령만 노출하고 로컬 음성 엔진 설치·연결·화자 분석·시스템 오디오·앱 선택 UI를 숨긴다.
- [ ] 호스트에서는 기존 UI에 `모바일 녹음 인계함` 상태/개수를 추가한다.
- [ ] 기능 분기를 `process.platform` 문자열 하드코딩 대신 `DeviceProfile.capabilities`로 판단한다.
- [ ] RED→GREEN 후 `npm test`와 lint 확인.

### M2 — 모바일 녹음과 인계 스풀

**Files:**
- Create: `src/mobile-recorder.ts`
- Create: `src/mobile-handoff.ts`
- Create: `tests/mobile-handoff.test.ts`
- Modify: `src/main.ts`, `src/meeting-setup.ts`, `src/meeting-files.ts`, `styles.css`
- Modify: `locales/en.json`, `locales/ko.json`

**작업:**
- [ ] 녹음 시작 시 `sessionId`, 시작 시각, 대상 노트 경로, 언어, 화자 수 설정으로 모바일 세션을 만든다.
- [ ] 마이크만 녹음한다. 시스템 오디오·다른 앱 소리 캡처 UI를 모바일에서 제공하지 않는다.
- [ ] 녹음 중 중단·앱 종료·권한 상실을 감지하면 원본을 보존하고 `pending-handoff` 또는 복구 가능한 상태로 남긴다.
- [ ] M0에서 확정한 형식으로 오디오를 보관함 인계 폴더 `.local-meeting/handoff/outbox/<sessionId>/`에 저장한다. 가능하면 16kHz mono PCM16 WAV, 불가능하면 원본을 보존하고 변환은 호스트에서 한다.
- [ ] manifest(`schemaVersion`, `sessionId`, `role`, `platform`, `createdAt`, `notePath`, `language`, `audio{path,format,durationMs,sha256}`, `state`)를 원자적으로 쓴다.
- [ ] 녹음 종료 시 사용자에게 “맥/PC에서 후처리 대기 중” 상태를 보여 주고 원본 삭제를 허용하지 않는다.
- [ ] manifest 경로는 보관함 상대 경로만 허용하고 `..`·절대 경로를 거부한다.
- [ ] 인계 파일 크기·체크섬·중단 복구 테스트를 추가한다.

### M3 — 호스트 인계 감지·가져오기·후처리 연결

**Files:**
- Create: `src/handoff-inbox.ts`
- Create: `src/handoff-import.ts`
- Create: `tests/handoff-inbox.test.ts`
- Modify: `src/main.ts`, `src/orchestrator/postprocess-queue.ts`, `src/asr-bundle.ts`(필요 시)
- Modify: `worker/`는 기존 `--input-wav` 경로 재사용, 필요하면 최소 플래그만 추가
- Modify: `locales/en.json`, `locales/ko.json`

**작업:**
- [ ] 보관함 시작 시와 파일 변경 시 `.local-meeting/handoff/outbox/*/manifest.json`을 스캔한다.
- [ ] manifest 스키마·경로 안전성·오디오 크기·SHA-256을 검증한다. 검증 실패 항목은 `failed`로 표시하고 원본을 보존한다.
- [ ] `sessionId`+SHA-256으로 중복 인계를 감지한다. 이미 완료된 세션은 새 작업을 만들지 않는다.
- [ ] 로컬 `recordings/<sessionId>/` 세션 폴더를 만들고 원본을 복사한 뒤 `recording.wav`(16k mono PCM16)로 변환한다. 변환은 기존 데스크톱 도구(예: AVFoundation/ffmpeg/Python 오디오 디코더 중 이미 패키징된 방식) 중 플랫폼별로 검증된 하나를 사용한다.
- [ ] `pipeline.json`에 `platform`, `deviceRole`, `inputSource: "mobile-handoff"`, `audioMode:"microphone"`, `sourceSeparated:false`, `language`, `speakerCount`, `speakerCountMode`를 기록한다.
- [ ] 기존 후처리 큐와 `--input-wav` 워커를 사용해 전사·화자 분석을 실행한다. 호스트의 macOS MLX/MPS 또는 Windows CPU/CUDA 프로파일을 그대로 사용한다.
- [ ] 원본·manifest 검증 후 로컬 세션 사본이 확보되면 인계 폴더 정리 정책(즉시/확인 후/보관)을 적용한다. 기본은 확인 후 정리.
- [ ] 동기화 지연·부분 파일·중복·디스크 부족·워커 실패 테스트를 추가한다.

### M4 — 노트·상태 UX·충돌 보호

**Files:**
- Modify: `src/main.ts`, `src/views/meeting-view.ts`, `src/views/meeting-settings.ts`, `src/notes.ts` 또는 노트 작성 경로
- Modify: `locales/en.json`, `locales/ko.json`

**작업:**
- [ ] 모바일 녹음 상태(녹음 중/인계 대기)와 호스트 상태(대기/가져오는 중/전사 중/화자 분석 중/완료/실패)를 표시한다.
- [ ] 모바일에서 만든 노트가 있으면 덮어쓰지 않고 처리 결과를 기존 노트 정책에 맞게 반영한다.
- [ ] 모바일에서 이미 필기·수정한 본문이 있으면 자동 덮어쓰지 않고 후보/검토 경로로 보존한다.
- [ ] 실패 시 재시도 버튼과 오류 원인(동기화 지연/코덱 변환/워커 실패)을 표시하고 원본·필기를 보존한다.
- [ ] 사용자가 인계 대기 세션을 삭제할 때 경고와 확인을 거치고, 로컬에 이미 가져온 세션과의 관계를 안내한다.

### M5 — 검증·문서

**Files:**
- Test: `tests/device-profile.test.ts`, `tests/mobile-handoff.test.ts`, `tests/handoff-inbox.test.ts`, `tests/p2-integration.test.ts`
- Modify: `docs/INSTALL.ko.md`, `docs/INSTALL.en.md`, `docs/PRIVACY.ko.md`, `docs/ARCHITECTURE.ko.md`, `README.md`, `README.en.md`
- Create: `docs/superpowers/evaluations/2026-12-26-mobile-handoff-e2e.md`

**작업:**
- [ ] 자동 테스트에서 모바일 manifest 작성·검증·중복 방지·호스트 가져오기·노트 보존·워커 `--input-wav` 호출을 확인한다.
- [ ] 실제 iPhone/iPad Obsidian에서 녹음 → 보관함 동기화 → Mac Obsidian 자동 인계 → 전사·화자 분석 → 노트 표시까지 E2E를 기록한다.
- [ ] 동기화 지연, 호스트 오프라인, 같은 인계 2회 감지, 앱 종료 중 녹음, 화면 잠금 시 녹음 지속 여부를 기록한다.
- [ ] Windows 호스트에서 같은 인계 형식을 처리하는 계약 테스트를 추가하고, 실제 Windows 환경은 Windows 구현 이후 확인한다.
- [ ] 모바일은 마이크만 녹음하며 iOS가 시스템 오디오를 제공하지 않는다는 점, 보관함 동기화로 오디오가 전송된다는 점을 문서화한다.

## Global Constraints

- 모바일은 iPhone/iPadOS Obsidian에서 마이크 녹음·인계까지만 담당하고 로컬 ASR·화자 분석·시스템 오디오를 시도하지 않는다.
- 인계 형식은 Mac/Windows 공통이며 `schemaVersion`으로 진화한다.
- 기존 회의록·녹음·설정·복구 데이터를 덮어쓰지 않는다. 호스트 로컬 세션을 만든 뒤 원본 검증이 끝나기 전에는 모바일 원본을 삭제하지 않는다.
- `handle`·`sessionId`·경로는 검증하고 보관함 밖으로 벗어나는 경로를 거부한다.
- WebView 녹음이 실제 기기에서 불가능하면 M0에서 네이티브 녹음 컴패니언 앱 폴백으로 전환하되 인계 manifest·호스트 가져오기 작업은 유지한다.

## Completion Criteria

1. 실제 iPhone과 iPad에서 Obsidian 마이크 녹음 파일과 manifest가 생성되고 보관함 인계 폴더에 남는다.
2. Mac Obsidian이 이를 한 번만 가져와 전사·화자 분석·노트 반영을 완료한다.
3. 중복·실패·호스트 오프라인 상황에서도 원본과 필기가 보존되고 재시도할 수 있다.
4. macOS 기존 `npm run check`가 통과하고, Windows 호스트 계약 테스트가 동일 인계 형식을 통과한다.
