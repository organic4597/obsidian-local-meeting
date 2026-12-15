# Rust 런타임 계층 전환 검토

작성일: 2026-12-16
상태: 검토 문서. 구현 승인 아님.
대상: `worker/`의 Python 런타임과 추론 경계

## 1. 목적

Python 비중을 줄여 시작 지연·CPU 지터·기본 메모리를 낮출 수 있는지 검토한다. 다만 **언어 비율과 체감 지연은 같지 않다**는 점을 전제로 한다.

현재 `worker/`는 약 1,900줄이다. 오디오 캡처·WAV/PCM·SQLite 큐·복구·IPC·상태 관리가 대부분이고, 모델 호출부는 상대적으로 작다. 반면 실행 시간과 메모리는 MLX/PyTorch 추론이 지배한다.

## 2. 지연 발생 지점

- Python 인터프리터 시작과 `numpy`/`scipy`/`torch`/`pyannote` import
- MLX ASR 모델 로드와 GPU 추론
- pyannote 화자 모델 로드와 MPS 추론
- 1초 스트리밍 청크, 0.9초 말끝 감지, 실시간 화자 24초 창
- 후처리 화자 분석·단어 정렬
- SQLite ACK와 원자적 파일 쓰기·fsync

Rust는 앞의 import·프로세스·큐 비용을 줄일 수 있지만, 모델 추론과 청크/말끝 감지 정책을 자동으로 빠르게 만들지는 않는다.

## 3. 전환 범위

| 영역 | 현재 파일 예시 | 난이도 | 기대 효과 |
|---|---|---|---|
| 오디오 캡처·WAV/PCM·큐·복구 | `capture.py`, `system_capture.py`, `recording.py`, `pcm.py`, `store.py`, `quality.py`, `stage_artifacts.py` | 중 | 시작 시간·CPU·지터 일부 개선 |
| 오케스트레이션·IPC·사전 | `text_worker.py`, `community_pipeline.py`, `dictionary.py`, `endpoints.py`, `retranscribe.py` | 중~상 | 프로세스·직렬화·상태 관리 개선 |
| 음성 특징 순수 계산 | `voice_features.py`의 벡터 정규화·시간 계산 | 낮음 | 거의 없음 |
| ASR | `asr_backend.py`, `streaming_phrase.py` | 매우 높음 | GPU 추론이 지배적이라 불확실 |
| 화자 분석 | `community_diarize.py`, `live_speakers.py` | 매우 높음 | MPS 추론이 지배적이라 불확실 |
| 강제 정렬 | `post_alignment.py` | 높음 | 모델 추론 외 부분은 작음 |
| Core Audio helper | `SystemAudioBridge.swift` | 이미 네이티브 | Rust 실익 낮음, 유지 권장 |

### 추론을 Rust로 옮기기 어려운 이유

- `mlx-audio`의 Cohere Transcribe 2는 Python API와 모델 구현에 의존한다. MLX C++/Rust 경로를 쓰더라도 모델 구조·토크나이저·오디오 전처리 지원을 별도 검증해야 한다.
- `pyannote.audio`는 단순 모델 파일이 아니라 segmentation, embedding, clustering, PLDA를 포함한 Python 파이프라인이다. ONNX/CoreML 변환이 모든 연산과 동적 shape을 지원한다고 가정할 수 없다.
- PyO3로 Python을 Rust에서 호출하는 것은 Python 런타임을 제거하지 않으므로 배포·메모리 이점이 거의 없다.

## 4. 선택지

### A. 전면 Rust 재작성

- 장점: Python 런타임 제거 가능성, 단일 바이너리, 설치 단순화.
- 단점: 모델 생태계 공백, 정확도·화자 임베딩 회귀 위험, 테스트 재작성, 장기간 기능 개발 중단.
- 판단: 현재 로드맵에서는 비추천.

### B. Rust 런타임 + Python 추론 사이드카

```text
Obsidian TS ↔ Rust 워커(캡처·큐·저장·IPC) ↔ Python 추론(MLX/pyannote)
```

- 장점: 비추론 코드를 먼저 옮겨 시작 시간·CPU·메모리를 개선하면서 기존 모델과 정확도를 유지.
- 단점: Python 런타임이 남고 Rust↔Python IPC가 추가된다. 추론 프로세스 시작 비용도 남는다.
- 판단: 1차 목표로 권장.

### C. 추론까지 Rust/네이티브로 교체

- 장점: Python 제거 시 설치 크기와 런타임 의존성을 크게 줄일 가능성.
- 단점: 모델별 변환·재구현과 CER/DER·화자 임베딩 품질 검증이 필요하며 성능 향상이 보장되지 않음.
- 판단: B의 측정 결과가 나온 뒤 별도 R&D로 진행.

## 5. 장점

- Python 인터프리터와 무거운 import 비용을 줄일 수 있다.
- 모델을 올리지 않은 상태의 기본 RAM과 CPU 지터를 낮출 수 있다.
- 큐·복구·프로세스 관리를 명시적인 상태 기계와 타입으로 강화할 수 있다.
- 추론까지 제거하면 Python 가상환경·의존성 설치 문제를 없앨 수 있다.

## 6. 리스크와 대응

| 리스크 | 대응 |
|---|---|
| 추론이 병목이라 체감 지연이 그대로일 수 있음 | 전환 전후 지연을 단계별로 측정하고, 개선이 없으면 중단 |
| 실시간 오디오 콜백에서 할당·락·I/O로 드롭 발생 | 콜백은 링 버퍼에만 쓰고 파일 I/O는 별도 스레드로 분리 |
| SQLite ACK·fsync 순서 변경으로 복구 보장 훼손 | 기존 내구성 테스트와 장애 주입 테스트를 그대로 통과 |
| 모델 변환으로 CER/DER·단어 시간·화자 임베딩 변화 | 기존 Python 구현을 폴백으로 유지하고 품질 게이트 통과 전 제거 금지 |
| TS·Swift·Python에 Rust가 추가돼 유지보수 부담 증가 | 1~2개 모듈 파일럿 후 확대 여부 결정 |
| 하이브리드 IPC만 늘고 설치 이점이 작을 수 있음 | Python을 추론 전용으로 최소화하고 프로세스 경계를 단순하게 유지 |
| 모델 상주 메모리는 Rust로도 줄지 않음 | 온디맨드 로드 원칙을 유지하고 warm daemon으로 해결하지 않음 |

## 7. 권장 실행 순서

1. 프로세스 시작, import, 모델 로드, 첫 임시 전사, 청크별 ASR, 말끝 확정, 화자 분석, 큐 쓰기 시간을 계측한다.
2. Rust 파일럿은 캡처·WAV/PCM·SQLite 큐·복구로 제한한다.
3. 기존 `protocol: 2`와 세션 파일 형식을 유지한 채 Python 추론 사이드카를 붙인다.
4. 시작 시간·CPU·RSS·오디오 드롭·체감 지연을 비교해 확대 여부를 결정한다.
5. 추론 Rust화는 모델별로 별도 검증하고, Python 폴백을 유지한다.
6. 모든 품질·설치·장시간 게이트를 통과하기 전까지 Python 런타임을 제거하지 않는다.

## 8. P1-4와의 관계

P1-4 소스 분리 캡처와 전면 Rust 전환을 동시에 진행하면 같은 오디오·화자 코드를 두 번 구현하게 된다. P1-4는 요구사항과 테스트를 확보하는 작업으로 완료하고, Rust는 별도 브랜치에서 캡처·큐부터 검증한다. 전면 Rust를 즉시 결정하더라도 P1-4의 Python 코드를 그대로 이식하기보다 테스트와 계약을 이식 대상으로 삼는다.