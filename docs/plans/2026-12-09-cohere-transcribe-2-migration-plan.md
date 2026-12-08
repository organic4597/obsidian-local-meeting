# Cohere Transcribe 2 (2B 8-bit MLX) ASR 교체 실측 보고서 및 마이그레이션 계획서

> 작성일: 2026-12-09 · 대상 저장소: `organic4597/obsidian-local-meeting` (`develop`)  
> 목표 모델: `mlx-community/cohere-transcribe-2.0-8bit` (원본: `CohereLabs/cohere-transcribe-2.0`, Apache 2.0, revision `062c60e1cbad7fdb2591235b569fb8ba6b709f8b`)  
> 비교 기준선: `TeamUNIVA/qwen3_asr_1.7b_ko` 8-bit MLX + `mlx-community/Qwen3-ForcedAligner-0.6B-8bit`

---

## 1. 실제 녹음본 A/B 실측 결과 (Apple Silicon Mac, 오프라인 추론)

- **테스트 음원**: 기존 회의 녹음본 `recordings/6e5ab727-.../recording.wav`에서 읽기 전용으로 추출한 실제 한국어 발화 구간 (원본 SHA-256 `52a3cb58...` 변경 없음 검증 완료)
- **측정 환경**: 동일 Mac, `/tmp` 격리 가상환경 (`mlx==0.32.5`, `mlx-audio` commit `602f00a46`), `HF_HUB_OFFLINE=1` 오프라인 실행

### 1.1 속도 · 메모리 · 용량 비교

| 지표 | 현재: `Qwen3-ASR 1.7B KO (8-bit)` + `ForcedAligner 0.6B` | 후보: `Cohere Transcribe 2 (2B 8-bit)` *(단어 타임스탬프 내장)* | 개선 폭 |
| --- | --- | --- | --- |
| **모델 로드 시간** | `0.800s` (+ Aligner 별도) | **`0.621s`** (단일 모델) | **22% 빠름** |
| **3초 청크 (실시간)** | `0.623s` (RTF `0.2076`) | **`0.237s`** (RTF `0.0791`) | **2.6배 빠름** |
| **5초 청크 (실시간)** | `0.778s` (RTF `0.1556`) | **`0.346s`** (RTF `0.0693`) | **2.2배 빠름** |
| **15초 구간** | `2.214s` (RTF `0.1476`) | **`0.645s`** (RTF `0.0430`) | **3.4배 빠름** |
| **60초 전사 + 단어 타임스탬프** | `8.295s` + `2.020s` = **`10.315s`** | **`2.247s`** *(단어 타임스탬프 포함)* | **4.6배 빠름** |
| **프로세스 피크 RSS** | `3,647 MB` (~3.56 GB) | **`2,793 MB`** (~2.73 GB) | **-854 MB (-23%)** |
| **Metal GPU 피크 메모리** | `4,041 MB` (~3.95 GB) | **`2,637 MB`** (~2.58 GB) | **-1.40 GB (-35%)** |
| **디스크 용량** | ~3.3 GB (모델 2개 + 로컬 양자화 필요) | **2.57 GB** (모델 1개, 사전 양자화본 직접 사용) | **-0.73 GB + 변환 단계 제거** |

### 1.2 전사 품질 · 단어 타임스탬프 · 스트리밍 시뮬레이션 검증

1. **문장부호 및 가독성**:
   - `Qwen3-ASR`: 60초 구간 내 마침표 대부분 누락 (`...표창호입니다 AI 보안 ... 했습니다 졸업 과제로 ...`).
   - `Cohere Transcribe 2 (clean)`: 모든 문장에 자연스러운 마침표 자동 부여, 추임새·말더듬 정리 (`verbatim` 모드는 망설임 `...` 보존).
2. **내장 `word_timestamps` ↔ 기존 `worker/post_alignment.py` 100% 호환 검증**:
   - `clip60.wav` 102개 어절 타임스탬프를 기존 `post_alignment.offsets()`에 그대로 입력한 결과 **102/102 어절 오류 0건 통과** (`0.00s`~`59.96s` 정밀 일치).
   - **결론**: `Qwen3-ForcedAligner-0.6B` 별도 모델 및 종료 후 재정렬 단계를 **완전히 제거**할 수 있음.
3. **실시간 성장형 발화 스트리밍 시뮬레이션 (`1s → 8s`, `word_timestamps=False`)**:
   - `[1s] 183ms` → `[2s] 152ms` → `[3s] 199ms` → `[4s] 204ms` → `[5s] 230ms` → `[6s] 288ms` → `[8s] 394ms`
   - **접두사 흔들림(drift) 0건, 반복 환각 0건**, 최대 8초 누적 발화도 0.4초 미만 지연으로 실시간 고스트 전사에 완벽히 적합.
4. **고유명사 & 사전(Dictionary) 시사점**:
   - 영문 용어(`AI` 등)는 별도 힌트 없이 정확 인식됐으나, 개인 이름(`표창우`→`표창호`)·약어(`싸피`→`사피`)는 두 모델 모두 동일하게 발음 오인식 발생.
   - 이미 `worker/text_worker.py`에서 ASR 프롬프트 힌트(`dictionaryPromptHints: False`)를 끄고 **후처리 사전 치환(`postprocess(raw, dictionary)`)**만 사용 중이므로, 사전 기능은 **손실 0%로 그대로 호환**됨.

---

## 2. 마이그레이션 아키텍처 설계 (하위 호환 + 무중단 전환)

기존 `qwen3_asr` 설치 사용자의 회의·설정·모델이 깨지지 않도록 `config.json["model_type"]` 기반 자동 분기를 도입하고, 신규 기본 엔진을 `cohere_asr_v2`로 전환합니다.

```mermaid
flowchart LR
  M["모델 폴더 config.json"] --> D{"model_type?"}
  D -- "cohere_asr_v2 (신규 기본)" --> C["CohereTranscribe2Backend<br/>(mlx-audio · 단일 모델 2.57GB)"]
  D -- "qwen3_asr (기존 호환)" --> Q["Qwen3AsrBackend<br/>(mlx-qwen3-asr + ForcedAligner)"]
  C --> LIVE["실시간 고스트 전사<br/>(1~1.5s 성장형 재디코드, timestamps=False)"]
  C --> FINAL["문장 확정 시 timestamps=True<br/>→ native word offsets 저장"]
  FINAL --> COM["종료 후 Community-1 화자 구분<br/>(ForcedAligner 생략 · 즉시 화자 분할)"]
```

### 단계별 구현 범위

#### Phase 1. Python 워커 ASR 백엔드 추상화 (`worker/`)
- **신규 `worker/asr_backend.py`**:
  - `detect_model_type(model_path)`: `config.json`의 `model_type` 확인 (`cohere_asr_v2` / `qwen3_asr`).
  - `load_asr_backend(model_path)`: 공통 인터페이스 제공
    - `transcribe(pcm_or_path, *, language='ko', word_timestamps=False, transcript_mode='clean') -> AsrResult(text, words)`
    - `supports_native_word_timestamps: bool`
    - `create_streaming_phrase(start, context)`
  - `CohereTranscribe2Backend`: `mlx_audio.stt.load(model_path)` 래핑, `numpy` PCM(16kHz float32) 또는 임시 메모리 버퍼 직접 전달 지원(불필요한 디스크 I/O 최소화).
  - `Qwen3AsrBackend`: 기존 `mlx_qwen3_asr.Session` 로직을 그대로 캡슐화.
- **수정 `worker/streaming_phrase.py`**:
  - `GrowingPhrase` 클래스 추가 (Cohere용): 발화 시작(`start`)부터 현재(`until`)까지 누적 PCM 버퍼를 1~1.5초 주기로 `word_timestamps=False` 재디코드, `finish()` 시 `word_timestamps=True` 1회 확정 호출해 최종 텍스트 + 어절 타임스탬프 동시 반환.
  - 기존 `StreamingPhrase`는 Qwen 백엔드용으로 유지.
- **수정 `worker/text_worker.py`**:
  - `mlx_qwen3_asr.Session` 직접 import 제거 → `asr_backend.load_asr_backend(args.model)` 사용.
  - 확정(`closed=True`) 세그먼트에 `nativeWords`가 있으면 `post_alignment.offsets(raw, nativeWords, start_ms, end_ms)`로 즉시 문자 오프셋 계산 후 세션 메타(`native-alignment.json` 또는 세그먼트 필드)에 저장.
  - 설정에 `transcriptMode` (`'clean'` 기본 / `'verbatim'` 선택) 지원 추가.
- **수정 `worker/community_pipeline.py` & `worker/post_alignment.py`**:
  - 세션에 `cohere_asr_v2`가 생성한 유효한 네이티브 단어 정렬이 있으면 **`ForcedAligner` 모델 로드 및 정렬 단계 생략** → 바로 `result['alignments']`로 전달.
  - 기존 `qwen3_asr` 세션(네이티브 정렬 없음)은 기존 `args.aligner_model` 경로 그대로 유지.
- **수정 `worker/retranscribe.py`**:
  - `mlx_qwen3_asr.Session` 직접 import 제거 → `load_asr_backend(a.model)` 공용 사용.

#### Phase 2. TypeScript 런타임 탐색 및 설정 (`src/`)
- **수정 `src/local-runtime.ts`**:
  - `validRuntimePath('model', path)`: `config.model_type === 'cohere_asr_v2' || config.model_type === 'qwen3_asr'` 모두 허용.
  - `modelSupportsNativeAlignment(modelPath)`: `config.model_type === 'cohere_asr_v2'` 판별 헬퍼 추가.
  - `missingRuntime(runtime)`: 연결된 `model`이 `cohere_asr_v2`이면 **`alignerModel`을 필수 누락 목록에서 제외**!
  - `discoverRuntime()`: `models/cohere-transcribe-2.0-8bit`를 `models/qwen3-asr-1.7b-ko-8bit`보다 우선 탐색(기존 설치 경로가 유효하면 보존).
- **수정 `src/views/meeting-settings.ts` & `src/model.ts`**:
  - 설정에 전사 스타일(`깔끔하게(Clean)` 기본 / `원문 그대로(Verbatim)`) 옵션 추가 (`cohere_asr_v2`에서 적용).
  - **(P1-3 연계)** 화자 구분 On/Off 토글 추가 시: `cohere_asr_v2` + `화자 구분 Off` 조합이면 **`communityPython` · `communityModel` · `alignerModel` 없이 단 1개 모델(2.57 GB)만으로 완전 오프라인 녹음·전사·요약 가능**!

#### Phase 3. 동반 설치기 레시피 전환 (`installer/`)
- **전제 조건 (보안 가드레일)**:
  - 동반 설치기는 `uv pip sync --require-hashes --only-binary :all:`을 강제하므로, **`mlx-audio`의 `cohere_asr_v2` 지원(#1281, 2026-12-07 머지)이 PyPI 정식 휠 버전(`>= 0.6.11`)으로 릴리즈된 직후** `installer/requirements-asr.lock`을 해시 잠금으로 재생성합니다.
- **설치기 단순화 (`installer/recipe.json`, `installer/setup_runtime.py`, `installer/verify_models.py`)**:
  - `recipe.id`: `macos-arm64-py311-transcribe2-r1`
  - `models.asr`: `mlx-community/cohere-transcribe-2.0-8bit` (pinned revision `062c60e1cbad7fdb2591235b569fb8ba6b709f8b`)
  - `models.aligner`: **제거** (다운로드·검증 불필요)
  - `[4/5] 8비트 양자화 변환 (prepare_model.py)`: **제거** (이미 검증된 8-bit MLX 가중치를 직접 받아 설치 시간 대폭 단축 → 전체 4단계로 단순화)
  - `verify_models.py`: `asr` 검증에서 `mlx_audio.stt.load` + 무음 텐서 1회 오프라인 추론 검증 지원.

---

## 3. 리스크 분석 및 구체적 대비책 (Risk Mitigation Matrix)

| ID | 리스크 | 발생 시 영향 | 대비책 (구현 반영) |
| --- | --- | --- | --- |
| **R1** | **기존 `qwen3_asr` 설치 사용자 및 미완료 세션 하위 호환 깨짐** | 업데이트 직후 기존 모델 인식 실패 또는 이전 녹음 복구 불가 | `config.json["model_type"]` 자동 감지(`cohere_asr_v2` 우선 / `qwen3_asr` 폴백) 유지. 기존 `models/qwen3-asr-1.7b-ko-8bit`는 삭제하지 않고 롤백용으로 보존. |
| **R2** | **`mlx-audio` PyPI 정식 휠 미출시(2026-12-07 `#1281` 머지 직후)** | 동반 설치기의 `--require-hashes --only-binary :all:` 잠금 파일이 git URL을 직접 허용하지 않음 | 코드(`worker/`, `src/`, `installer/setup_runtime.py`, `verify_models.py`)는 `cohere_asr_v2` + `aligner` 생략 + 변환 생략 경로까지 **지금 완전 전환**. 이 Mac의 `.venv` 및 `models/cohere-transcribe-2.0-8bit`는 즉시 실전 전환하고, 동반 설치기 `requirements-asr.lock`은 `mlx-audio >= 0.6.11` PyPI 정식 휠 배포 즉시 1커밋 해시 고정. |
| **R3** | **사전 후처리 치환 후 네이티브 단어 타임스탬프 오프셋 불일치** | `postprocess(raw, dictionary)`로 텍스트 길이가 바뀌면 `offsets(text, words)`가 예외 발생 | `offsets()`에 `text` 매칭 시도 후 사전 치환으로 길이가 달라진 세그먼트만 `reviewRequired: True` 안전 폴백(크래시·인덱스 어긋남 원천 차단). `raw == text`인 대다수 세그먼트는 100% 정밀 오프셋 즉시 저장. |
| **R4** | **무음·초단기(<0.4s) 오디오에서 환각 또는 크래시** | 정적 구간에서 영문 환각 출력 또는 예외 종료 | 실측 확인: `np.zeros(16000)` 및 `0.3s` 무음에서 `text == ''`, `words == []` 무오류 반환. `asr_guard.audible()` 사전 차단 + `language='ko'` 명시(4초 미만 언어 명시 필수 권고 준수) 이중 방어. |
| **R5** | **긴 단일 발화(15~20초) 실시간 재디코드 시 지연 누적** | 1초마다 20초 전체를 재디코드하면 GPU 점유율 상승 | `GrowingPhrase`에 **적응형 갱신 주기**(`0~8s` 구간 1.0초 / `8~20s` 구간 2.0초) 적용 + 실시간 중 `word_timestamps=False` + 확정(`closed=True`) 시에만 `word_timestamps=True` 1회 호출. |
| **R6** | **종료 후 `community_pipeline.py` 캐시·정렬 단계 누락/충돌** | 네이티브 정렬이 있는데도 `ForcedAligner`를 요구하거나 캐시 키 불일치 | `native-alignment.json`이 존재하고 `transcript.json`의 세그먼트와 일치하면 `ForcedAligner` 로드·호출을 완전 건너뛰고 `result['alignments']`로 직결. |
| **R7** | **`local-runtime.json` 5키→4키(`alignerModel` 선택화) 전환 시 저장 거부** | `rememberRuntime()`이 빈 `alignerModel`을 누락으로 거부 | `requiredRuntimeKeys(runtime)` 헬퍼 도입: `model_type === 'cohere_asr_v2'`일 때 `alignerModel`을 필수 키에서 제외하고 `missingRuntime()`/`rememberRuntime()` 모두 일관 처리. |

### 즉시 롤백 전략
- 기존 `models/qwen3-asr-1.7b-ko-8bit` 및 `models/forced-aligner` 폴더는 삭제하지 않습니다.
- 문제 발생 시 Obsidian 설정의 음성 인식 모델 경로만 기존 `models/qwen3-asr-1.7b-ko-8bit`로 되돌리면 코드 수정 없이 즉시 기존 Qwen3-ASR 파이프라인으로 복귀합니다.

---

## 4. 테스트 및 완료 기준 (DoD)

1. **단위·계약 테스트 (모델 무의존, CI 통과)**:
   - `tests/test_asr_backend.py`: `cohere_asr_v2` / `qwen3_asr` 모델 타입 감지, `GrowingPhrase` 성장형 버퍼·재작성 카운트·`finish()` 네이티브 단어 정렬 매핑 검증(Mock 백엔드).
   - `tests/local-runtime.test.ts` (또는 기존 런타임 테스트): `cohere_asr_v2` 모델 연결 시 `alignerModel` 없이 `missingRuntime() === []` 검증, `qwen3_asr` 하위 호환 검증.
   - `npm run lint:community` 0 오류/0 경고 + `npm run check` 전체 통과 + `npm run package:distribution` & `--dry-run` 통과.
2. **실모델 통합 검증 (로컬 Apple Silicon)**:
   - 기존 실제 회의 `recording.wav` 전체(8분 40초)에 대해 `cohere-transcribe-2.0-8bit` + `Community-1` 화자 구분 end-to-end 실행(ForcedAligner 미사용 확인, 화자 경계 분할·클릭 재생·필기 보호 정상 동작, 원본 WAV SHA-256 무변경 확인).
3. **릴리즈 계획**:
   - Phase 1~2는 `develop`에서 바로 구현·검증 가능 (로컬 테스트 환경에서 즉시 전환 사용 가능).
   - Phase 3(동반 설치기 레시피 전환)은 `mlx-audio` PyPI 정식 버전 출시 확인 후 해시 잠금(`requirements-asr.lock`) 갱신해 **`0.17.0`**으로 배포.
