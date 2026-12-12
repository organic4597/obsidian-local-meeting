# Local Meeting 설치 안내

[처음으로](../README.md) · [최신 릴리스](https://github.com/organic4597/obsidian-local-meeting/releases/latest) · [개인정보와 권한](PRIVACY.ko.md)

**플러그인을 이미 설치했다면 2단계부터 시작하세요.** 음성 엔진은 플러그인과 별도로 설치합니다. 설치 프로그램이 Python과 모델을 준비하므로 개발 도구를 따로 설치할 필요가 없습니다.

- Apple Silicon Mac, macOS 15 이상, Obsidian 데스크톱 1.13.0 이상이 필요합니다.
- 메모리는 최소 16GB, 여유 공간은 기본 설치 약 4.5GB 또는 전사 전용 약 3GB가 필요합니다.
- Intel Mac, Windows, Linux, 모바일은 지원하지 않습니다.

## 1단계. 플러그인 설치

아래 방법 중 하나를 선택하세요. 설치 후 **설정 → 커뮤니티 플러그인**에서 Local Meeting을 켭니다.

### 커뮤니티 목록에 표시되는 경우

**설정 → 커뮤니티 플러그인 → 탐색**에서 Local Meeting을 검색해 설치합니다.

### BRAT으로 설치

1. **설정 → 커뮤니티 플러그인 → 탐색**에서 BRAT을 설치하고 켭니다.
2. BRAT 설정에서 **Add Beta plugin**을 선택합니다.
3. 아래 저장소 주소를 복사해 붙여넣고 **Add Plugin**을 누릅니다.

```text
organic4597/obsidian-local-meeting
```

### 파일로 직접 설치

1. [최신 릴리스](https://github.com/organic4597/obsidian-local-meeting/releases/latest)에서 `main.js`, `manifest.json`, `styles.css`를 받습니다.
2. 사용 중인 보관함에 `.obsidian/plugins/local-meeting/` 폴더를 만들고 세 파일을 넣습니다. 숨김 폴더가 보이지 않으면 Finder에서 **⌘ ⇧ .** 을 누릅니다.
3. Obsidian을 재시작합니다.

## 2단계. 음성 엔진 설치

[최신 릴리스의 첨부 파일](https://github.com/organic4597/obsidian-local-meeting/releases/latest)에서 **이름이 `local-meeting-support-`로 시작하고 `-macos-arm64.zip`으로 끝나는 파일**을 받아 압축을 풉니다. 목록 아래쪽의 소스 코드 압축 파일은 설치에 사용하지 않습니다.

### 화자별로 발언을 나누려면

1. Hugging Face에 로그인하고 [Community-1 모델 페이지](https://huggingface.co/pyannote/speaker-diarization-community-1)에서 이용 조건을 확인한 뒤 **Agree and access repository**를 선택합니다.
2. [토큰 관리](https://huggingface.co/settings/tokens)에서 **Create new token → Read**를 선택해 읽기 토큰을 발급합니다.
3. 압축을 푼 폴더에서 `Install Local Meeting Support.command`를 우클릭하고 **열기**를 선택합니다.
4. 설치 프로그램이 토큰을 요청하면 터미널에 붙여넣고 Enter를 누릅니다. 입력한 문자는 화면에 나타나지 않습니다. 토큰을 회의록이나 문제 신고에 넣지 마세요.

### 화자 구분 없이 전사만 하려면

Hugging Face 토큰을 준비하지 않아도 됩니다. 압축을 푼 폴더에서 터미널을 열고 아래 명령을 실행하세요.

```sh
bash "Install Local Meeting Support.command" --asr-only
```

연결하기 전에 Local Meeting 설정에서 **화자 구분 사용 (기본값)**을 끕니다. 나중에 화자 구분이 필요하면 위의 기본 설치 절차를 진행하세요.

### 설치 완료 확인

터미널에 **[4/4]** 단계의 완료 메시지가 나올 때까지 기다리세요. 설치 프로그램은 전용 Python 3.11 환경을 만들고 음성 인식 모델인 Cohere Transcribe 2를 받습니다. 기본 설치에는 화자 구분 모델인 Community-1도 포함됩니다.

설치 위치는 `~/Library/Application Support/obsidian-local-meeting/runtime`입니다. 시스템 Python이나 실행 경로 설정은 변경하지 않습니다.

## 3단계. 연결과 첫 녹음

1. **Obsidian 설정 → Local Meeting → 자동으로 다시 연결**을 누릅니다.
2. 회의록을 저장할 폴더를 선택하고 새 회의를 엽니다.
3. 참석자의 동의를 받은 뒤 녹음을 시작합니다. 마이크를 사용하면 마이크 권한을, 상대방의 앱 소리도 녹음하면 시스템 오디오 녹음 권한을 허용합니다.
4. 짧게 말하고 하단에 전사가 나타나는지 확인합니다. 녹음을 종료한 뒤 회의록의 시간 구간을 눌러 녹음을 확인하세요.

캘린더 권한은 일정을 조회하거나 저장할 때만 필요합니다.

## 자주 사용하는 설정

- **화자 구분 실행** — 새 회의에서 끄면 종료 후 화자 분석을 건너뜁니다. 원본 녹음과 모델이 있으면 나중에 다시 분석할 수 있습니다.
- **전사 스타일** — 추임새를 줄이려면 **깔끔하게**, 말한 표현을 살리려면 **원문 그대로**를 선택합니다.
- **단축키** — Obsidian의 **설정 → 단축키**에서 Local Meeting을 검색해 원하는 키를 등록합니다.

## 문제 해결

### Gatekeeper 경고가 뜰 때

실행을 취소하고 파일이 이 저장소의 공식 릴리스에서 받은 것인지 확인하세요. 출처가 불분명하거나 파일이 손상됐다는 경고가 나오면 실행하지 마세요. 문제를 신고할 때는 토큰이나 개인 경로를 가리고 경고 문구를 알려 주세요.

### 음성 엔진이 연결되지 않을 때

설치가 마지막 단계까지 끝났는지 확인하세요. 전사 전용 설치에서는 화자 구분을 끈 뒤 다시 연결하세요. 계속 실패하면 [로컬 엔진 연결 안내](LOCAL-RUNTIME.ko.md)를 확인하세요.

### 모델 다운로드에서 401 또는 403 오류가 날 때

모델 약관에 동의한 계정과 읽기 토큰을 발급한 계정이 같은지 확인하세요. 설치 중 연결이 끊겼다면 같은 설치 프로그램을 다시 실행하세요. 이미 내려받은 파일과 캐시를 재사용합니다.

### 온라인 회의에서 상대방의 목소리가 녹음되지 않을 때

녹음 대상에 통화 앱이 포함됐는지 확인하세요. Mac의 **시스템 설정 → 개인정보 보호 및 보안 → 화면 및 시스템 오디오 녹음**에서 녹음 권한을 확인하고 Obsidian을 완전히 종료한 뒤 다시 여세요.

## 업데이트와 설치 점검

플러그인은 처음 설치한 방식으로 업데이트합니다. 음성 엔진은 새 릴리스의 지원 파일을 받아 설치 프로그램을 다시 실행하세요. 기존 설정과 회의록, 모델 캐시는 유지됩니다.

설치 상태만 점검하려면 압축을 푼 폴더에서 다음 명령을 실행하세요.

```sh
bash "Install Local Meeting Support.command" --dry-run
```
