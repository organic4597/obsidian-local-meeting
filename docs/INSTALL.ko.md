# 설치 및 문제 해결 가이드

> 지원 환경: **Apple Silicon Mac (M1~M4)** · **macOS 15 (Sequoia) 이상** · **Obsidian 1.13.0 이상(데스크톱)**  
> 여유 공간: 약 **4.5GB** (전용 Python · `Cohere Transcribe 2 (8-bit MLX)` · `Community-1` 화자 모델 포함 / 화자 구분 미설치 `--asr-only` 시 약 3GB)  
> Windows·Linux·Intel Mac·모바일은 지원하지 않습니다.

Local Meeting은 **① Obsidian 플러그인**과 **② 로컬 음성 엔진(동반 설치기)** 두 부분으로 나뉩니다. Obsidian 커뮤니티 플러그인 정책에 따라 플러그인 본체는 Python이나 AI 모델을 몰래 내려받지 않으며, 사용자가 동반 설치기를 한 번 직접 실행해 안전하게 준비합니다.

---

## 1단계. Obsidian 플러그인 설치

### 방법 A. 커뮤니티 스토어 (등록 후)
1. Obsidian **설정(`⌘,`) → 커뮤니티 플러그인 → 탐색**으로 이동합니다.
2. `Local Meeting`을 검색해 **설치 → 활성화**합니다.

### 방법 B. BRAT으로 1클릭 설치 (스토어 등록 전 권장)
숨김 폴더(`.obsidian`)를 직접 열지 않고 자동 업데이트까지 받을 수 있습니다.
1. Obsidian **설정 → 커뮤니티 플러그인 → 탐색**에서 **BRAT**을 설치하고 활성화합니다.
2. **BRAT 설정 → Add Beta plugin**을 클릭합니다.
3. 저장소 주소에 `organic4597/obsidian-local-meeting`을 입력하고 **Add Plugin**을 누릅니다.
4. 커뮤니티 플러그인 목록에서 **Local Meeting** 스위치를 켭니다.

### 방법 C. 수동 설치 (BRAT을 쓰지 않는 경우)
1. [최신 릴리즈(GitHub Releases)](https://github.com/organic4597/obsidian-local-meeting/releases/latest)에서 `main.js`, `manifest.json`, `styles.css` 세 파일을 받습니다.
   - GitHub의 `Source code (zip)`은 설치 파일이 아닙니다.
2. `<내 Vault>/.obsidian/plugins/local-meeting/` 폴더를 만들고 세 파일을 넣습니다.
   - Finder에서 `.obsidian` 숨김 폴더를 보려면 `⌘⇧.`(Command + Shift + 마침표)를 누르세요.
3. Obsidian을 재시작한 뒤 **설정 → 커뮤니티 플러그인**에서 **Local Meeting**을 켭니다.

---

## 2단계. 로컬 음성 엔진 설치 (최초 1회)

Node.js, Homebrew, Python, Xcode 등을 미리 설치할 필요가 없습니다.

1. [최신 릴리즈(GitHub Releases)](https://github.com/organic4597/obsidian-local-meeting/releases/latest)에서 `local-meeting-support-<버전>-macos-arm64.zip`을 내려받아 압축을 풉니다.
2. 압축을 푼 폴더에서 **`Install Local Meeting Support.command`**를 **우클릭(Control+클릭) → 열기**로 실행합니다.
3. 터미널 창이 열리면 아래 4단계가 순서대로 자동 진행됩니다.
   - `[1/4]` 전용 Python 3.11 준비 (시스템 Python과 `PATH`는 변경하지 않음)
   - `[2/4]` 체크섬 검증 후 지원 파일 복사 및 실행 환경 구성 (`mlx-audio` + 해시 검증된 PyPI 패키지)
   - `[3/4]` AI 모델 다운로드 (`Cohere Transcribe 2 (8-bit MLX, 2.57GB)` + `Community-1` 화자 모델)
   - `[4/4]` 오프라인 자가 검증 및 연결 정보(`local-runtime.json`) 저장

> **안심 포인트**: 설치 파일은 `~/Library/Application Support/obsidian-local-meeting/runtime/` 안에만 격리 저장됩니다. 기존 회의록·녹음·시스템 Python은 건드리지 않으며, 네트워크가 끊겨도 같은 파일을 다시 실행하면 이어서 설치합니다.

> **화자 구분 없이 전사·요약만 쓰고 싶다면 (`--asr-only` 경량 설치)**:
> 터미널에서 `bash "Install Local Meeting Support.command" --asr-only`를 실행하면 Hugging Face 토큰이나 Community-1 없이 `Cohere Transcribe 2`만 설치됩니다. Obsidian 설정 → Local Meeting에서 **화자 구분 사용 (기본값)**을 끄고 바로 사용하세요. (나중에 화자 구분이 필요해지면 기본 설치기를 다시 실행하면 추가됩니다.)

### Gatekeeper 경고가 뜰 때

"확인되지 않은 개발자" 또는 "악성 소프트웨어가 있는지 확인할 수 없기 때문에 열 수 없습니다" 경고는 Apple 유료 공증 전 무료 배포 도구에서 나타나는 정상 안내입니다.

1. 경고 창에서 **완료(또는 취소)**를 누릅니다.
2. 파일을 **더블클릭하지 말고 우클릭(Control+클릭) → 열기**를 선택합니다.
3. 그래도 막히면 macOS **시스템 설정 → 개인정보 보호 및 보안** 맨 아래로 내려 **"그래도 열기"**를 클릭하고 암호(또는 Touch ID)로 확인합니다.

### 화자 구분 모델(Community-1) 동의 및 Hugging Face 토큰 입력

기본 설치의 `[3/4]` 단계에서 최초 1회만 필요합니다. 화자 구분 모델(`pyannote/speaker-diarization-community-1`)은 원저작자 약관 동의가 필요한 게이트 모델입니다. (`--asr-only` 설치 시 생략됩니다.)

1. 설치기가 브라우저로 페이지를 열지 물으면 `y`를 누르거나 아래 링크를 직접 엽니다.
   - 모델 약관 페이지: https://huggingface.co/pyannote/speaker-diarization-community-1
   - 토큰 생성 페이지: https://huggingface.co/settings/tokens
2. Hugging Face 무료 계정으로 로그인한 뒤, 모델 페이지에서 **Agree and access repository**를 클릭합니다.
3. 토큰 페이지에서 **Create new token** → Token type은 **Read** 선택 → 생성된 토큰(`hf_...`)을 복사합니다.
4. 터미널 창에 토큰을 붙여넣고 **Enter**를 누릅니다.
   - **주의**: 보안상 붙여넣을 때 화면에 글자가 보이지 않아도 정상 입력됩니다.

---

## 3단계. Obsidian 연결 및 macOS 권한 허용

1. 설치 완료 메시지가 나오면 Obsidian을 열고 **설정(`⌘,`) → 커뮤니티 플러그인 → Local Meeting**으로 이동합니다.
2. **자동으로 다시 연결** 버튼을 클릭합니다.
   - `Cohere Transcribe 2`는 단어 타임스탬프가 내장돼 있어 별도 대사 정렬 모델(`ForcedAligner`)이 필요하지 않습니다.
3. 회의 녹음을 처음 시작할 때 macOS 권한 창이 뜨면 아래 권한을 허용합니다.
   - **마이크**: 내 목소리 녹음
   - **화면 및 시스템 오디오 녹음**: Zoom·Meet·Teams 등 상대방 소리 녹음
   - **캘린더** *(선택)*: Mac 캘린더 일정을 조회·등록할 때만 요청

---

## 주요 설정 팁

- **화자 구분 On/Off**: 설정의 **화자 구분 사용 (기본값)** 또는 새 회의 시작 창의 **화자 구분 실행** 토글을 끄면 녹음 종료 즉시 전사가 확정되고 AI 요약으로 바로 넘어갑니다. 원본 녹음은 그대로 보존되므로 나중에 필요할 때 **화자 재분석**을 실행할 수 있습니다.
- **전사 스타일 (Clean / Verbatim)**: 설정의 **전사 스타일**에서 추임새·말더듬을 자동 정리하는 `깔끔하게 (기본)` 또는 원문 그대로 남기는 `원문 그대로` 중 선택할 수 있습니다.
- **AI 정리 연결**: AI 정리 창에서 **ChatGPT (OpenAI)** 또는 **로컬 LLM (Ollama · MLX-LM)**을 선택합니다. 로컬을 선택하면 Ollama(`http://127.0.0.1:11434/v1`) 또는 MLX-LM(`http://127.0.0.1:8080/v1`) 서버를 먼저 실행한 뒤 모델을 불러오거나 직접 입력합니다. 원격 주소는 허용되지 않습니다.
- **단축키 설정**: Obsidian 커뮤니티 플러그인 정책에 따라 기본 단축키는 비어 있습니다. **Obsidian 설정 → 단축키**에서 `Local Meeting`을 검색해 원하는 키를 지정하세요.

---

## 업데이트 및 재검증

- **플러그인 업데이트**: Obsidian 커뮤니티 플러그인 또는 BRAT에서 업데이트합니다.
- **동반 엔진 업데이트**: 새 릴리즈의 `local-meeting-support-*-macos-arm64.zip`을 받아 `Install Local Meeting Support.command`를 다시 실행하면 기존 설정·회의록·모델 캐시를 유지한 채 최신 지원 파일만 안전하게 연결합니다.
- **설치 상태만 점검(파일 변경 없음)**: 터미널에서 아래 명령으로 무결성만 확인할 수 있습니다.
  ```sh
  bash "Install Local Meeting Support.command" --dry-run
  ```

---

## 자주 발생하는 문제 해결

| 증상 | 해결 방법 |
| --- | --- |
| `자동으로 다시 연결` 후에도 엔진이 연결되지 않음 | 설치기가 `[4/4]` 완료 메시지까지 끝났는지 확인하세요. `--asr-only`로 설치했다면 설정에서 **화자 구분 사용 (기본값)**을 끄고 다시 연결하세요. 고급 경로 확인은 [로컬 엔진 연결 안내](LOCAL-RUNTIME.ko.md)를 참고하세요. |
| Community-1 다운로드 중 401/403 오류 | 모델 페이지에서 **Agree and access repository**를 눌렀는지, 발급한 Hugging Face 토큰 권한이 **Read**인지 확인하고 설치기를 다시 실행하세요. |
| 녹음은 되는데 상대방(시스템) 소리가 안 들림 | macOS **시스템 설정 → 개인정보 보호 및 보안 → 화면 및 시스템 오디오 녹음**에서 Obsidian이 켜져 있는지 확인한 뒤 Obsidian을 완전히 종료(`⌘Q`)했다가 다시 여세요. |
| 설치 중 인터넷이 끊김 | 같은 `Install Local Meeting Support.command`를 다시 실행하면 이미 받은 파일과 캐시를 재사용해 이어서 진행합니다. |

개인정보 처리 및 네트워크 사용 범위는 [개인정보·외부 파일 접근 안내](PRIVACY.ko.md)를 참고하세요.
