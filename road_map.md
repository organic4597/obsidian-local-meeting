# Local Meeting 개발 로드맵 (v0.16.0 → v1.0.0 개정판)

> 기준일: 2026-12-16 · 기준 브랜치: `develop` (정식 공개본 `0.21.1` · 관리 계정: `organic4597`)
>
> 대상 환경: Apple Silicon macOS 15+ · Obsidian Desktop (1~2인 메인테이너 기준)
>
> 상태 표기: **[완료]** 구현·자동 검증 반영 · **[부분 완료]** 일부 구현, 잔여 DoD 있음 · **[계획 완료]** 설계·구현 계획 작성, 구현 전 · **[미착수]** 계획만 있음

---

## 0. 현재 코드베이스 기준선 및 초안 대비 수정 사항

### 현재 구현 기준선 (실측 확인)
- **모듈 분리·테스트 기반**: `src/orchestrator/`, `src/ipc/`, `src/views/`가 분리되어 있고 핵심 도메인 로직은 Obsidian 비의존 순수 TS로 유지됩니다. 2026-12-15 기준 `npm run lint:community` 오류·경고 **0건**, Node 내장 러너(`tsx --test`) 기반 TS **230건**과 Python `unittest` **97건**이 모델 로드 없이 통과합니다.
- **내구성·복구 기반**: 회의별 세션 폴더(`{root}/{uuid}/`)에 연속 `recording.wav`, 원자적 `queue/audio-*.pcm`, `queue.sqlite`(`RevisionStore` 개정 이력·커서·ACK), `postprocess-v1.json`(단계별 아티팩트 캐시·재시도), `SessionRegistry`가 이미 구현되어 있습니다.
- **네이티브·워커 격리**: `native/CalendarBridge.swift`와 `native/SystemAudioBridge.swift`가 별도 바이너리로 분리되어 있고, Python 워커는 `protocol: 2` 버전 검증·`contextlib.redirect_stdout(sys.stderr)` 출력 격리·ASR 종료 후 `mx.clear_cache()`를 이미 수행합니다.
- **설치·화자 프로필 기반**: Obsidian 커뮤니티 정책을 준수하는 외부 `uv` 설치기(`installer/setup_runtime.py`, `installer/Install Local Meeting Support.command`)와 자동 탐색(`src/local-runtime.ts`), 동의 기반 로컬 256차원 음성 프로필(`src/voice-profiles.ts`, `worker/voice_features.py`)이 이미 구현되어 있습니다.

### 기존 로드맵 초안에서 제거·수정한 항목

| 기존 초안 항목 | 조치 | 사유 |
|---|---|---|
| 플러그인 설정 UI 내 `uv` 원클릭 설치 위저드 (P1-2/R7) | **폐기 → 외부 설치기 고도화로 전환** | Obsidian 커뮤니티 개발자 정책이 플러그인 자체/의존성 다운로드·설치를 금지함. 외부 설치기(`installer/`)가 이미 존재함 |
| `draft.jsonl` 실시간 저널링 신규 도입 (P0-2) | **폐기** | `recording.wav` + `queue/audio-*.pcm` + `queue.sqlite`(`RevisionStore`)로 이미 더 강한 내구성을 확보함 |
| 노트 Frontmatter에 `status: post-processing` 삽입 (P0-1/P3-1) | **폐기** | 사용자 마크다운에 내부 제어 문법을 넣지 않고 외부 세션 메타데이터(`meeting.json`, `postprocess-v1.json`)에 분리 보관하는 원칙 유지 |
| 순수 도메인 재추출 + Vitest 도입 (R3/R8-a) | **범위 재정의** | 핵심 도메인 모듈은 이미 순수 TS이고 `tsx --test`로 자동 검증 중. 당시 병목은 `src/main.ts`에 몰린 상태·UI 분리 |
| Swift 캡처/캘린더 바이너리 분리 (R5 전반) | **제거(기구현)** | `CalendarBridge.swift`와 `SystemAudioBridge.swift`는 이미 별도 바이너리. 장치 핫스왑 방어에만 집중 |
| 로컬 음성 임베딩 저장소 신규 구축 (P2-3 전반) | **축소(기구현)** | `voice-profiles.ts`·`voice_features.py` 기구현. EventKit `attendees` 연동만 추가 |

---

## 1. 우선순위 마스터 로드맵 (선행 리팩토링 + 기능/안정화 통합)

모든 마일스톤은 **선행 리팩토링(Enabler) → 기능·안정화(User Value)** 순서를 따릅니다.

| 우선순위 | 목표 버전 | 선행 리팩토링 (Enabler) | 핵심 기능·안정화 과제 | 예상 기간 | 변경 레이어 |
|---|---|---|---|---|---|
| **P0-0** | `v0.16.0` | 개발 도구 `npm audit` 정리 + 경량 PR CI 워크플로 구축 `[완료]` | 커뮤니티 스토어 제출 마감, 외부 `installer/` 새 Mac 실환경 검증, OAuth 공개 적합성 확정 | 약 1주 | `.github/`, `installer/`, `docs/` |
| **P0-1** | `v0.16.1` | **[R1]** `src/main.ts` 상태·UI 분리 → `CaptureController` + `PostProcessQueue` + 불변 세션 스냅샷 `[완료]` | **연속 녹음 지원 (Capture-First 비동기 후처리 큐)** — 24GB+ 병렬 / 16GB 지연 실행 `[완료]` | 약 1.5~2주 | `src/`, `worker/` |
| **P0-2** | `v0.16.2` | **[R2]** `ProcessSupervisor` 통합(`spawn`/`execFile` 일원화, `SIGKILL`, 부모 소멸 감지) `[완료]` | **좀비·고아 워커 차단** + **초기 3초 무음 캡처 조기 경고** `[완료]` | 약 1~1.5주 | `src/`, `worker/` |
| **P1-1** | `v0.17.0` | **[R3]** Swift 코어오디오 장치 변경 감지·재초기화 + IPC 이벤트 계약 픽스처 고정 `[완료]` | **에어팟 탈착 등 입력 장치 전환 방어** + 중단 세션 자동 복구 안내 `[완료]` | 약 2주 | `native/`, `worker/`, `src/`, `tests/` |
| **P1-2** | `v0.17.x` | **[R4]** 릴리즈 빌드·서명·공증 파이프라인 자동화 **[부분 완료]** | **Apple 코드 서명·공증(Notarization)** + 외부 설치기 비개발자 온보딩 UX 개선 **[부분 완료]** — Developer ID 서명 훅·설치기 UX는 반영, 공증·스테이플링·비터미널 설치는 잔여 | 약 2~3주 | `native/`, `installer/`, `scripts/`, `.github/` |
| **P1-3** | `v0.17.0` | **[R4-b]** 후처리 파이프라인 화자 구분 분기(`diarization: on/off`) 및 런타임 준비 검사 모드별 분리 `[완료]` | **화자 구분 On/Off (전사·요약 전용 고속 모드)** + **Cohere Transcribe 2 (2B 8-bit MLX) 기본 ASR 교체** `[완료]` | 약 1주 | `src/`, `worker/`, `tests/` |
| **P1-4** | `v0.19.0` | 소스 사이드카 WAV·매니페스트 + 앱 그룹/다중 PID + 시각적 앱 피커 **[부분 완료]** | **로컬/온라인 소스 분리 화자 귀속** — 마이크 쪽 인원수 설정 재사용, 온라인 인원 자동 추정, 브라우저 확장·탭 캡처 제외 **[부분 완료]** — 0.19.0 릴리스 포함, 실제 앱 E2E 잔여 | 약 2~3주 | `native/`, `worker/`, `src/`, `tests/` |
| **P2-1** | `v0.18.0` | **[R5]** 제공자 분기 및 로컬 LLM용 스키마 완화/재시도 계층 **[완료]** | **로컬 LLM(Ollama / MLX-LM) 순차 요약 백엔드** (완전 오프라인 요약 완결성) **[완료]** — 0.18.0에 localhost 연결부·2단계 프리셋 라우팅·캐시 격리 반영 | 약 2~3주 | `src/`, `tests/` |
| **P2-2** | `v0.18.x` | **[R6]** 후처리 선점(Graceful Preemption) 신호 및 파생 파일 무결성 검증 정리기 **[부분 완료]** | **사양별 후처리 스케줄러(선점 / 24GB+ Opt-in 병렬)** + 완료 세션 `queue/*.pcm` 선택 정리 **[부분 완료]** — 스케줄러·선점은 구현, PCM 정리·16GB/24GB 실측은 잔여 | 약 1.5~2주 | `src/`, `worker/` |
| **P1-5** | `v0.20.0` | 로케일 코어·카탈로그 parity·`pipeline.json.language` 전달 **[완료]** | **한국어/영어 전환** — 설정·명령·UI·ASR·AI 프리셋/스킬·요약·노트·워커·native 권한·설치기 영어 지원 **[부분 완료]** — 0.20.1에서 UI·명령·파일/시스템/앱 ASR·2인 화자·캘린더·설치기·30분 파일 소크 확인, 실제 OpenAI/로컬 LLM 요약·새 TCC 권한·실제 앱 실시간 30~60분 E2E 잔여 | 약 1주 | `src/`, `worker/`, `native/`, `installer/`, `tests/` |
| **P1-6** | `v0.21.0` | 런타임 locale 파일 자동 발견·검증·계층별 로케일 전달 **[완료]** | **번역 파일 기반 언어 확장** — `locales/<code>.json` 추가만으로 UI·AI·워커·설치기·helper 언어 추가 **[완료]** — 실제 제3언어 번역과 GUI E2E 별도 | 약 1주 | `locales/`, `src/`, `worker/`, `installer/`, `native/`, `tests/` |
| **P2-3** | `v0.19.0` | `CalendarBridge.swift` 이벤트 `attendees` 필드 확장 **[미착수]** | **EventKit 참석자 명단 연계 화자 프로필 후보 부스팅** (원클릭 승인 UI) **[미착수]** | 약 1~2주 | `native/`, `src/` |
| **P3-1** | `v1.0.0` | 외부 세션·메타데이터 스키마(`meeting.json`, `postprocess-v1.json`, `registry.json`) v1 동결 및 마이그레이터 **[미착수]** | **정식 버전 하위 호환 동결** + 릴리즈 전 실모델 CER/DER·장시간(30~60분) 품질 게이트 정착 **[미착수 · 기반 존재]** | 약 2주 | `src/`, `scripts/`, `tests/` |

### 2026-12-15 기준 잔여 실행 순서

1. **P1-4·P1-5 수동 E2E (현재 작업)**: 0.19.0에 소스 분리 캡처를, 0.20.0에 한국어/영어 전환을 구현했습니다. 0.20.1에서 영어 UI·명령·파일/시스템/앱 ASR·2인 화자 분리·캘린더·설치기·30분 파일 소크를 확인했습니다. 실제 OpenAI/로컬 LLM 요약, 새 TCC 권한 승인, 실제 회의 앱의 실시간 30~60분 캡처를 마쳐야 완료로 전환합니다. 브라우저 확장과 탭 단위 캡처는 제외합니다.
2. **P1-2 마감**: `notarytool`·스테이플링·`spctl --assess`를 릴리즈 게이트에 추가하고, 초기화된 Apple Silicon Mac에서 설치→자동 재연결→업데이트→복구를 검증합니다.
3. **P2-2 잔여 마감**: `recording.wav` SHA-256 검증 후 완료 세션의 `queue/*.pcm`과 `sources/*.wav`를 선택 정리하는 옵션을 추가하고, 16GB/24GB 피크 RSS·오디오 드롭 실측을 기록합니다.
4. **P2-3 구현**: EventKit 참석자 → 캘린더 이벤트 모델 → 음성 프로필 후보 부스팅 → 원클릭 승인 UI를 연결합니다.
5. **P3-1 정착**: 외부 메타데이터 스키마 v1 동결과 마이그레이션 회귀 테스트를 먼저 고정하고, CER/DER·30~60분 장시간 측정을 릴리즈 필수 게이트로 연결합니다.

> P2-1의 기능 구현과 localhost Mock 테스트는 0.18.0에 반영됐습니다. 실제 로컬 모델을 사용한 네트워크 차단 E2E와 음성 품질 측정은 P3-1 릴리즈 게이트에서 통합 검증합니다.

---

## 2. 단계별 상세 실행 명세 및 완료 기준 (DoD)

### Phase 0. 커뮤니티 공개 배포 마감 및 CI 안전망 (`v0.16.0` · P0-0)
현재 브랜치의 공개 배포 준비를 완료하고, 이후 리팩토링·패치에서 회귀를 막는 최소 CI를 먼저 세웁니다.
- **경량 PR CI 구축 (`.github/workflows/ci.yml`)**: macOS/Linux 러너에서 모델 가중치 없이 `npm run lint:community`, `tsc --noEmit`, `npm test`, `npm run test:worker`, `npm run package:distribution`을 매 PR마다 자동 검증합니다.
- **제출 블로커 마감**:
  - `npm audit` 개발 의존성 moderate 경고 4건 점검 및 처리 기록.
  - 외부 설치기(`installer/Install Local Meeting Support.command`)를 초기화된 Apple Silicon Mac에서 처음 설치 → Obsidian 자동 재연결 → 업데이트 → 복구까지 E2E 실검증.
  - 브라우저 ChatGPT OAuth의 타 사용자 공개 배포 적합성 확인(공개 배포 제한 시 안내 문구 명시 및 API Key/로컬 LLM 전환 경로 안내).
- **DoD**: `v0.16.0` semver 태그, 개별 스토어 자산(`main.js`, `manifest.json`, `styles.css`), 별도 지원 패키지가 CI와 체크섬 검증을 통과.

---

### Phase 1. 연속 녹음 확보 및 프로세스 결함 격리 (`v0.16.1 ~ v0.16.2` · P0-1 ~ P0-2)

#### [P0-1] `src/main.ts` 해체 및 Capture-First 비동기 후처리 큐 (`v0.16.1`)
- **현재 병목**: `src/main.ts`가 단일 `meeting`/`bridge`/`closing`/`summaryBusy`를 점유하고 `validate()`가 `bridge || summaryBusy` 중 새 녹음을 차단합니다. 또한 `worker/text_worker.py`가 녹음·전사 마감 뒤 같은 프로세스 안에서 `community_pipeline.finalize()`까지 끝날 때까지 반환하지 않아, 30분 회의 후처리(약 2분+) 동안 다음 회의 녹음을 시작할 수 없습니다.
- **선행 리팩토링 (R1)**:
  - `src/main.ts`(754줄)에서 `MeetingView`, `MeetingSettings`, 모달 클래스를 `src/views/`로 분리.
  - 단일 세션 상태를 `CaptureController`(전면 녹음 전용)와 `PostProcessQueue`(백그라운드 FIFO 큐)로 분리하고, 종료 시점에 세션 경로·노트 경로·설정 스냅샷을 불변 `QueuedSession` 객체로 전달.
  - `worker/text_worker.py`에 `--capture-only`(또는 캡처·전사 마감 후 즉시 종료) 모드를 분리하고, 화자 분리·단어 정렬은 기존 `--refine-only` 경로로 `PostProcessQueue`가 별도 실행하도록 분리.
- **메모리 보호형 지연 실행 (기본값)**: 새 녹음이 진행 중일 때는 16GB 통합 메모리 경합과 오디오 드롭을 막기 위해 큐에 쌓인 후처리 착수를 보류하고, 캡처가 Idle로 돌아오면 순차 실행.
- **가시화**: 사용자 마크다운 본문/Frontmatter는 건드리지 않고 Obsidian 하단 상태바(`후처리 대기 N건`)와 상세 패널에 대기 큐·진행 상태를 표시.
- **DoD**: 30분 분량 회의 종료 클릭 후 1초 이내에 새 회의 녹음을 시작할 수 있고, 두 회의의 전사·화자 분석 결과가 각각의 노트와 세션 폴더에 섞이지 않고 반영됨을 자동 통합 테스트(Mock 워커) 및 실제 앱에서 확인.

#### [P0-2] `ProcessSupervisor` 통합, 고아 워커 차단 및 초기 무음 감지 (`v0.16.2`)
- **선행 리팩토링 (R2)**:
  - `src/bridge.ts`, `src/calendar.ts`, `src/dictionary.ts`, `src/main.ts`(3곳)에 흩어진 `spawn`/`execFile` 호출을 공통 `src/ipc/process-supervisor.ts`로 통합.
  - `dispose()`/`onunload()` 시 `stop` 명령 + `stdin.end()` 후 유예 시간(예: 5초) 초과 시 `SIGTERM → SIGKILL` 단계적 정리 보장.
  - `worker/community_diarize.py`에 부모 프로세스 감시(stdin EOF 또는 `os.getppid()` 주기 확인) 스레드를 추가해 Obsidian/부모 워커 강제 종료 시 MPS GPU/RAM 고아 프로세스 잔류 차단.
- **초기 무음(Silent Failure) 감지기**:
  - `worker/capture.py`가 이미 산출하는 `rmsDbfs`/`peakDbfs`/`samples`를 활용해 녹음 시작 후 초기 2~3초간 실효 입력이 무음 임계치 이하(예: `rmsDbfs <= -100`)에 머물면 즉시 비차단 경고 배너와 macOS 마이크·시스템 오디오 권한 점검 안내를 표시(녹음 자체는 강제 중단하지 않음).
- **DoD**: 녹음 및 Community-1 후처리 도중 Obsidian을 `kill -9`로 강제 종료해도 잔류 Python/Swift 프로세스 0개, 기존 `recording.wav`/`queue.sqlite` 정상 복구; 권한 차단·무음 입력 시 3초 내 경고 노출.

---

### Phase 2. 오디오 안정성 및 배포 신뢰도 확보 (`v0.17.0 ~ v0.17.x` · P1-1 ~ P1-2)

#### [P1-1] 오디오 장치 핫스왑 방어 및 IPC 계약 고정 (`v0.17.0`)
- **Swift 장치 전환 방어 (R3)**: `native/SystemAudioBridge.swift`에 `kAudioHardwarePropertyDefaultInputDevice` 변경 리스너와 비-48kHz 입력 장치 대응(또는 명시적 리샘플링/안전 재초기화)을 추가해 에어팟 탈착·입력 전환 시 녹음이 즉사하지 않도록 개선. 복구 불가능한 구간이 생기면 무음 패딩 대신 불연속 진단 이벤트를 명시적으로 기록.
- **IPC 계약 고정**: `src/model.ts`의 `parseEvent()`와 Python/Swift 입출력 메시지 포맷을 공유 테스트 픽스처(`tests/fixtures/ipc/`)로 고정해 TS·Python 양쪽 테스트가 동일 샘플을 검증.
- **중단 세션 자동 복구 안내**: 플러그인 재시작 시 `SessionRegistry`/`postprocess-v1.json`에서 미완료 세션이 감지되면 원클릭 복구·이어서 처리 알림 제공.
- **DoD**: 녹음 중 입력 장치 변경 시 크래시 없이 녹음 유지(또는 불연속 경고를 남기고 원음 보존), IPC 양방향 계약 픽스처 테스트 통과.

#### [P1-2] Apple 코드 서명·공증 및 외부 설치기 온보딩 개선 (`v0.17.x`)
- **현재 상태 (2026-12-15)**: `.github/workflows/release.yml`에 Secrets 기반 Developer ID 서명 훅과 `codesign --verify`가 있습니다. Secrets가 없으면 ad-hoc 서명을 유지하며, `notarytool`·스테이플링·`spctl --assess`는 아직 없습니다. 외부 설치기는 체크섬·4단계 안내·이어받기·약관 안내를 갖췄지만 여전히 터미널 `.command` 형식입니다.
- **서명·공증 자동화 (R4)**: GitHub Actions macOS Apple Silicon 러너에서 `CalendarBridge`, `Local Meeting Audio.app`, 별도 지원 패키지를 Apple Developer ID로 코드 서명 및 공증(Notarization)해 Gatekeeper 경고 제거(현재 `scripts/build_native.sh`의 ad-hoc `--sign -` 대체).
- **비개발자 외부 설치 UX**: Obsidian 정책을 준수하는 외부 설치기 구조를 유지하면서, `.command` 셸 실행 대신 직관적인 단계별 진행 표시·체크섬·이어받기·Community-1 약관 안내가 통합된 배포 형태(서명된 `.pkg` 또는 경량 macOS 설치 앱)로 개선.
- **DoD**: 서명·공증 검증(`spctl --assess`, `codesign --verify`) 통과 및 비개발자 기준 터미널 명령 입력 없이 외부 설치기 실행 → Obsidian 자동 재연결까지 완료.

#### [P1-3] 화자 구분 On/Off — 전사·요약 전용 고속 모드 (`v0.17.x`)
- **배경**: 강의·세미나·1인 메모·단순 회의 요약처럼 누가 말했는지 나눌 필요가 없는 경우, Community-1/MPS 화자 분리 대기 시간과 메모리 점유(및 Hugging Face 게이트 모델 의존성)를 생략하고 곧바로 본문 확정·AI 요약으로 넘어갈 수 있어야 합니다.
- **설정 및 UX**:
  - 플러그인 기본 설정(`화자 구분 사용` On/Off 기본값)과 새 회의 시작 전 토글(이번 회의만 끄기/켜기)을 제공합니다.
  - Off 선택 시 실시간 잠정 화자 구분과 종료 후 `community_pipeline` / `community_diarize` 실행을 건너뛰고, 전사 확정 즉시 화자 접두사 없는 문단 형식(시간 표시 옵션은 유지)으로 노트를 마감한 뒤 선택적 AI 요약으로 직행합니다.
  - **사후 재분석 보존**: Off로 기록한 회의도 원본 `recording.wav`와 세션 메타데이터를 동일하게 보존하므로, 추후 필요 시 상세 보기의 **Community-1 재분석**으로 언제든 화자 구분을 추가 실행할 수 있습니다.
  - **런타임 검사 분리 (R4-b)**: 화자 구분 Off 모드에서는 Community-1 모델이 미설치된 환경에서도 녹음·전사·요약이 차단되지 않도록 `src/local-runtime.ts` 준비 검사를 모드별로 분리합니다(추후 설치기 `--asr-only` 경량 설치 옵션 확장 기반).
- **DoD**: 화자 구분 Off로 회의 종료 시 Community-1 프로세스 기동 0회 및 즉시 요약 가능; 동일 세션 사후 재분석 시 기존 필기·수동 수정 보호 유지; Community-1 미설치 상태에서도 Off 모드 녹음·전사 정상 통과.

#### [P1-4] 시각적 앱 선택과 로컬/온라인 소스 분리 화자 귀속 (`v0.19.0`)
- **현재 상태 (2026-12-16)**: `feature/source-separated-capture`를 `develop`에 병합하고 0.19.0 릴리스에 포함했습니다. 병합 후 TypeScript **251건**, Python **119건**, `lint:community`, 플러그인 빌드, 배포 패키지, native 빌드가 통과했습니다. 실제 Obsidian GUI·권한·앱별 녹음·30~60분 E2E는 남아 있습니다. 설계는 [source-separated-capture-design.md](docs/superpowers/specs/2026-12-15-source-separated-capture-design.md), 계획은 [visual-app-picker.md](docs/superpowers/plans/2026-12-15-visual-app-picker.md)와 [source-separated-diarization.md](docs/superpowers/plans/2026-12-15-source-separated-diarization.md)를 따릅니다.
- **시각적 앱 선택**: Core Audio가 보고하는 오디오 프로세스를 상위 앱으로 묶고 앱 아이콘·이름·창 제목·썸네일을 표시합니다. 썸네일을 사용할 수 없으면 아이콘 목록으로 대체하며 PID는 숨깁니다. 창을 선택해도 캡처는 프로세스 단위이므로 브라우저 탭 단위 캡처는 제공하지 않습니다.
- **소스 분리 캡처**: 기존 모노 `recording.wav`와 ASR 큐를 유지하면서 `sources/microphone.wav`, `sources/system.wav`, `sources.json`을 추가합니다. ASR·재생·복구는 기존 믹스를 사용하고 화자 분석만 소스를 나눠 실행합니다.
- **인원수 UX**: 시스템/앱 녹음에서 기존 `speakerCount`/`speakerCountMode`를 마이크 쪽 인원수로 적용합니다. 온라인 쪽은 기본 자동 추정이며 고급 설정으로 별도 지정할 수 있습니다.
- **화자 귀속**: 로컬과 온라인 turn에 서로 다른 ID와 `source`를 부여해 하나의 `speaker_refinement` 이벤트로 병합합니다. 소스 분리 모드의 실시간 잠정 화자 라벨은 끄고, 음성 프로필 특징은 로컬 마이크 소스에서만 추출합니다. 한쪽 소스 분석이 실패하면 부분 화자를 확정하지 않고 단계 전체를 실패 처리합니다. 소스 파일이 없는 소스 분리 세션은 마이크 인원수를 믹스에 적용하지 않고 자동 추정으로 폴백합니다.
- **앱 수명**: 시작 시 선택한 오디오 PID를 고정하고 상위 앱 종료 시 명시적으로 녹음을 중단합니다. 시작 후 새 오디오 PID를 자동 추가하지 않습니다.
- **DoD**: 마이크 1명+온라인 1명, 마이크 2명+온라인 2명 E2E에서 소스별 화자가 섞이지 않음; 앱 아이콘/썸네일 및 권한 거부 폴백 확인; 기존 모노 세션 재생·재분석·복구 회귀 없음; 소스 파일 정렬·쓰기 실패·30~60분 자원 사용량 기록.

---

### Phase 3. 오프라인 요약 완결성·리소스 최적화·화자 추천 고도화 (`v0.18.0 ~ v0.19.0` · P2-1 ~ P2-3)

#### [P2-1] 로컬 LLM(Ollama / MLX-LM) 요약 백엔드 (`v0.18.0`)
- **현재 상태 (2026-12-15)**: 0.18.0에 `src/local-llm.ts`가 추가됐습니다. `localhost`·`127.0.0.1`·`[::1]`만 허용하고 OpenAI 자격증명을 로컬 요청에 전달하지 않습니다. `<think>`·코드펜스 제거, 누락 필드 보정, `response_format` 폴백, `local:<model>` 캐시 격리를 지원하며, 10종 정리 프리셋의 2단계 자동 라우팅도 OpenAI와 같은 경로로 동작합니다. 기존 OpenAI 요약은 선택 사항으로 유지됩니다.
- **당초 프로바이더 추상화 (R5)**: `src/ai-summary.ts`의 OpenAI Responses API 강결합을 `SummaryProvider` 인터페이스로 분리하고, 로컬 `Ollama` 및 `mlx_lm.server`(OpenAI 호환 로컬 엔드포인트)를 추가. 실제 구현은 별도 인터페이스 파일 대신 `local-llm.ts`와 제공자 분기로 단순화했다.
- **직렬 메모리 관리**: 16GB 통합 메모리 스왑 방지를 위해 Community-1 워커가 완전히 종료된 직후 요약 요청을 호출하는 직렬 파이프라인 유지.
- **소형 로컬 모델 대응**: 4B~8B 로컬 모델은 현재의 엄격한 `summarySchema`/`validateSummary()`(모든 항목에 segment ID 근거 + 상대 날짜 + 용어 후보 + 인물별 요약)에서 실패율이 높으므로, ① 섹션 분할 호출 또는 ② JSON 복구 재시도 + 검증 실패 항목만 격리하는 완화 경로를 프로바이더 정책으로 설계.
- **DoD**: 외부 네트워크 완전 차단 상태에서 Ollama 또는 MLX-LM으로 회의 정리 노트 생성 및 근거 시간 구간 클릭 재생 동작 확인.

#### [P2-2] 사양별 후처리 스케줄러 및 파생 파일 정리 (`v0.18.x`)
- **현재 상태 (2026-12-15)**: `src/orchestrator/postprocess-queue.ts`의 `resolvePostprocessPolicy()`가 24GB 이상에서는 `concurrent`, 16GB에서는 `defer`를 선택합니다. 16GB 보호 모드에서는 진행 중 후처리를 선점해 큐 앞에 다시 넣고, 재전사 후보 정리는 메모리 모드와 무관하게 항상 선점합니다. 설정의 자동/동시/보류 선택과 관련 자동 테스트도 반영됐습니다. 반면 완료 세션의 `queue/*.pcm` 선택 정리와 WAV 무결성 게이트는 아직 없으며, `nice` 대신 선점 방식으로 구현했습니다. 16GB/24GB 피크 RSS·오디오 드롭 실측 보고도 남아 있습니다.
- **선점 및 Opt-in 병렬 모드 (R6)**: 후처리 실행 중 새 녹음이 시작되면 진행 중인 Community-1을 안전 중단·재큐잉(Graceful Preemption)하거나 우선순위를 낮춤(`nice`). 24GB 이상 Mac에서는 실측 검증 후 Opt-in 병렬 처리 옵션 제공.
- **파생 PCM 정리 정책**: 회의가 정상 완료되고 `recording.wav` SHA-256 무결성이 검증된 세션에 한해 `queue/*.pcm` 선택적 정리 옵션 제공(1시간당 약 115MB 중복 디스크 절감, 원본 WAV는 항상 보존). P1-4 이후에는 `sources/*.wav`도 같은 무결성·선택 정리 정책에 포함한다.
- **DoD**: 16GB/24GB 환경에서 피크 RSS·오디오 드롭 0건 실측, 정리 실행 전후 원본 WAV 및 재생 기능 무결성 유지.

#### [P2-3] EventKit 참석자 연계 화자 프로필 후보 부스팅 (`v0.19.0`)
- **현재 상태 (2026-12-15)**: 미착수입니다. `CalendarBridge.swift`와 `src/calendar-model.ts`에 `attendees` 필드가 없고, 참석자 가중치·표식·참석자 기반 승인 흐름도 없습니다. 음성 프로필 후보와 수동 연결 UI는 이미 있으므로 이 기반을 재사용합니다.
- **기존 기반 확장**: 이미 구현된 256차원 로컬 음성 프로필(`src/voice-profiles.ts`, `worker/voice_features.py`)은 유지하고, `native/CalendarBridge.swift`가 일정의 `attendees`(이름) 목록을 함께 반환하도록 확장.
- **후보 추천 결합**: 회의 시작 시각과 겹치는 캘린더 일정의 참석자 명단을 읽어 기존 음성 프로필 매칭 후보에 가중치/표식을 제공하고, 자동 확정이 아닌 원클릭 승인 UI로 제안.
- **DoD**: 참석자가 등록된 반복 회의에서 미연결 음성 그룹 후보 상단에 실제 참석자가 표시되며, 사용자 승인 전 자동 이름 덮어쓰기 0건.

---

### Phase 4. 스키마 동결 및 정식 릴리즈 품질 게이트 (`v1.0.0` · P3-1)
- **현재 상태 (2026-12-15)**: `registry.json`, `postprocess-v1.json`, `local-runtime.json` 등에 개별 `schemaVersion:1`과 백업·형식 검사가 있지만, `meeting.json`은 명시적 `schemaVersion` 없이 `pipelineVersion` 등에 의존합니다. 통합 v1 동결 문서·마이그레이터·구버전 회귀 픽스처는 없습니다. `scripts/evaluate_quality.py`와 CER/DER 단위 테스트는 있으나 릴리즈 워크플로의 임계치 게이트에는 연결되지 않았고, 실제 한국어 회의 CER/DER·30~60분 장시간 RSS/UI 지연 보고서도 아직 없습니다.
- **외부 데이터 스키마 v1 동결**: 노트 마크다운 비오염 원칙을 유지하면서 `meeting.json`, `postprocess-v1.json`, `registry.json`, `local-runtime.json`, `sources.json`의 스키마 버전을 공식화하고 구버전 세션 읽기·마이그레이션 회귀 테스트 고정.
- **품질 게이트 이원화**:
  - **PR CI (GitHub Actions)**: 모델 없이 도는 빠른 검증(`lint:community`, `tsc`, TS/Python 단위·Mock 통합 테스트, 패키징 검증).
  - **릴리즈 게이트 (로컬 Apple Silicon 실측)**: `scripts/evaluate_quality.py` 기반 한국어 정답셋 CER / 구간 DER 임계치 확인 + 30~60분 장시간 실시간 공급 시 UI 입력 지연·메모리(RSS) 리포트 기록.

---

## 3. `src/` 점진적 구조 정리 청사진 (최소 변경 원칙)

이미 순수 TS로 분리된 도메인 모듈(`model.ts`, `editor-changes.ts`, `live-preview.ts`, `speaker-refinement.ts`, `postprocess.ts`, `session-registry.ts`, `voice-profiles.ts` 등)은 경로 이동 없이 유지합니다. P0~P2에서 추가된 실제 경계는 다음과 같습니다.

```text
src/
├── main.ts                      # Plugin 진입점·명령 등록·서비스 조립
├── orchestrator/                # [P0-1 / R1 · P2-2 / R6]
│   ├── capture-controller.ts    # 전면 녹음 수명주기 (종료 즉시 Idle 복귀)
│   └── postprocess-queue.ts     # 후처리 FIFO·16GB 선점·24GB+ 병렬 정책
├── ipc/                         # [P0-2 / R2]
│   └── process-supervisor.ts    # spawn/execFile 통합, 타임아웃, SIGTERM→SIGKILL 정리
├── views/                       # [P0-1 / R1]
│   ├── meeting-view.ts          # MeetingView (ItemView)
│   └── meeting-settings.ts      # MeetingSettings (PluginSettingTab)
├── local-llm.ts                 # [P2-1] localhost 전용 Ollama / MLX-LM 연결부
├── ai-presets.ts                # [P2-1 이후] 정리 프리셋·자동 라우팅
├── ai-summary.ts                # OpenAI / 로컬 LLM 공통 요약 입력·검증
├── audio-health.ts              # [P0-2] 초기 무음 감지
├── recovery-scan.ts             # [P1-1] 중단 세션 읽기 전용 스캔
└── (기존 순수 도메인/어댑터 모듈 유지)
```

P2-1은 별도 `providers/summary-provider.ts`를 만드는 대신 `local-llm.ts`와 `ai-summary.ts`의 제공자 분기로 구현했습니다. 이후 잔여 작업은 대규모 경로 이동보다 P2-2 파생 파일 정리, P2-3 캘린더 참석자 연결, P3-1 스키마 경계 고정에 집중합니다.

---

## 4. 상시 운영 기준, 범위 가드레일 및 실행 원칙

### 외부 환경 변화 대응 프로토콜
- **macOS 메이저/보안 업데이트 (Hotfix)**: `SystemAudioBridge`(Core Audio Tap), 마이크 TCC 권한, EventKit 접근을 최우선 점검하고 이상 시 정기 마일스톤보다 우선 패치.
- **Obsidian(Electron) 메이저 업그레이드 (Patch)**: 자식 프로세스 `spawn` 환경, `onunload` 정리, CM6 고스트 위젯·위젯 재생 동작 확인 후 `versions.json` 갱신.
- **신규 한국어 로컬 ASR/화자 모델 공개 (Minor)**: 기본 모델 즉시 교체 금지. `scripts/evaluate_quality.py` 동일 정답셋에서 CER·DER·피크 메모리를 비교 검증한 뒤 실험 옵션으로 먼저 추가.

### 의도적 보류 항목 (Out-of-Scope until v1.0)
- **Windows / Linux / 모바일 포팅**: Core Audio Tap과 Apple Silicon MLX/MPS 통합 메모리 최적화에 집중하기 위해 v1.0까지 보류.
- **상시 상주 데몬(Warm VRAM Daemon)**: 유휴 시 수 GB 통합 메모리 점유를 피하기 위해 회의·후처리 시에만 띄우고 즉시 해제하는 온디맨드 원칙 유지.
- **플러그인 내부 자동 의존성/모델 다운로드**: Obsidian 커뮤니티 정책 위반이므로 영구 제외(외부 설치기 원칙 유지).

### 리팩토링 실행 가드레일
1. **Strangler Fig 점진 분리**: 빅뱅 리라이트를 금지하고, 각 마일스톤(P0-1, P0-2 등)에 필요한 결합만 `main.ts`에서 단계적으로 추출.
2. **특성화 테스트 선고정**: 구조 변경 전 기존 동작을 검증하는 테스트를 먼저 추가하고, 매 단계 `npm run lint:community` 및 `npm run check` 통과를 필수 조건으로 유지.
3. **리팩토링 커밋과 기능 커밋 분리**: 동작 보존(파일 이동·인터페이스 추출) 커밋과 동작 변경(큐 스케줄링·신규 기능) 커밋을 분리해 회귀 추적(`git bisect`) 가능성 확보.

---

## 5. 문서 기준과 갱신 규칙

- **현재 로드맵**: 이 문서를 기준으로 합니다. 마일스톤 상태는 실제 코드·테스트·GitHub Release를 대조해 갱신합니다.
- **검증 설계**: 잔여 마일스톤의 자동·수동 검증과 증거 기준은 [roadmap-verification.md](docs/superpowers/plans/2026-12-15-roadmap-verification.md)를 따릅니다.
- **세부 구현 계획**: `docs/plans/`는 작성 시점의 설계 기록입니다. 현재 완료 상태를 뜻하지 않습니다.
- **검증 이력**: `docs/STATUS.ko.md`는 0.15.0까지의 실모델·설치 검증 기록을 보존하고, 상단에 현재 버전과 이 문서로 가는 링크를 둡니다.
- **릴리즈 노트**: `docs/releases/README.md`에서 버전별 노트로 이동합니다. 0.16.0 이후 항목은 GitHub Release를 원본으로 링크합니다.
- **과거 설계서**: `docs/PLAN.ko.md`, `docs/LOCAL-QUALITY-DESIGN.ko.md`, `docs/BENCHMARKS.ko.md`의 모델명·수치는 당시 기준선이며 현재 구현 상태로 해석하지 않습니다.

---

## 6. 별도 R&D: Rust 런타임 계층 검토

Python 비중 축소는 **캡처·큐·저장·IPC 런타임**과 **MLX/PyTorch 추론**을 나눠 검토합니다. 상세 범위·장단점·리스크는 [Rust 런타임 계층 전환 검토](docs/superpowers/specs/2026-12-16-rust-runtime-evaluation.md)를 따릅니다.

- **1차 후보**: 오디오 캡처, WAV/PCM, SQLite 큐, 복구, 프로세스 오케스트레이션을 Rust로 옮기고 Python은 추론 사이드카로 유지합니다.
- **별도 연구**: Cohere/MLX ASR과 pyannote 화자 분석의 Rust/네이티브 실행 경로. 모델 추론이 병목이면 Rust 전환만으로 체감 지연이 줄지 않을 수 있습니다.
- **진행 조건**: 단계별 지연 계측 → 캡처·큐 파일럿 → 시작 시간·CPU·RSS·드롭 비교 → 확대 여부 결정. P1-4와 동시에 전면 재작성하지 않습니다.
- **금지선**: 품질 게이트와 Python 폴백 없이 추론 런타임을 제거하지 않습니다.
