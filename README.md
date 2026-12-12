# Obsidian Local Meeting

**Local Korean meeting recording, transcription, and speaker diarization for Obsidian on Apple Silicon Mac.**  
**Apple Silicon Mac에서 100% 로컬로 한국어 회의를 녹음·전사·화자 구분하는 Obsidian 플러그인**

[![CI](https://github.com/organic4597/obsidian-local-meeting/actions/workflows/ci.yml/badge.svg)](https://github.com/organic4597/obsidian-local-meeting/actions/workflows/ci.yml)
[![Latest Release](https://img.shields.io/github/v/release/organic4597/obsidian-local-meeting)](https://github.com/organic4597/obsidian-local-meeting/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Platform: macOS 15+ Apple Silicon](https://img.shields.io/badge/macOS-15%2B%20Apple%20Silicon-black)](docs/INSTALL.ko.md)

[![Local Meeting — 실시간 전사와 화자 구분, AI 정리 시연 보기](site/preview.png)](https://organic4597.github.io/obsidian-local-meeting/#demo)

**[10초 시연 보기](https://organic4597.github.io/obsidian-local-meeting/#demo) · [설정 화면 둘러보기](https://organic4597.github.io/obsidian-local-meeting/#tour) · [설치 시작](https://organic4597.github.io/obsidian-local-meeting/#install) · [최신 릴리스](https://github.com/organic4597/obsidian-local-meeting/releases/latest)**

녹음·전사·화자 구분은 Mac에서 처리합니다. 외부 AI로 회의를 정리하면 해당 서비스에 텍스트가 전송됩니다.

[English Overview](#english-overview) · [Full English Guide](README.en.md) · [한국어 안내](#왜-local-meeting인가요) · [설치 가이드](docs/INSTALL.ko.md) · [개인정보·권한 안내](docs/PRIVACY.ko.md) · [개발자 문서](docs/DEVELOPMENT.md)

---

## English Overview

**Local Meeting** captures microphone and macOS system/app audio locally, streams Korean/multilingual speech-to-text on-device using **Cohere Transcribe 2 (2B 8-bit MLX)** (with built-in word timestamps and legacy Qwen3-ASR compatibility), and optionally refines speaker labels after the meeting with `pyannote/speaker-diarization-community-1` on Apple MPS—without ever sending your audio to external servers.

- **Platform & Requirements**: Desktop only · Apple Silicon Mac (M1–M4) · macOS 15+ · Obsidian 1.13.0+ · 16 GB RAM minimum (24 GB+ recommended for concurrent post-processing) · ~4.5 GB free disk space (~3 GB with `--asr-only`).
- **Key Features**: Continuous `recording.wav` capture with crash recovery and microphone hot-swap reconnection, **Diarization On/Off toggle** (skip Community-1 for instant transcript & summary, or re-run diarization later), Clean/Verbatim transcript style, note-safe live ghost transcription (preserves cursor, Korean IME, and manual edits), click-to-play audio timestamp ranges, optional ChatGPT/OpenAI text-only summaries (credentials stored in Obsidian `SecretStorage`), and optional macOS Calendar integration via local EventKit.
- **Quick Start (3 steps)**:
  1. Install **Local Meeting** from Obsidian Community Plugins (or via **BRAT** with `organic4597/obsidian-local-meeting`).
  2. Download `local-meeting-support-*-macos-arm64.zip` from [GitHub Releases](https://github.com/organic4597/obsidian-local-meeting/releases/latest), unzip it, and **Right-click → Open** `Install Local Meeting Support.command` once to install the isolated local Python runtime and models (the plugin itself never downloads dependencies or runs the installer).
  3. Open **Obsidian → Settings → Local Meeting**, click **자동으로 다시 연결** (Auto-reconnect), and grant macOS Microphone and System Audio permissions.
- **Privacy & Disclosures**: Zero telemetry. Recordings, queues, opt-in local voice profiles, and model weights live outside the Vault. Optional OpenAI summarization sends meeting text/notes only (never audio) to `api.openai.com` after user sign-in via `auth.openai.com`. See [README.en.md](README.en.md) for the complete English guide.

---

## 왜 Local Meeting인가요?

- **녹음·음성인식·화자 구분 100% 로컬 처리**: 마이크와 시스템(Zoom·Meet·Teams 등) 오디오를 내 Mac 안에서만 녹음하고, **Cohere Transcribe 2 (2B 8-bit MLX)**(내장 단어 타임스탬프 · 기존 Qwen3-ASR 호환)와 선택적 Community-1(MPS)로 전사·화자 구분을 수행합니다. 오디오 파일은 외부로 전송되지 않습니다.
- **화자 구분 On/Off 고속 모드**: 강의·1인 메모·단순 요약처럼 화자 분리가 불필요할 때는 화자 구분을 끄고 녹음 종료 즉시 본문 확정·AI 요약으로 넘어갈 수 있습니다. 원본 `recording.wav`가 보존되므로 나중에 필요하면 언제든 화자 재분석이 가능합니다.
- **끊김 없는 연속 녹음 & 자동 복구**: 회의 중에는 실시간 고스트 전사로 즉시 확인하고, 종료 후 백그라운드에서 화자 구분·단어 정렬을 마무리합니다. 이어폰/마이크를 바꿔 끼워도 자동 재연결하며, 비정상 종료 시에도 원본 `recording.wav`를 보존해 복구할 수 있습니다.
- **내 필기를 지키는 회의록 & 클릭 구간 재생**: 전사가 진행되는 노트에 바로 메모를 적어도 커서·한글 조합·직접 수정한 문장을 보호합니다. 요약이나 전사 문장의 시간 구간을 클릭하면 해당 녹음 위치부터 바로 재생됩니다.
- **선택적 AI 요약 & Mac 캘린더 연동**: 원할 때만 ChatGPT 계정을 연결해 결정 사항·할 일·일정·용어 후보를 정리하고, macOS 기본 캘린더(iCloud)에 일정을 바로 등록할 수 있습니다.

```mermaid
flowchart LR
  A["마이크 + 시스템 오디오"] --> B["로컬 연속 녹음<br/>(recording.wav)"]
  B --> C["실시간 한국어·다국어 STT<br/>(Cohere Transcribe 2 · MLX<br/>내장 단어 타임스탬프)"]
  C --> D["Obsidian 노트<br/>필기 보호 · 고스트 전사"]
  B -. "화자 구분 On 시" .-> E["종료 후 화자 구분<br/>(Community-1 · MPS)"]
  E -.-> D
  D -. "선택 (텍스트만 전송)" .-> F["OpenAI 요약 · 할 일 · 일정"]
  F -. "사용자 확인 후 저장" .-> G["Mac 캘린더 (EventKit)"]
```

---

## 3단계 빠른 시작 (비개발자용)

터미널 개발 도구(Node.js, Xcode, Python 직접 설치 등)가 필요 없습니다. 처음 한 번만 아래 3단계를 진행하면 됩니다.

### 1단계. Obsidian 플러그인 설치
- **Obsidian 커뮤니티 스토어**(등록 완료 시): **설정 → 커뮤니티 플러그인 → 탐색**에서 `Local Meeting` 검색 후 설치·활성화
- **스토어 등록 전 간편 설치 (BRAT 권장)**:
  1. Obsidian 커뮤니티 플러그인에서 **BRAT**을 설치·활성화합니다.
  2. **BRAT 설정 → Add Beta plugin**에 `organic4597/obsidian-local-meeting`을 입력하고 추가합니다.
  3. 커뮤니티 플러그인 목록에서 **Local Meeting**을 켭니다.

> 수동 설치가 필요하면 [설치 가이드](docs/INSTALL.ko.md)를 참고하세요.

### 2단계. 로컬 음성 엔진 설치 (최초 1회)
Obsidian 플러그인 정책에 따라 음성 엔진과 AI 모델은 별도 동반 설치기로 설치합니다.

1. [최신 릴리즈(GitHub Releases)](https://github.com/organic4597/obsidian-local-meeting/releases/latest)에서 `local-meeting-support-*-macos-arm64.zip`을 내려받아 압축을 풉니다.
2. 압축을 푼 폴더 안의 **`Install Local Meeting Support.command`**를 **우클릭(Control+클릭) → 열기**로 실행합니다.
   - macOS 경고가 뜨면 **열기**를 누르세요 (최초 1회 — [자세한 Gatekeeper 안내](docs/INSTALL.ko.md#gatekeeper-경고가-뜰-때)).
3. 설치기가 안내하는 4단계를 따라 진행합니다.
   - 3단계에서 `Cohere Transcribe 2 (2B 8-bit MLX)`와 화자 구분 모델(`Community-1`)을 내려받습니다. 화자 구분 모델은 최초 1회 [Community-1 약관 동의](https://huggingface.co/pyannote/speaker-diarization-community-1)와 [Hugging Face 읽기 토큰](https://huggingface.co/settings/tokens) 입력이 필요하며, 설치기가 브라우저 열기와 입력 방법을 화면에서 안내합니다.
   - 화자 구분 없이 전사·요약만 쓰고 싶다면 터미널에서 `--asr-only` 옵션으로 실행해 Hugging Face 토큰 없이 초경량 설치할 수도 있습니다.
   - 중단되더라도 같은 파일을 다시 실행하면 이어서 설치합니다. 시스템 Python·PATH·기존 회의록은 건드리지 않습니다.

### 3단계. Obsidian에서 자동 연결
1. Obsidian을 열고 **설정(`⌘,`) → 커뮤니티 플러그인 → Local Meeting**으로 이동합니다.
2. **자동으로 다시 연결** 버튼을 클릭하면 설치된 로컬 엔진과 모델이 자동 연결됩니다.
3. 첫 녹음 시 macOS가 요청하는 **마이크** 및 **시스템 오디오 녹음** 권한을 허용하면 바로 회의를 시작할 수 있습니다.

---

## 요구 사양

| 항목 | 최소 / 권장 사양 | 비고 |
| --- | --- | --- |
| **Mac** | Apple Silicon (M1 / M2 / M3 / M4) | Intel Mac·Windows·Linux·모바일 미지원 |
| **운영체제** | macOS 15 (Sequoia) 이상 | 시스템 오디오 캡처 및 EventKit API 사용 |
| **Obsidian** | 1.13.0 이상 (데스크톱) | 커뮤니티 플러그인 활성화 필요 |
| **메모리 (RAM)** | **16GB** 최소 / **24GB+** 권장 | 24GB+에서는 이전 회의 화자 구분 중에도 다음 회의를 병렬 녹음·전사합니다. 16GB에서는 새 회의를 우선 시작하고 백그라운드 후처리를 잠시 양보합니다. |
| **디스크 공간** | 약 4.5GB 여유 공간 | 전용 Python, `Cohere Transcribe 2 (8-bit MLX, 2.57GB)` + 화자 모델 포함 (`--asr-only` 시 약 3GB) |

---

## 주요 기능 한눈에 보기

- **마이크 + 시스템 오디오 동시 녹음**: 전체 시스템 오디오 또는 현재 소리를 내는 특정 앱(Zoom, Chrome, Slack 등)만 골라 마이크와 함께 녹음합니다. 회의 중 오디오 장치를 바꿔도 자동 재연결합니다.
- **회의 전체 원본 보존 (`recording.wav`)**: 시작부터 끝까지 16kHz 모노 PCM WAV 한 파일에 연속 기록합니다. 녹음 파일은 Vault 외부 폴더에 저장되어 동기화 용량을 차지하지 않습니다.
- **실시간 필기 보호**: STT가 실행 중인 노트에 동시에 필기할 수 있습니다. 커서·선택 영역·스크롤·한글 조합을 방해하지 않으며, 사용자가 직접 고친 문장은 이후 자동 후처리에서도 덮어쓰지 않습니다.
- **화자 이름 편집 & 음성 프로필**: 회의 종료 후 Community-1이 화자를 나누면 상세 보기에서 실제 이름으로 바꿀 수 있습니다. 동의받은 참여자의 음성 프로필을 로컬에 등록해 다음 회의에서 참고할 수도 있습니다.
- **시간 구간 클릭 재생**: 회의 요약이나 전사 문장의 시간 범위를 클릭하면 해당 회의의 로컬 녹음 파일에서 그 시점부터 바로 재생합니다.
- **선택적 AI 정리 & 용어 사전**: ChatGPT 계정을 연결하면 결정 사항·할 일·일정·질문·전문 용어 후보를 정리합니다. 용어는 사용자가 승인한 항목만 사전에 반영합니다.
- **Mac 캘린더 & 할 일**: macOS EventKit으로 iCloud 캘린더의 월간 보기·일정 확인·새 일정 등록을 지원합니다.

---

## 권한과 개인정보

Local Meeting은 자체 텔레메트리나 사용자 추적을 수행하지 않습니다. 상세 내용은 [개인정보·외부 파일 접근 안내](docs/PRIVACY.ko.md)에서 확인할 수 있습니다.

| 항목 | 처리 위치 | 설명 |
| --- | --- | --- |
| 녹음·음성인식·화자 구분 | **내 Mac (100% 로컬)** | 오디오와 음성 특징은 외부 서버로 전송하지 않습니다. |
| 원본 WAV·로컬 모델 | **Vault 외부 로컬 폴더** | Vault 동기화 부하 방지 및 비정상 종료 복구용입니다. |
| AI 요약 (선택 기능) | **OpenAI API** | ChatGPT 계정을 직접 연결하고 실행할 때만 **회의 텍스트와 필기**를 전송합니다(오디오 미전송). 자격정보는 Obsidian SecretStorage에 보관합니다. |
| Mac 캘린더 (선택 기능) | **macOS EventKit** | Mac에 이미 로그인된 캘린더만 읽고 씁니다. Apple ID 비밀번호를 저장하지 않습니다. |

---

## 자주 묻는 질문 (FAQ)

<details>
<summary><strong>Q. <code>Install Local Meeting Support.command</code>를 열 때 "확인되지 않은 개발자" 경고가 뜹니다.</strong></summary>

현재 동반 설치기는 유료 Apple Developer 공증 대신 무료 배포용 서명으로 제공됩니다. 파일을 **더블클릭하지 말고 우클릭(Control+클릭) → 열기**로 실행하면 최초 1회만 확인 후 정상 실행됩니다. 자세한 화면 순서는 [설치 가이드](docs/INSTALL.ko.md#gatekeeper-경고가-뜰-때)를 참고하세요.
</details>

<details>
<summary><strong>Q. Hugging Face 토큰을 붙여넣는데 화면에 아무 글자도 안 보입니다.</strong></summary>

정상 동작입니다. 비밀번호 입력과 동일하게 보안상 화면에 표시되지 않을 뿐 입력은 정상적으로 들어갑니다. 토큰(`hf_...`)을 붙여넣고 바로 **Enter**를 누르세요.
</details>

<details>
<summary><strong>Q. 단축키는 어떻게 설정하나요?</strong></summary>

Obsidian 커뮤니티 플러그인 정책에 따라 기본 단축키를 강제로 점유하지 않습니다. **Obsidian 설정 → 단축키**에서 `Local Meeting`을 검색해 녹음 시작/중지, 상세 보기, 시간 표시, 캘린더 열기 등에 원하는 키를 자유롭게 지정하세요.
</details>

<details>
<summary><strong>Q. AI 요약(ChatGPT 계정) 없이도 사용할 수 있나요?</strong></summary>

네. 녹음, 실시간 한국어 전사, 종료 후 화자 구분, 문장 클릭 재생, Mac 캘린더 기능은 OpenAI 계정 없이 100% 로컬로 동작합니다.
</details>

<details>
<summary><strong>Q. 문제가 생기거나 제보하고 싶을 때는 어디로 가나요?</strong></summary>

[GitHub Issues](https://github.com/organic4597/obsidian-local-meeting/issues)에 버그 제보 또는 기능 제안을 남겨 주세요. 개인 회의 내용·녹음 파일·토큰은 절대 첨부하지 마세요.
</details>

---

## 문서 및 참고 링크

- **사용자 문서**: [설치 및 문제 해결 가이드](docs/INSTALL.ko.md) · [개인정보·권한 안내](docs/PRIVACY.ko.md) · [로컬 엔진 연결 안내](docs/LOCAL-RUNTIME.ko.md) · [음성 프로필 안내](docs/VOICE-PROFILES.ko.md) · [AI 정리 스킬 안내](docs/AI-SKILLS.ko.md)
- **릴리즈 이력**: [GitHub Releases](https://github.com/organic4597/obsidian-local-meeting/releases) · [릴리즈 노트 모음](docs/releases/)
- **개발 및 기여**: [개발자 빌드·테스트 가이드](docs/DEVELOPMENT.md) · [기여 가이드](CONTRIBUTING.md) · [보안 정책](SECURITY.md) · [브랜치 운영](docs/BRANCHING.ko.md)

## 라이선스

프로젝트 코드는 [MIT 라이선스](LICENSE)로 배포합니다. 포함된 AI 지침과 서드파티 고지는 [skills/README.ko.md](skills/README.ko.md) 및 [third-party/README.md](third-party/README.md)를 따릅니다. 각 AI 모델 가중치(`CohereLabs/cohere-transcribe-2.0` Apache 2.0, `pyannote/speaker-diarization-community-1`, 선택적 구형 Qwen3-ASR)와 추론 패키지(`mlx-audio` MIT)의 라이선스 및 이용 조건은 본 저장소 라이선스와 별개입니다.
