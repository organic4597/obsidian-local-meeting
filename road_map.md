# Local Meeting 개발 로드맵 (v0.16.0 → v1.0.0 개정판)

> 기준일: 2026-12-08 · 기준 브랜치: `develop` (`0.16.0` 준비, 정식 공개본 `v0.15.0` · 관리 계정: `organic4597`)  
> 대상 환경: Apple Silicon macOS 15+ · Obsidian Desktop (1~2인 메인테이너 기준)

---

## 0. 현재 코드베이스 기준선 및 초안 대비 수정 사항

### 현재 구현 기준선 (실측 확인)
- **모듈 분리·테스트 기반**: `src/` 45개 모듈 중 36개가 이미 Obsidian 비의존 순수 TS로 분리되어 있습니다. `npm run lint:community` 오류·경고 **0건**, 자동 테스트는 Node 내장 러너(`tsx --test`) 기반 TS **174+건**과 Python `unittest` **87건**이 모델 로드 없이 동작합니다.
- **내구성·복구 기반**: 회의별 세션 폴더(`{root}/{uuid}/`)에 연속 `recording.wav`, 원자적 `queue/audio-*.pcm`, `queue.sqlite`(`RevisionStore` 개정 이력·커서·ACK), `postprocess-v1.json`(단계별 아티팩트 캐시·재시도), `SessionRegistry`가 이미 구현되어 있습니다.
- **네이티브·워커 격리**: `native/CalendarBridge.swift`와 `native/SystemAudioBridge.swift`가 별도 바이너리로 분리되어 있고, Python 워커는 `protocol: 2` 버전 검증·`contextlib.redirect_stdout(sys.stderr)` 출력 격리·ASR 종료 후 `mx.clear_cache()`를 이미 수행합니다.
- **설치·화자 프로필 기반**: Obsidian 커뮤니티 정책을 준수하는 외부 `uv` 설치기(`installer/setup_runtime.py`, `installer/Install Local Meeting Support.command`)와 자동 탐색(`src/local-runtime.ts`), 동의 기반 로컬 256차원 음성 프로필(`src/voice-profiles.ts`, `worker/voice_features.py`)이 이미 구현되어 있습니다.

### 기존 로드맵 초안에서 제거·수정한 항목

| 기존 초안 항목 | 조치 | 사유 |
|---|---|---|
| 플러그인 설정 UI 내 `uv` 원클릭 설치 위저드 (P1-2/R7) | **폐기 → 외부 설치기 고도화로 전환** | Obsidian 커뮤니티 개발자 정책이 플러그인 자체/의존성 다운로드·설치를 금지함. 외부 설치기(`installer/`)가 이미 존재함 |
| `draft.jsonl` 실시간 저널링 신규 도입 (P0-2) | **폐기** | `recording.wav` + `queue/audio-*.pcm` + `queue.sqlite`(`RevisionStore`)로 이미 더 강한 내구성을 확보함 |
| 노트 Frontmatter에 `status: post-processing` 삽입 (P0-1/P3-1) | **폐기** | 사용자 마크다운에 내부 제어 문법을 넣지 않고 외부 세션 메타데이터(`meeting.json`, `postprocess-v1.json`)에 분리 보관하는 원칙 유지 |
| 순수 도메인 재추출 + Vitest 도입 (R3/R8-a) | **범위 재정의** | 핵심 도메인 36개 모듈은 이미 순수 TS이고 `tsx --test`로 174+건 테스트 중. 실제 병목은 754줄 `src/main.ts`의 상태·UI 분리 |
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
| **P1-2** | `v0.17.x` | **[R4]** 릴리즈 빌드·서명·공증 파이프라인 자동화 (워크플로·설치기 UX 선행 완료) | **Apple 코드 서명·공증(Notarization)** + 외부 설치기 비개발자 온보딩 UX 개선 | 약 2~3주 | `native/`, `installer/`, `scripts/`, `.github/` |
| **P1-3** | `v0.17.0` | **[R4-b]** 후처리 파이프라인 화자 구분 분기(`diarization: on/off`) 및 런타임 준비 검사 모드별 분리 `[완료]` | **화자 구분 On/Off (전사·요약 전용 고속 모드)** + **Cohere Transcribe 2 (2B 8-bit MLX) 기본 ASR 교체** `[완료]` | 약 1주 | `src/`, `worker/`, `tests/` |
| **P1-4** | `v0.19.0` | 시각적 앱 선택(앱 그룹·아이콘·창 캐시) + `sources/` 사이드카 WAV·매니페스트 **[부분 완료]** | **시각적 앱 선택 + 소스 분리 캡처·로컬/온라인 화자 귀속** **[부분 완료]** — 자동 테스트 통과, 실제 앱 E2E·병합 잔여 | 약 2~3주 | `native/`, `src/`, `worker/`, `tests/`, `docs/` |
| **P2-1** | `v0.18.0` | **[R5]** `SummaryProvider` 인터페이스 추상화 및 로컬 LLM용 스키마 완화/재시도 계층 | **로컬 LLM(Ollama / MLX-LM) 순차 요약 백엔드** (완전 오프라인 요약 완결성) | 약 2~3주 | `src/`, `tests/` |
| **P2-2** | `v0.18.x` | **[R6]** 후처리 선점(Graceful Preemption) 신호 및 파생 파일 무결성 검증 정리기 | **사양별 후처리 스케줄러(선점 / 24GB+ Opt-in 병렬)** + 완료 세션 `queue/*.pcm`·`sources/*.wav` 선택 정리 | 약 1.5~2주 | `src/`, `worker/` |
| **P2-3** | `v0.19.0` | `CalendarBridge.swift` 이벤트 `attendees` 필드 확장 | **EventKit 참석자 명단 연계 화자 프로필 후보 부스팅** (원클릭 승인 UI) | 약 1~2주 | `native/`, `src/` |
| **P3-1** | `v1.0.0` | 외부 세션·메타데이터 스키마(`meeting.json`, `postprocess-v1.json`, `registry.json`) v1 동결 및 마이그레이터 | **정식 버전 하위 호환 동결** + 릴리즈 전 실모델 CER/DER·장시간(30~60분) 품질 게이트 정착 | 약 2주 | `src/`, `scripts/`, `tests/` |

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
- **DoD**: 화자 구분 Off로 회의 종료 시 Community-1 프로세스 기동 0회 및 즉시 요약 가능; 동일 세션 사후 재분석 시 기존 필기·수정 보호 유지; Community-1 미설치 상태에서도 Off 모드 녹음·전사 정상 통과.

#### [P1-4] 시각적 앱 선택 + 소스 분리 캡처·로컬/온라인 화자 귀속 (`v0.19.0`)
- **시각적 앱 피커**: `LocalMeetingAudio --list`가 Core Audio 출력 프로세스를 상위 일반 앱으로 묶고 아이콘(32×32)·창 제목·썸네일(최대 320×200, 앱당 8개)을 임시 캐시로 제공합니다. UI는 PID를 표시하지 않으며 화면 기록 권한이나 창 썸네일이 없어도 아이콘·이름으로 선택할 수 있습니다. 창을 골라도 앱 전체 오디오를 프로세스 단위로 캡처하며 브라우저 확장·탭 단위 캡처는 지원하지 않습니다.
- **다중 PID 수명**: 선택한 앱의 오디오 PID 집합은 시작 시 고정합니다. 상위 앱(`appPid`)이 종료되면 명시적 오류로 중단하고, 보조 오디오 PID가 종료돼도 상위 앱이 살아 있으면 계속합니다. 기존 `--pid`·`audioPid` 경로는 호환 유지합니다.
- **소스 사이드카**: 시스템/앱 녹음은 기존 16kHz 모노 `recording.wav`와 `queue/audio-*.pcm` 믹스를 그대로 만들면서 `sources/microphone.wav`, `sources/system.wav`, `sources.json`을 추가 저장합니다. 세 WAV는 같은 샘플 수·시간축을 유지하고, 소스 쓰기 실패는 녹음 실패로 처리합니다. 저장 공간은 시간당 약 345MB(믹스 115MB + 소스 2개)입니다.
- **소스별 화자 분석**: 후처리 단계 지문에 두 소스 digest와 원격 인원 옵션을 포함하고, Community-1을 한 프로세스에서 한 번 로드해 마이크(`local_*`, `speakerCount`/`speakerCountMode`)와 시스템(`remote_*`, `remoteSpeakerCount`/`remoteSpeakerCountMode`, 기본 자동)을 순차 분석한 뒤 기존 `speaker_refinement` overlap 규칙으로 병합합니다. 한쪽이라도 실패하면 최종 화자 결과를 방출하지 않으며, 소스가 없거나 잘못되면 믹스 자동 추정(`sourceFallback: mixed-auto`)으로 폴백합니다.
- **표시·UX**: 시스템/앱 선택 시 인원수 라벨이 `마이크 쪽 인원`으로 바뀌고 고급 영역에 `온라인 쪽 인원`이 추가됩니다. 기본 화자명은 `로컬 N`/`온라인 N`이며 노트 헤더·화자 모델 안내에 마이크 쪽·온라인 쪽 설정을 구분 기록합니다. 소스 분리 모드에서는 실시간 잠정 화자 라벨을 끄고(고스트 전사는 유지), 음성 프로필 특징은 마이크 소스에서만 추출합니다.
- **현재 상태 (2026-12-16)**: **[부분 완료]** 자동 테스트(TypeScript 248건·Python 119건, Swift 빌드·`--list` JSON 스키마)는 통과했습니다. 실제 Obsidian GUI·권한·Chrome/Meet/YouTube·Discord·Zoom 앱 선택, 30~60분 E2E는 아직 수동 검증이 필요합니다.

---

### Phase 3. 오프라인 요약 완결성·리소스 최적화·화자 추천 고도화 (`v0.18.0 ~ v0.19.0` · P2-1 ~ P2-3)

#### [P2-1] 로컬 LLM(Ollama / MLX-LM) 요약 백엔드 (`v0.18.0`)
- **프로바이더 추상화 (R5)**: `src/ai-summary.ts`의 OpenAI Responses API 강결합을 `SummaryProvider` 인터페이스로 분리하고, 로컬 `Ollama` 및 `mlx_lm.server`(OpenAI 호환 로컬 엔드포인트)를 추가.
- **직렬 메모리 관리**: 16GB 통합 메모리 스왑 방지를 위해 Community-1 워커가 완전히 종료된 직후 요약 요청을 호출하는 직렬 파이프라인 유지.
- **소형 로컬 모델 대응**: 4B~8B 로컬 모델은 현재의 엄격한 `summarySchema`/`validateSummary()`(모든 항목에 segment ID 근거 + 상대 날짜 + 용어 후보 + 인물별 요약)에서 실패율이 높으므로, ① 섹션 분할 호출 또는 ② JSON 복구 재시도 + 검증 실패 항목만 격리하는 완화 경로를 프로바이더 정책으로 설계.
- **DoD**: 외부 네트워크 완전 차단 상태에서 Ollama 또는 MLX-LM으로 회의 정리 노트 생성 및 근거 시간 구간 클릭 재생 동작 확인.

#### [P2-2] 사양별 후처리 스케줄러 및 파생 파일 정리 (`v0.18.x`)
- **선점 및 Opt-in 병렬 모드 (R6)**: 후처리 실행 중 새 녹음이 시작되면 진행 중인 Community-1을 안전 중단·재큐잉(Graceful Preemption)하거나 우선순위를 낮춤(`nice`). 24GB 이상 Mac에서는 실측 검증 후 Opt-in 병렬 처리 옵션 제공.
- **파생 파일 정리 정책**: 회의가 정상 완료되고 `recording.wav` SHA-256 무결성이 검증된 세션에 한해 `queue/*.pcm`과 소스 분리 세션의 `sources/microphone.wav`·`sources/system.wav`·`sources.json` 선택적 정리 옵션을 제공합니다(원본 `recording.wav`는 항상 보존). 시스템/앱 녹음은 믹스 포함 시간당 약 345MB를 사용하며, 정리 시 소스 파일 2개(시간당 약 230MB)를 줄일 수 있습니다.
- **DoD**: 16GB/24GB 환경에서 피크 RSS·오디오 드롭 0건 실측, 정리 실행 전후 원본 WAV 및 재생 기능 무결성 유지.

#### [P2-3] EventKit 참석자 연계 화자 프로필 후보 부스팅 (`v0.19.0`)
- **기존 기반 확장**: 이미 구현된 256차원 로컬 음성 프로필(`src/voice-profiles.ts`, `worker/voice_features.py`)은 유지하고, `native/CalendarBridge.swift`가 일정의 `attendees`(이름) 목록을 함께 반환하도록 확장.
- **후보 추천 결합**: 회의 시작 시각과 겹치는 캘린더 일정의 참석자 명단을 읽어 기존 음성 프로필 매칭 후보에 가중치/표식을 제공하고, 자동 확정이 아닌 원클릭 승인 UI로 제안.
- **DoD**: 참석자가 등록된 반복 회의에서 미연결 음성 그룹 후보 상단에 실제 참석자가 표시되며, 사용자 승인 전 자동 이름 덮어쓰기 0건.

---

### Phase 4. 스키마 동결 및 정식 릴리즈 품질 게이트 (`v1.0.0` · P3-1)
- **외부 데이터 스키마 v1 동결**: 노트 마크다운 비오염 원칙을 유지하면서 `meeting.json`, `postprocess-v1.json`, `registry.json`, `local-runtime.json`의 스키마 버전을 공식화하고 구버전 세션 읽기·마이그레이션 회귀 테스트 고정.
- **품질 게이트 이원화**:
  - **PR CI (GitHub Actions)**: 모델 없이 도는 빠른 검증(`lint:community`, `tsc`, TS/Python 단위·Mock 통합 테스트, 패키징 검증).
  - **릴리즈 게이트 (로컬 Apple Silicon 실측)**: `scripts/evaluate_quality.py` 기반 한국어 정답셋 CER / 구간 DER 임계치 확인 + 30~60분 장시간 실시간 공급 시 UI 입력 지연·메모리(RSS) 리포트 기록.

---

## 3. `src/` 점진적 구조 정리 청사진 (최소 변경 원칙)

이미 순수 TS로 분리된 기존 36개 모듈(`model.ts`, `editor-changes.ts`, `live-preview.ts`, `speaker-refinement.ts`, `postprocess.ts`, `session-registry.ts`, `voice-profiles.ts` 등)은 경로 이동 없이 그대로 유지하고, **754줄 `src/main.ts`에 몰린 책임만 단계적으로 분리**합니다.

```text
src/
├── main.ts                      # 얇은 Plugin 진입점 (명령·이벤트 등록, 서비스 조립만 담당)
├── orchestrator/                # [P0-1 / R1]
│   ├── capture-controller.ts    # 전면 녹음 수명주기 (종료 즉시 Idle 복귀)
│   └── postprocess-queue.ts     # 백그라운드 Community-1·정렬·요약 FIFO/선점 큐
├── ipc/                         # [P0-2 / R2]
│   └── process-supervisor.ts    # spawn/execFile 통합, 타임아웃, SIGTERM→SIGKILL 정리
├── providers/                   # [P2-1 / R5]
│   └── summary-provider.ts      # OpenAI / Ollama / MLX-LM 요약 프로바이더 추상화
├── views/                       # [P0-1 / R1] main.ts에서 추출
│   ├── meeting-view.ts          # MeetingView (ItemView)
│   ├── meeting-settings.ts      # MeetingSettings (PluginSettingTab)
│   └── participant-modals.ts    # 참여자 추가·삭제 모달
└── (기존 36개 순수 도메인/어댑터 모듈 유지)
```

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
