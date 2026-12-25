# Local Meeting 0.24.3 구조와 신뢰 경계

Obsidian 플러그인이 회의와 노트 편집을 관리한다. Mac의 워커가 녹음과 추론을 맡는다. 설치기는 실행 환경과 모델을 준비할 때만 사용한다.

```mermaid
flowchart TB
  subgraph app["Obsidian 보관함과 플러그인"]
    Note["Markdown 회의록 · 사용자 필기"] <--> Plugin["편집기 · 회의 세션 · 검토"]
  end
  subgraph local["Mac 로컬 프로세스와 파일"]
    Worker["Python 녹음 · 전사 워커"] --> Store["WAV · SQLite 큐 · 단계별 결과"]
    Helper["Swift 오디오 도우미"] -->|믹스 PCM| Worker
    Helper -->|mic PCM| Mic["sources/microphone.wav"]
    Helper -->|system PCM| Sys["sources/system.wav"]
    Mic --> ASR["로컬 전사 · 소스별 화자 분석"]
    Sys --> ASR
    ASR --> Worker
    Dict["Python 사전 워커"] <--> DB["보관함별 · 개인 사전 SQLite"]
  end
  Plugin <-->|JSONL 명령과 이벤트| Worker
  Plugin <-->|UTF-8 JSON| Dict
  Plugin -->|일정 조회 또는 저장| Cal["Swift 캘린더 도우미 · EventKit"]
  Plugin -->|선택한 정리 방식| AI["로컬 LLM 또는 외부 OpenAI"]
```

| 경계 | 전달하는 내용과 제약 |
| --- | --- |
| 편집기 ↔ 워커 | [WorkerBridge](../src/bridge.ts)가 명령과 이벤트를 한 줄에 JSON 하나씩 주고받는다. 플러그인은 이벤트를 파싱한 뒤 미리보기를 갱신한다. 필기 시점은 전사 도착 시각과 별개로 녹음 진행량에 맞춘다. |
| 플러그인 ↔ 단발성 명령 | [ProcessSupervisor](../src/ipc/process-supervisor.ts)는 셸 없이 실행하고 시간과 출력 크기를 제한한다. 사전 응답은 UTF-8 문자 경계를 유지해 이어 붙인 뒤 JSON을 읽는다. 오류 출력은 끝부분만 보관한다. |
| 녹음 ↔ 저장소 | 마이크를 기본으로 사용하고 시스템 소리에는 macOS 권한과 오디오 도우미가 필요하다. 시스템/앱 녹음은 모노 `recording.wav`와 함께 같은 시간축의 `sources/microphone.wav`·`sources/system.wav`를 남기고, 전사도 두 트랙을 각각 실시간 스트림으로 처리한다. 마이크 트랙은 음성 대역 기준 적응형 감지와 메모리 내 soft gain을 사용하며 원본 WAV는 바꾸지 않는다. [디스크 큐](../worker/store.py)가 녹음과 추론 속도 차이를 흡수한다. 중단 시 [세션과 단계별 결과](STORAGE-RETRY.ko.md)를 확인해 재시도한다. 노트와 원음의 저장 경로는 다를 수 있다. |
| 화자 분석 ↔ 원음 | 소스 분리 모드에서는 마이크와 시스템 트랙을 나눠 분석하고, 전사 세그먼트의 소스 정보로 화자를 귀속한다. 마이크 화자 turn은 실제 마이크 전사 구간 안으로 제한한다. 소스 파일이 없거나 손상되면 모노 믹스를 자동 화자 수로 분석하며 원본은 보존한다. |
| Mac ↔ 외부 서비스 | 전사와 화자 분석은 로컬에서 수행한다. 외부 AI 정리를 켜면 회의 텍스트가 전송될 수 있다. 캘린더 동기화는 macOS 계정 설정을 따른다. [개인정보와 권한](PRIVACY.ko.md) |
| 배포 ↔ 설치 | 사용자가 설치 파일을 직접 실행한다. [릴리스 워크플로](../.github/workflows/release.yml)는 플러그인 파일, 설치·업데이트 ZIP 및 DMG, 번들 정보와 체크섬의 빌드 출처를 증명한다. 모델은 설치 중 별도로 받는다. |

현재 번들 버전은 `1.1.2`, 플러그인 버전은 `0.24.3`이다. 받은 파일의 출처는 해당 폴더에서 GitHub CLI로 확인할 수 있다.

```sh
gh attestation verify local-meeting-support-0.24.3-macos-arm64.zip --repo organic4597/obsidian-local-meeting
```
