# P2.3 D1 가능성 검증 — Cohere Transcribe 2 네이티브(MLX Swift) 추론 PoC

날짜: 2026-12-18  
기준 브랜치/커밋: `Optimization-MAC` `64f4d70` (작업 브랜치: `flatback`)  
기준 계획: [2026-12-18-p2-streaming-native.ko.md](2026-12-18-p2-streaming-native.ko.md)  
관련 검증 기록(별도 유지): [2026-12-18-p2-native-verification.ko.md](2026-12-18-p2-native-verification.ko.md)

## 판정 요약

**D1 통과 (조건부, D2~D5 진행 권장).**

- `Neywa-Labs/mlx-audio-swift`의 `CohereTranscribe2`(`cohere_asr_v2`)를 사용해 **기존 `mlx-community/cohere-transcribe-2.0-8bit` 가중치를 변환이나 중복 캐시 없이** Swift에서 직접 로드·추론할 수 있음을 실측으로 확인했다.
- 동일 16 kHz 합성 WAV 3종(`ko_short`, `ko_long`, `en_short`, `clean`, `word_timestamps=True`)에서 Python `mlx-audio`와 **텍스트 3/3 완전 일치(편집 거리 0), 단어 경계 85/85 완전 일치(평균·최대 오차 0.00 ms)**를 기록했다.
- `TranscribeHost`와 동일한 4바이트 프레이밍 JSON + 별도 PCM 파이프(`--pcm-fd`) 계약에서 실제 한국어 전사·단어 타임스탬프·커서 반환을 확인했고, `env -i HOME=/nonexistent-d1-test PATH=/nonexistent` 격리 환경에서도 Python·홈 캐시·네트워크 없이 동작했다.
- 모델(2.4 GB)을 제외한 런타임 점유량은 `strip -x` 바이너리 + `mlx.metallib` 기준 **비압축 176.0 MiB(ZIP 46.4 MiB)**로, P1 기준(`.venv` 557M + Python 3.11 301M = 858M) 대비 **약 79.5% 감소**(`.venv` 단독 대비 약 68.4% 감소)해 50% 절감 목표를 여유 있게 충족한다.
- **배포 후보 아님:** 이 산출물은 `dist-experimental/` 전용 실험 PoC다. 정식 배포 전 D2(브리지·폴백), D3(Swift 마이크 캡처·WAV·트랜잭션), D4(Python 없는 Mac E2E), D5(Xcode 정밀 Metal 빌드·Developer ID 서명·공증·Gatekeeper)가 필요하다.

## 1. 후보 비교

| 후보 | 라이선스 | `cohere_asr_v2` | 단어 타임스탬프 | 최소 macOS | 기존 8-bit MLX 가중치 재사용 | 비고 |
|---|---|---|---|---|---|---|
| **`Neywa-Labs/mlx-audio-swift`** | MIT | **지원** (`ea001a1087a8`, #425) | **지원** (`CohereTranscribe2Alignment.swift`) | **14.0** | **재사용 (변환 0)** | 6개 파일(~72 KB)로 구성. `fromModelDirectory` 로컬 로드 제공. 현재 `MLXAudioSTT` 전체를 묶어 빌드하므로 D2/D5에서 6개 파일만 분리·벤더링 권장. |
| `soniqo/speech-swift` | Apache-2.0 | 지원 (`CohereTranscribeV2`) | 미지원 (정렬 헤드 없음) | 15.0 | 재사용 | 단어 타임스탬프 부재 및 macOS 15.0 요구로 부적합(`compatibility.json` 최소 14.2). |
| `ml-explore/mlx-swift` 직접 이식 | MIT | 직접 포팅 필요 (Python 891줄) | 직접 포팅 필요 | 14.0 | 재사용 | `mlx-audio-swift`가 이미 MIT로 동등 포팅을 완료했으므로 D2/D5의 슬림 벤더링 기반으로 활용. |
| `0xShug0/audio.cpp` | Apache-2.0 | 지원 | 지원 | macOS | 불가 (GGUF 변환 필요) | 약 2.4 GB 별도 GGUF 변환·캐시 중복 발생. |
| `handy-computer/transcribe.cpp` | MIT | `cohere` 아키텍처 | 부분 | macOS | 불가 (GGML/GGUF) | 별도 변환·캐시 중복 및 v2 정렬 검증 필요. |
| ONNX Runtime / CoreML | MIT / Apple | 직접 export 필요 | 직접 구현 필요 | macOS | 불가 (변환 필요) | 동적 길이 Conformer/디코더 export 비용 및 캐시 중복. |

## 2. 구현 위치 (실험 전용)

릴리스 패키징(`dist/`)과 완전히 분리해 `native/cohere-poc/`와 `scripts/build_cohere_poc.sh`에 두었다.

- `native/cohere-poc/Package.swift` / `Package.resolved`: `Neywa-Labs/mlx-audio-swift` 커밋 `ea001a1087a813abd1d73d7267fb9f807bddb319` 고정 (`mlx-swift` 0.33.1 / `MLX` 0.32.5, `swift-transformers` 1.4.0).
- `native/cohere-poc/Config/MLX.xcconfig`: Python MLX와 동일한 정밀 Metal 수식(`MTL_FAST_MATH=NO`, `MTL_MATH_MODE=SAFE`, `MTL_MATH_FP32_FUNCTIONS=PRECISE`).
- `native/cohere-poc/Sources/CoherePoc/CoherePoc.swift`:
  - `CohereTranscribe2Model.fromModelDirectory(_:)`만 호출해 오프라인 로컬 로드(`fromPretrained`·`URLSession`·소켓 미사용).
  - 벤치마크 모드(`--model`, `--wav`, `--language`, `--mode`, `--word-timestamps`, `--runs`, `--json`).
  - 호스트 계약 모드(`--host --model <dir> --pcm-fd <n>`): `TranscribeHost.swift`와 동일한 프레이밍 JSON + PCM 파이프 계약으로 `flush` 시 실제 추론 및 `words` 반환. *(참고: `append` 시 응답하는 `partial`은 계약 확인용 자리표시자 `"…"`이며 실제 스트리밍 증분 출력이 아니다.)*
- `native/cohere-poc/benchmark_compare.py`: Python `worker/asr_backend.py`와 Swift PoC의 동일 WAV 3회 반복 비교(텍스트 일치, 편집 거리, CER, 단어 경계 오차, 속도, 메모리) 및 `--host` 실추론 검증 스크립트.
- `scripts/build_cohere_poc.sh`: `xcodebuild` + `MLX.xcconfig`로 `dist-experimental/native/cohere-poc/`에 빌드하는 스크립트.

## 3. 측정 환경과 빌드 참고

- 기기/OS: Apple M4, 24 GiB RAM, macOS 27.2.1 (`26B131`)
- Swift: Apple Swift 6.3.2 (Command Line Tools)
- Swift MLX: `mlx-swift` 0.33.1 (내장 `MLX` 0.32.5)
- Python 기준선: Python 3.11.14, `mlx` 0.32.4, `mlx-audio` (`installer/recipe.json` 기준)
- 모델: `mlx-community/cohere-transcribe-2.0-8bit` (`062c60e1cbad7fdb2591235b569fb8ba6b709f8b`, `group_size=64, bits=8, affine`, 정렬 헤드 `float32`)
- 입력 음원: 개인 회의 원문 대신 macOS `say`(Yuna/Samantha)로 생성한 16 kHz 모노 16-bit PCM 합성 WAV 3종 (`dist-experimental/d1-bench/`, Git 미추적).
- **Metal 셰이더 빌드 제약(이번 로컬 측정):** 이 Mac에 Xcode 27.3이 설치되어 있으나 라이선스 미동의 상태여서 `xcodebuild`를 실행하지 못했다. 대신 `swift build -c release`로 실행 파일을 컴파일(173.9초, 오류 0)한 뒤, 동일 MLX 버전의 공식 `mlx-metal==0.32.5`(`macosx_14_0_arm64`, MIT) 휠에서 `mlx.metallib`(146.0 MiB)만 추출해 바이너리 옆에 배치했다(`mlx-swift`의 `load_colocated_library`가 최우선 탐색). CI·배포 빌드에서는 반드시 `xcodebuild -xcconfig Config/MLX.xcconfig`로 직접 빌드·서명해야 한다.

## 4. 동일 WAV 비교 결과 (Python vs Swift)

조건: `mode=clean`, `word_timestamps=True`, `temperature=0`, 각 3회 실행(워밍업 1회 제외 2~3회 중앙값). OS 페이지 캐시가 따뜻한 상태에서 측정.

| 표본 (길이) | 텍스트 일치 | 단어 수 / 일치 | 단어 경계 오차 (평균 / 최대) | 로드 시간 (Py / Sw) | 추론 중앙값 (Py / Sw) | MLX 피크 (Py / Sw) | `ru_maxrss` (Py / Sw) |
|---|---|---|---|---|---|---|---|
| `ko_short` (7.045s) | **일치 (0)** | 14 / 14 | **0.00 / 0.00 ms** | 1,261.4 / **317.9 ms** | 313.0 / **269.1 ms** (26.2x RT) | 2,505.1 / 2,506.5 MiB | 1,886.2 / 2,567.0 MiB |
| `ko_long` (28.175s) | **일치 (0)** | 54 / 54 | **0.00 / 0.00 ms** | 1,261.4 / **318.7 ms** | **1,039.8** / 1,174.2 ms (24.0x RT) | 2,602.7 / **2,591.7 MiB** | 1,886.2 / 2,598.7 MiB |
| `en_short` (6.313s) | **일치 (0)** | 17 / 17 | **0.00 / 0.00 ms** | 1,261.4 / **320.0 ms** | 291.4 / **254.5 ms** (24.8x RT) | 2,503.4 / **2,500.4 MiB** | 1,886.2 / 2,565.5 MiB |

참고:
- `ko_long`에서 Swift가 Python보다 약 12.9% 느렸는데, Python은 회차 간 `mlxCacheBytes`를 약 300 MB 유지한 반면 Swift PoC는 매 회차 후 `mlxCacheBytes`가 `0`으로 비워졌다. 장시간 회의에서는 메모리 압박 완화 장점이 있지만, 실시간 속도 균형은 D2에서 `Memory.cacheLimit` 설정으로 비교할 필요가 있다.
- Swift의 `ru_maxrss`(약 2,566~2,599 MiB)는 Python(1,886 MiB)보다 높게 보고되지만 `phys_footprint`(약 2,620~2,656 MiB) 및 `mlxPeakBytes`(약 2,500~2,592 MiB)는 양쪽이 사실상 같다. MLX `safetensors` 공유 버퍼의 프로세스 RSS 집계 차이로 보이며, D2/D3에서 `phys_footprint` 기준으로 동일하게 재비교한다.
- 첫 Metal 셰이더 파이프라인 캐시 생성 시(최초 1회) `ko_short` 추론은 5,801 ms가 소요됐으며, 이후 실행부터는 1회차 350.6 ms / 2~3회차 260~278 ms로 안정화됐다.

## 5. 계약·격리·의존성 검증

- **`--host` 파이프 계약 실추론 (`ko_short.wav`):**
  - `start → ready(engine="cohere_asr_v2_mlx_swift", wordTimestamps=true, loadMs=328.1) → append(112,717 Float32 샘플, --pcm-fd) → partial → flush → final(정확한 한국어 문장, 14단어) → flushed(cursorFrame=112717) → close → closed`, 종료 코드 `0`.
- **빈 환경 격리 오프라인 실행 (`verbatim` 모드):**
  - `env -i HOME=/nonexistent-d1-test PATH=/nonexistent`로 실행해 Python·`PATH`·홈 디렉터리 캐시 없이 313.9 ms 로드 / 325.5 ms 추론, 정확한 한국어 텍스트와 14개 단어 타임스탬프 반환 확인.
- **기존 네이티브 테스트:**
  - `tests/test_transcribe_host.py`, `tests/test_native_probe.py` — 5/5 통과.
- **동적 라이브러리 (`otool -L`):**
  - Python·Homebrew·외부 `.dylib` 의존성 없음(Apple 시스템 프레임워크/`/usr/lib` 전용). `Mach-O 64-bit executable arm64`, ad-hoc `codesign --verify --strict` 통과.
  - 단, `MLXAudioSTT` 전체를 링크해 `Network.framework`·`CoreML.framework`가 간접 링크되어 있으며 `@rpath/libswiftCompatibilitySpan.dylib (weak)` 항목이 포함된다.

## 6. 용량 비교 (모델 제외 vs 포함)

| 항목 | 비압축 점유량 | 압축(ZIP) 크기 | 비고 |
|---|---|---|---|
| P1 `.venv` (전사 전용, 로컬 실측) | 557M | — | `mlx` 238M, `scipy` 83M, `transformers` 59M, `sklearn` 33M, `numpy` 26M 등 |
| P1 Python 3.11 런타임 (로컬 프레임워크) | 301M | — | 신규 설치기(`uv`) 기준 Python 3.11.14 별도 설치 포함 |
| **P1 합계 (모델 제외)** | **858M** | — | `.venv` 단독 기준 557M |
| Native PoC 바이너리 (미스트립) | 52.7 MiB (55,256,584 B) | — | `MLXAudioSTT` 30개 모델 전체 포함 |
| Native PoC 바이너리 (`strip -x`) | 30.0 MiB (31,481,408 B) | — | `CohereTranscribe2`만 분리 시 추가 축소 예상 |
| `mlx.metallib` (`macosx_14_0_arm64`) | 146.0 MiB (153,125,744 B) | — | `macosx_26/27` 휠은 80.3 MB(압축)로 NAX 커널 포함 |
| **Native PoC 합계 (모델 제외)** | **176.0 MiB** (184,607,152 B) | **46.4 MiB** (48,673,265 B) | P1 858M 대비 **-79.5%** (`.venv` 557M 대비 **-68.4%**) |
| 모델 가중치 (`cohere-transcribe-2.0-8bit`) | 2.4G | — | Python/Native 동일 캐시 공유 (중복 0) |
| **모델 포함 총용량 (참고)** | P1 ~3.26G / Native **~2.58G** | — | 모델 2.4G는 그대로 유지 |

## 7. 라이선스 및 배포 허용 범위

- `CohereLabs/cohere-transcribe-2.0` / `mlx-community/cohere-transcribe-2.0-8bit`: **Apache-2.0**
- `Neywa-Labs/mlx-audio-swift`: **MIT**
- `ml-explore/mlx-swift` / `mlx-metal`: **MIT**
- `huggingface/swift-transformers`: **Apache-2.0**
- 상업적 배포·재배포 제약(CC-BY-NC 등) 없음. 릴리스 시 `third-party/` 고지에 MIT/Apache-2.0 라이선스 전문을 추가한다.

## 8. D2~D5 진입 전 남은 과제와 리스크

1. **의존성 슬림화 (D2/D5):** `MLXAudioSTT` 전체 대신 MIT 라이선스의 `CohereTranscribe2` 6개 파일(~72 KB)만 `mlx-swift` + `Tokenizers` 위에 분리·벤더링해 `swift-huggingface`·`EventSource`·`zstd`·`Network.framework` 링크와 나머지 29개 STT 모델을 제거한다.
2. **정밀 Metal 빌드 및 macOS 14.2 검증 (D5):** CI/로컬에서 `xcodebuild -xcconfig Config/MLX.xcconfig` 빌드를 고정하고, macOS 14.2 환경에서 `@rpath/libswiftCompatibilitySpan.dylib` 및 `default.metallib` 로드를 확인한다.
3. **추가 정확도·성능 표본 (C/D2):** 35초 초과 청크 분할, `language="auto"`, 0.2~1초 짧은 맞장구, 실제 회의 사본(별도 로컬), M1 16 GB 실기기 반복 측정과 `Memory.cacheLimit` 튜닝.
4. **제품 경로 연결 (D2~D5):** `src/bridge.ts` 협상·PCM 파이프·2회 연속 실패 시 Python 폴백(D2), Swift 마이크 캡처·WAV 저장·트랜잭션 복구(D3), Python 없는 Mac E2E 및 `dictionary.request`/구형 WAV 경계 확인(D4), Developer ID 서명·공증·`spctl` 검증(D5).

## 9. D2 슬림화 실측 (2026-12-18)

`Neywa-Labs/mlx-audio-swift` 패키지 전체 대신 `CohereTranscribe2` 6개 파일과 최소 지원 파일(`Tokenizer.swift`, `ModelConfiguration.swift`, `Sampling.swift`, `KaiserResampling.swift`, `Support.swift`)만 `native/cohere-poc/Sources/CohereTranscribe2/`에 분리·벤더링하고 `fromPretrained`·`HuggingFace`·`MLXAudioCore` import를 제거했다(`native/cohere-poc/THIRD-PARTY-NOTICES.md`, `LICENSE-mlx-audio-swift.txt` 추가). WAV 읽기는 순수 Foundation 구현으로 대체했다.

- **제거된 의존성:** `mlx-audio-swift`(미사용 29개 STT 모델·`MLXAudioCodecs`·`MLXAudioVAD`), `facebook/zstd`, 및 동적 링크 12개(`AVFAudio`, `CoreML`, `Combine`, `libz.1`, `libswiftAVFoundation`, `libswiftCoreAudio`, `libswiftCoreImage`, `libswiftCoreMIDI`, `libswiftCoreMedia`, `libswiftQuartzCore`, `libswiftsimd`, `libswiftCoreML` — 총 38개 → 26개).
- **남은 전이 의존성 (한계):** `swift-transformers 1.4.0`의 `Tokenizers` 타깃이 `Hub`(`swift-huggingface` → `EventSource`)에 의존하므로 `otool -L`에 `Network.framework` 링크가 여전히 남는다(코드에서 네트워크/다운로드 API는 호출하지 않으며 `LanguageModelConfigurationFromHub(modelFolder:)` 로컬 경로만 사용). `Network.framework` 링크까지 완전히 제거하려면 `Tokenizers`와 `Hub`가 분리된 `swift-transformers` 버전이나 `Precompiled` charsmap을 포함한 자체 BPE 토크나이저가 필요하다.
- **크기 변화 (모델 2.4G 제외):**
  - 미스트립 바이너리: `52.7 MiB` (55,256,584 B) → **`39.6 MiB`** (41,510,792 B, -24.9%)
  - `strip -x` 바이너리: `30.0 MiB` (31,481,408 B) → **`22.4 MiB`** (23,481,504 B, -25.4%)
  - `mlx.metallib` 포함 비압축: `176.0 MiB` → **`168.4 MiB`** (P1 858M 대비 **-80.4%**, `.venv` 557M 대비 **-69.8%**)
  - 통합 ZIP: `46.4 MiB` (48,673,265 B) → **`43.5 MiB`** (45,634,345 B)
- **정확도·속도 재측정 (동일 WAV 3종 × 3회, `clean`, `word_timestamps=True`):**
  - 텍스트 3/3 완전 일치(편집 거리 0), 단어 경계 85/85 완전 일치(평균·최대 **0.00 ms**).
  - 추론 중앙값(Py / Slim Sw): `ko_short` 313.0 / **275.0 ms**, `ko_long` 1,039.8 / **1,015.5 ms** (27.7x RT), `en_short` 291.4 / **246.0 ms** — 3개 모두 Python보다 빠름.
  - `--host` 실추론 테스트 통과(`finalWords=14`, `cursorFrame=112717`, `closed=true`, 종료 코드 0).

