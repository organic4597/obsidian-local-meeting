# P2.3 네이티브 전사 전용 설치 실험 — 검증 기록

날짜: 2026-12-18. 기준 계획: [2026-12-18-p2-streaming-native.ko.md](2026-12-18-p2-streaming-native.ko.md).
P2.1 후보 비교는 사용자 결정으로 중단하고 기존 Cohere Transcribe 2를 유지한다. 레거시 Qwen3-ASR·Qwen 상태 유지 스트리밍·Qwen3 ForcedAligner 경로는 제거했다.
D1 추론 가능성 검증은 [2026-12-18-p2-d1-native-inference-poc.ko.md](2026-12-18-p2-d1-native-inference-poc.ko.md)에 별도 기록했고, 이 문서에는 통합 관점의 판정만 반영한다.

## 검증 완료 항목

### 1. Swift 호스트 어댑터 계약 (`native/TranscribeHost.swift`, `tests/test_transcribe_host.py`)

- 표준 입출력의 길이 제한(최대 1 MiB) 4바이트 프레이밍 JSON 제어 메시지 처리
- `start → ready → append → partial → flush → final/flushed → close/closed` 흐름 시험
- PCM은 제어 채널과 분리된 로컬 파이프(`--pcm-fd`)로만 수신하며, 요청 프레임 수와 실제 샘플 수를 검증
- 상한을 넘는 제어 메시지 거부, 부모 표준 입력 EOF 시 즉시 종료
- 네트워크 소켓·`URLSession`·포트 미사용을 소스와 시험으로 확인
- arm64 바이너리 빌드 및 ad-hoc `codesign --verify --strict` 통과

### 2. 모델 캐시 무결성 (`native/NativeSessionProbe.swift verify-model`)

- Python `stage_artifacts.model_digest`와 같은 정렬·파일 형식·상대 경로·파일 해시 매니페스트 계산을 Swift로 구현
- 임시 모델 픽스처에서 Python/Swift 해시 일치 및 불일치 시 종료 코드 3 확인
- 실제 Cohere Transcribe 2 모델 폴더(10개 파일)에서도 양쪽 해시 일치:
  `2f5e61ab3c55a9aa1b740e75598742e8bf684cfb681a29e3a5e5badc6eba00d7`

### 3. SQLite·정렬 파일 양방향 호환 (`native/NativeSessionProbe.swift`, `tests/test_native_probe.py`)

- Python `Store`/`RevisionStore`가 만든 `queue.sqlite`를 Swift가 읽음
- Swift가 `utterances`, `revisions`, `native_words`, `quality_meta`에 발언·단어 정렬·커서를 기록한 뒤 Python이 읽고 `export_alignment()`로 `native-alignment.json` 생성
- Python이 다시 추가한 발언을 Swift가 읽어 총 3개 발언과 정렬 파일 내보내기 후 `native_words` 정리까지 확인
- Swift 바이너리 서명 검증과 arm64 확인

## D1 후속 검증 (flatback `e7afcab`, 조건부 통과)

- 후보: `Neywa-Labs/mlx-audio-swift`(MIT, `ea001a1087a8`), 기존 8-bit MLX 가중치를 변환·중복 캐시 없이 `fromModelDirectory`로 로컬 로드. `soniqo/speech-swift`는 v2 단어 시각 미지원·macOS 15 요구로 제외.
- 합성 16kHz WAV 3종(`ko_short` 7.0초, `ko_long` 28.2초, `en_short` 6.3초, clean, word timestamps, 3회)에서 Python `mlx-audio`와 텍스트 완전 일치, 단어 85/85 경계 오차 0.00ms.
- `--host` 제어 프레이밍 + 별도 PCM 파이프로 실제 `flush` 추론·14개 단어·커서 반환 확인. `env -i HOME=/nonexistent PATH=/nonexistent` 격리 환경에서 Python 없이 실행됨을 확인.
- 모델 제외 점유량: 바이너리 30.0MiB + `mlx.metallib` 146.0MiB = 176.0MiB(ZIP 46.4MiB)로 P1 858M 대비 약 79.5% 감소. 모델 2.4GB는 Python/Native 공유로 중복 없음.
- 검증 한계: 합성 음성 3종만 측정, 실제 회의·M1 16GB·35초 초과 청크·`language=auto`는 미검증. `--host`의 `partial`은 아직 자리표시자이며 스트리밍 증분 추론이 아니다. `MLXAudioSTT` 전체 링크로 `Network.framework`·`CoreML.framework`가 간접 연결되어 D2/D5에서 6개 파일 분리·벤더링이 필요하다. 로컬 Xcode 라이선스 문제로 `xcodebuild -xcconfig` 대신 `swift build` + 공식 `mlx.metallib` 조합으로 측정했으며 정밀 Metal 빌드는 D5에서 재검증해야 한다. ad-hoc 서명만 확인했고 Developer ID·공증은 없다.

## 단계별 Python 의존성 추적

| 단계 | 현재 구현 | Python 필요 여부 | 검증 결과 |
|---|---|---|---|
| 마이크 녹음 | `worker/capture.py` + `sounddevice` | 필요 | Python 워커가 마이크 입력·WAV 저장·큐 생성을 담당. Swift 마이크 캡처 대체 미구현 |
| 시스템/앱 오디오 녹음 | `native/SystemAudioBridge.swift` + Python 캡처 연결 | 부분 필요 | 시스템 오디오 캡처 자체는 Swift 네이티브, 믹스·저장 파이프라인은 Python 워커 사용 |
| 전사 | Cohere Transcribe 2 + Python `mlx-audio` (`worker/asr_backend.py`) | 제품 경로는 현재 필요 | D1 PoC(`native/cohere-poc`, `flatback e7afcab`)에서 MLX Swift 로컬 추론·단어 시각·`--host` flush 실추론을 조건부 확인. 제품 브리지 연결(D2) 전까지 Python 경로 유지 |
| 저장·재개 | Node 플러그인 + Python 워커 SQLite | 부분 필요 | SQLite 스키마·`native_words`·`quality_meta`·`native-alignment.json` 양방향 호환 확인. 전체 세션 복구 오케스트레이션은 Python/Node 혼합 |
| 재생 | Obsidian 플러그인 `audioRange` + Blob 오디오 | 불필요 | 재생 구간 읽기는 Node/브라우저 API만 사용. 구형 세션의 전체 WAV 준비(`worker/recording.py`)는 Python 필요 |
| 화자 분석 | 선택형 Community-1 Python/MPS 작업자 | 선택 | 설치 시 `--asr-only`로 제외 가능. 미인증 상태에서도 전사 전용 경로는 유지 |

## 결론과 배포 전 남은 조건

- 완료: Swift 제어 호스트 계약, 모델 해시 검증, SQLite/정렬 파일 양방향 호환, ad-hoc 서명·arm64 확인. D1에서 MLX Swift 기반 Cohere Transcribe 2 로컬 추론·단어 시각 PoC 조건부 통과.
- **미완료(배포 후보 아님)**: D2 제품 브리지·프로세스 감독기 연결·Python 폴백(의존성 슬림화 PoC는 `flatback fe7d2ab`에서 완료, 제품 적용은 미완료), D3 Swift 마이크 캡처·WAV 저장·복구 오케스트레이션, D4 Python 없는 Mac E2E, D5 정밀 Metal 빌드·Developer ID 서명·공증·`spctl` 검증.
- 따라서 현 단계에서는 설치 안내에 Python 3.11 실행 환경 의존성을 명시했고(`docs/INSTALL.ko.md`, 설치 완료 메시지), 네이티브 경로는 `dist-experimental/` 실험 산출물로만 둔다. Python 없는 전사가 제품 경로에서 검증되기 전까지 P2.3을 완료로 표시하지 않는다.
