# Local Meeting

Apple Silicon Mac에서 한국어 회의를 녹음하고 Obsidian에 실시간으로 받아쓰는 플러그인입니다.

**[공식 홈페이지](https://organic4597.github.io/obsidian-local-meeting/?lang=ko) · [10초 시연](https://organic4597.github.io/obsidian-local-meeting/?lang=ko#demo) · [다운로드](https://github.com/organic4597/obsidian-local-meeting/releases/latest) · [설치 안내](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/INSTALL.ko.md) · [English](https://github.com/organic4597/obsidian-local-meeting/blob/main/README.en.md)**

[![Local Meeting 공식 홈페이지 열기](https://raw.githubusercontent.com/organic4597/obsidian-local-meeting/main/docs/images/home-ko.png)](https://organic4597.github.io/obsidian-local-meeting/?lang=ko)

**녹음과 전사, 화자 구분은 Mac에서 처리합니다.** 외부 AI를 연결하면 자동 정리 설정에 따라 회의 내용이 전송될 수 있습니다. 첫 회의 전에 설정을 확인하세요.

## 설치 전 확인

- **기기** — Apple Silicon Mac, macOS 15 이상, Obsidian 데스크톱 1.13.0 이상
- **메모리** — 최소 16GB. 다음 회의와 이전 회의 분석을 동시에 진행하려면 24GB 이상을 권장합니다.
- **여유 공간** — 기본 설치 약 4.5GB, 화자 구분을 제외하면 약 3GB. 녹음 파일을 저장할 공간도 필요합니다.

## 처음 설치하기

**0.24.3** · [화면으로 보는 설치 방법](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/INSTALL.ko.md)

### 1. 플러그인 켜기

Obsidian **설정 → 커뮤니티 플러그인 → 탐색**에서 `pyochang`을 검색하고 **Local Meeting → 설치 → 활성화**를 누르세요.

### 2. 음성 엔진 설치하기

Obsidian의 **설정 → Local Meeting → 음성 엔진 설치하기**에서 안내를 엽니다. 처음 안내를 닫았다면 회의 오버레이나 명령 팔레트에서도 다시 열 수 있습니다.

1. 안내에 따라 [설치 파일](https://github.com/organic4597/obsidian-local-meeting/releases/latest)을 받으세요. DMG를 열거나 ZIP을 풉니다.
2. **Local Meeting Installer**를 한 번 실행해 로컬 엔진을 준비합니다. 전사 전용은 토큰이 필요 없습니다. 화자 구분은 [모델 이용 조건](https://huggingface.co/pyannote/speaker-diarization-community-1)에 동의하고 Hugging Face 읽기 토큰을 준비하세요.
3. 설치가 끝나면 **Obsidian으로 돌아가기 → 회의록 패널 열기**를 누르세요. DMG는 꺼내도 됩니다. 녹음·전사·필기·검토는 모두 플러그인 안에서 사용합니다.

기존 사용자는 마법사가 추천하는 경량 업데이트를 사용하세요. 호환되지 않으면 전체 설치를 선택합니다.

### 3. 연결 확인하기

자동 연결이 되지 않으면 **설정 → Local Meeting → 자동으로 다시 연결**을 누르세요.

[수동 설치와 화자 구분 없이 시작하는 방법](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/INSTALL.ko.md) · [연결 문제 해결](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/LOCAL-RUNTIME.ko.md)

## 첫 회의 기록하기

![회의 중에는 실시간 전사를 보며 필기합니다. 종료 후에는 화자를 확인하고, 필요한 경우 AI로 요약한 뒤 일정을 저장합니다.](https://raw.githubusercontent.com/organic4597/obsidian-local-meeting/main/docs/images/workflow-ko.png)

[설정 화면 둘러보기 ↗](https://organic4597.github.io/obsidian-local-meeting/?lang=ko#tour)

**녹음 시작**

참석자의 동의를 받은 뒤 새 회의를 엽니다. 대면 회의에서는 마이크를, 온라인 회의에서는 **마이크 + 앱 선택…**에서 상대방의 목소리가 나오는 앱을 고르세요. 앱 선택 화면은 프로세스 번호 대신 앱 아이콘·이름·창 정보를 보여 주며, 창 썸네일을 표시할 수 없으면 앱 아이콘과 이름으로 대체됩니다. 창을 선택해도 해당 앱 전체의 소리가 녹음되고, 브라우저 탭 하나만 녹음하거나 확장 프로그램을 사용하지는 않습니다. 강의처럼 한 사람만 말한다면 **화자 구분 실행**을 꺼도 됩니다.

시스템/앱 오디오나 마이크 권한이 부족하면 회의 시작 창과 앱 선택 화면에 경고가 표시되며, **시스템 설정 바로가기** 버튼으로 해당 개인정보 보호 및 보안 화면을 바로 열 수 있습니다. 시스템 오디오는 macOS의 **시스템 오디오 녹음만** 또는 **화면 및 시스템 오디오 녹음** 권한 중 하나로 허용할 수 있고, 마이크는 **마이크** 권한에서 허용합니다.

**실시간 전사와 필기**

화면 아래에 전사가 표시됩니다. **마이크 + 전체 시스템 오디오** 또는 **마이크 + 앱 선택…** 녹음에서는 마이크 소리와 상대방(시스템/앱) 소리를 **각각 별도 트랙으로 실시간 전사**합니다. 조용한 마이크 발화도 적응형 음성 감지와 soft gain으로 인식하며, 전사되지 않은 빈 마이크 구간은 문장으로 남기지 않습니다. 녹음 중에는 전사 텍스트를 먼저 보여 주고, 녹음 종료 후 소스별 화자 분석으로 `로컬 N`·`온라인 N` 화자를 확정합니다. 본문에는 질문이나 결정 사항을 직접 적으세요. 전사가 끝나도 필기와 직접 수정한 내용은 유지됩니다.

**녹음 확인과 수정**

전사나 요약의 시간 구간을 누르면 해당 지점부터 재생됩니다. 상세 보기에서 화자 이름을 바꿀 수 있습니다. 원본 녹음과 화자 모델이 있으면 나중에 화자를 다시 분석할 수도 있습니다.

**회의 정리와 일정 등록**

AI 정리를 켜면 결정 사항, 할 일, 일정과 용어 후보를 검토할 수 있습니다. ChatGPT 계정 또는 내 Mac의 로컬 LLM(Ollama / MLX-LM)을 사용할 수 있습니다. 필요한 용어만 사전에 추가하고, 날짜와 시간을 확인한 뒤 Mac 캘린더에 저장하세요.

## 저장 위치와 개인정보

- **보관함 안** — 지정한 폴더에 회의록과 AI 정리 노트를 저장합니다.
- **보관함 밖** — 회의마다 녹음 전체를 `recording.wav` 하나에 저장합니다. 시스템/앱 오디오를 함께 녹음하면 `sources/microphone.wav`, `sources/system.wav`, `sources.json`도 함께 저장하며, 저장 공간은 시간당 약 345MB입니다. 세션 폴더와 파일은 소유자 전용 권한으로 보호합니다. 노트를 지워도 녹음과 선택적으로 등록한 음성 프로필은 남습니다. 설정에서 보관 기간 또는 처리 완료 후 녹음 삭제를 선택할 수 있으며, 자동 삭제는 확인 후 macOS 휴지통으로 이동합니다. **현재 회의록과 녹음 함께 삭제** 명령으로 한 번에 정리할 수도 있습니다.
- **외부 AI** — OpenAI 정리를 사용하면 필기, 화자 이름, 발언과 시각을 포함한 텍스트가 전송됩니다. 녹음과 음성 특징은 보내지 않습니다. 외부 전송을 원하지 않으면 계정을 연결하지 않고 녹음과 전사를 이용할 수 있습니다.
- **로컬 LLM** — Ollama/MLX-LM을 선택하면 정리용 텍스트를 내 Mac의 `localhost` 서버로만 보냅니다. 원격 주소와 OpenAI 자격증명은 전달하지 않습니다.

[개인정보와 권한](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/PRIVACY.ko.md) · [음성 프로필](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/VOICE-PROFILES.ko.md) · [AI 정리 설정](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/AI-SKILLS.ko.md)

## 도움말과 기여

단축키는 **설정 → 단축키**에서 Local Meeting을 검색해 지정하세요. [문제 신고](https://github.com/organic4597/obsidian-local-meeting/issues) 시 회의 내용, 녹음 파일, 인증 토큰은 제외해 주세요.

[버전별 변경 사항](https://github.com/organic4597/obsidian-local-meeting/releases) · [아키텍처](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/ARCHITECTURE.ko.md) · [개발 안내](https://github.com/organic4597/obsidian-local-meeting/blob/main/docs/DEVELOPMENT.md) · [기여 방법](https://github.com/organic4597/obsidian-local-meeting/blob/main/CONTRIBUTING.md) · [보안 제보](https://github.com/organic4597/obsidian-local-meeting/blob/main/SECURITY.md)

플러그인 코드는 [MIT 라이선스](https://github.com/organic4597/obsidian-local-meeting/blob/main/LICENSE)로 배포합니다. [AI 지침](https://github.com/organic4597/obsidian-local-meeting/blob/main/skills/README.ko.md), [외부 구성 요소](https://github.com/organic4597/obsidian-local-meeting/blob/main/third-party/README.md), 음성 모델에는 각 제공자의 이용 조건이 적용됩니다.
