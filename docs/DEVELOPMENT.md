# 개발자 가이드 (Development Guide)

일반 사용자의 설치 방법은 [README.md](../README.md) 및 [설치 가이드](INSTALL.ko.md)를 참고하세요. 이 문서는 소스 코드 빌드, 테스트, 정확도 평가, 배포 패키징을 다루는 개발자용 안내입니다.

## 개발 환경 요구 사양

- Apple Silicon Mac (macOS 15+)
- Node.js 22+
- Python 3.11+
- Swift 컴파일러 (`xcode-select --install`)

## 로컬 빌드 및 전체 검증

```sh
npm ci
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install --only-binary :all: numpy scipy
npm run lint:community
npm run check
```

- `npm run build`: TypeScript 타입 검사(`tsc --noEmit`), Swift 네이티브 도우미(`scripts/build_native.sh`), `esbuild` 번들링(`dist/`)을 수행합니다.
- `npm test`: `tsx --test tests/*.test.ts`로 TypeScript 단위/계약 테스트를 실행합니다.
- `npm run test:worker`: `.venv/bin/python -m unittest discover -s tests -p 'test_*.py'`로 모델이 필요 없는 Python 워커·설치기·IPC 계약 테스트를 실행합니다.
- `npm run lint:community`: `eslint-plugin-obsidianmd` 규칙으로 커뮤니티 스토어 정책 위반을 검사합니다.

전체 워커 런타임을 로컬 개발 환경에서 직접 실행하려면 두 가상환경을 분리해 구성합니다.
- ASR 환경 (`Cohere Transcribe 2` 기본): `worker/requirements.txt` + 고정 커밋 `mlx-audio` (`scripts/fetch_mlx_audio_wheel.py` 참조), 모델 `mlx-community/cohere-transcribe-2.0-8bit`
- Community-1 화자 구분 환경 (선택 — 화자 구분 Off 모드에서는 불필요): `worker/requirements-community.txt`

자세한 경로 탐색 규칙은 [docs/LOCAL-RUNTIME.ko.md](LOCAL-RUNTIME.ko.md)를 참고하세요.

## 소스 분리 캡처·화자 분석 계약

시스템/앱 녹음은 기존 16kHz 모노 `recording.wav`와 `queue/audio-*.pcm` 믹스를 계속 만들어 ASR·재생·복구를 유지하면서, 세션 폴더에 소스 사이드카를 추가합니다.

```text
{session}/
├── recording.wav              # 기존 모노 믹스 (ASR·재생·복구)
├── queue/audio-*.pcm          # 기존 모노 믹스 큐
├── sources.json               # schemaVersion:1, sampleRate:16000, channels, complete, frames, createdAt
└── sources/
    ├── microphone.wav         # 16kHz mono PCM16
    └── system.wav             # 16kHz mono PCM16
```

- `worker/system_capture.py`는 48kHz `[mic, system]` 입력을 채널별 독립 필터 상태로 다운샘플해 믹스·마이크·시스템 WAV의 샘플 수를 맞추고 `worker/source_audio.py`로 사이드카를 기록합니다. 소스 쓰기 실패는 녹음 실패로 전파합니다.
- `worker/community_diarize.py`는 `sources.json`과 두 WAV가 유효하면 모델을 한 번 로드해 마이크(`local_*`, `speakerCount`/`speakerCountMode`)와 시스템(`remote_*`, `remoteSpeakerCount`/`remoteSpeakerCountMode`)을 순차 분석해 하나의 `speaker_refinement`로 병합합니다. `pipeline.json`에는 `sourceSeparated`, `remoteSpeakerCount`, `remoteSpeakerCountMode`가 저장됩니다.
- `worker/community_pipeline.py`의 `source_stage_inputs()`는 두 소스 digest와 원격 인원 옵션을 후처리 단계 지문에 포함하고, 소스가 없으면 믹스 자동 추정 폴백(`sourceFallback: mixed-auto`)을 기록합니다.
- `worker/text_worker.py`는 `sourceSeparated` 세션에서 실시간 잠정 화자 라벨을 끄고 고스트 전사는 유지합니다.
- `native/SystemAudioBridge.swift`는 `--list`로 앱 그룹(아이콘·창 메타데이터)을 반환합니다. 캡처용 PID는 내부 JSON에만 포함하고 UI에는 노출하지 않으며, `--pids`/`--watch-app-pid`로 다중 PID 앱 캡처와 상위 앱 종료 감시를 지원합니다. 기존 `--pid`는 호환 유지합니다.


## 다국어 로케일과 영어 처리 경로

- `locales/<code>.json`: 런타임 언어 자동 발견의 단일 원본입니다. `locale`, `label`, `asr`, `messages`, `worker`, `installer`, `native`를 담고, 플러그인은 플러그인 폴더 `locales/` → 지원 패키지 `locales/` 순으로 읽습니다. 새 언어는 파일을 추가하고 재로드하면 선택할 수 있습니다. 자세한 형식은 [docs/locales.md](locales.md)를 참고하세요.
- `src/i18n.ts`: `Locale` 문자열, `configureLocales()`/`availableLocales()`/`hasLocale()`/`t()`/`tf()`/`tLocale()`. 기본 `ko`와 번들 `en`은 항상 사용 가능하고, 설정 `locale`은 UI·명령·알림·노트·AI 입력에 공통 적용됩니다.
- `src/support-files.ts`: 로케일 워커·native 파일은 하나의 호환 지원 트리에서만 해석합니다. `worker/i18n.py`, `worker/locales/en.json`, `locales/en.json`이 없는 이전 지원 패키지만 있으면 설치 안내를 표시해 이전 워커와 새 로케일 파일이 섞이지 않게 합니다.
- `src/asr-bundle.ts`: 설치 영수증(`installation.json`)과 지원 파일·런타임 상태를 결합해 ASR·화자 분석 번들을 `missing`·`outdated`·`incompatible`·`installed`·`unknown`으로 판정합니다. 릴리스 매니페스트는 주입된 전송으로만 조회하고 실패·지연은 로컬 상태와 녹음을 막지 않습니다.
- `src/ai-presets.ts`·`src/ai-skills.ts`: 로케일별 내장 프리셋/스킬 팩토리. 사용자가 수정한 프리셋과 사용자 정의 프리셋은 보존하고, 수정하지 않은 내장 프리셋만 전환합니다.
- `worker/i18n.py`·`worker/locales/en.json`: 워커 사용자 메시지 카탈로그. 새 세션은 `pipeline.json.language`에 로케일을 기록하고 `WorkerBridge`가 `--language`와 `--locale-dir`로 전달합니다. 언어가 없는 기존 세션은 `ko`로 처리합니다. 지원 패키지의 `support/locales`도 검색합니다.
- `native/SystemAudioBridge.swift`·`native/CalendarBridge.swift`: `--language` 또는 요청 JSON `language`로 오류를 선택합니다. `calendar-bridge-en`과 `en.lproj`/`ko.lproj` 권한 리소스를 빌드합니다.
- `installer/i18n.py`·`installer/locales/en.json`: `LOCAL_MEETING_LANG` 또는 시스템 로케일로 설치기 언어를 선택합니다. 번들 루트 `locales/`와 `support/locales`의 locale 파일도 읽습니다.
- 새 언어는 `locales/<code>.json` 하나를 추가하는 방식으로 확장합니다. 플러그인 폴더에 넣으면 재빌드 없이 선택할 수 있고, 저장소에 커밋하면 `npm run build:locales`가 검증 후 지원 패키지에 포함합니다. 카탈로그 키 누락과 플레이스홀더 불일치는 테스트에서 실패합니다.

## 배포 패키지 빌드 및 검증

```sh
npm run package:distribution
sh "dist/distribution/companion/Install Local Meeting Support.command" --dry-run
```

생성 결과물 (`dist/distribution/`):
- `community/`: `main.js`, `manifest.json`, `styles.css` (Obsidian 커뮤니티 스토어 & BRAT 규격)
- `local-meeting-support-<version>-macos-arm64.zip`: 체크섬 검증(`BUNDLE-SHA256SUMS.txt`, `SUPPORT-SHA256SUMS.txt`)과 `uv` 바이너리가 포함된 사용자 실행용 동반 설치기
- `asr-diarization-bundle.json`: 플러그인이 읽는 ASR·화자 분석 번들 매니페스트. 번들/플러그인 버전, 아카이브 크기·SHA-256, 설치 위치, 모델 리비전을 담습니다. 모델 가중치는 포함하지 않습니다.
- `SHA256SUMS.txt`: 배포 자산 체크섬 목록

> **중요**: 플러그인(`src/`)은 절대로 Python/패키지/모델을 자동 다운로드하거나 동반 설치기를 직접 실행해서는 안 됩니다 (Obsidian Community Developer Policy 준수).

## 구형 Qwen3-ASR 수동 양자화 (레거시 참고)

기본 엔진인 `mlx-community/cohere-transcribe-2.0-8bit`는 사전 양자화된 MLX 가중치를 직접 사용하므로 별도 변환이 필요 없습니다. 구형 `TeamUNIVA/qwen3_asr_1.7b_ko` 체크포인트를 수동 변환해야 할 때만 아래 명령을 사용합니다.

```sh
.venv/bin/python scripts/prepare_model.py --source /path/to/original --output /path/to/korean-q8 --bits 8
.venv/bin/python scripts/prepare_model.py --source /path/to/original --output /path/to/korean-mixed4 --bits 4
```

혼합 4비트는 인코더 8비트·디코더 4비트 구성입니다. M4 실측 수치는 [docs/BENCHMARKS.ko.md](BENCHMARKS.ko.md)를 참고하세요.

## 전사·화자 정확도 평가

검토 화면에서 내보낸 정답 양식의 `referenceText`와 `referenceSpeakers`를 원음으로 확인해 채운 뒤 평가 스크립트를 실행합니다.

```sh
.venv/bin/python scripts/evaluate_quality.py \
  --reference reference.json \
  --hypothesis transcript.json \
  --output score.json
```

- `CER`: 최종 표시 텍스트 기준 문자 오류율
- `recognitionCER`: 인식 원문 기준 문자 오류율
- `diarization`: 전사 구간의 화자 귀속 점수 (원시 DER와 구분)

## 브랜치 및 릴리즈 운영

- `main`: 정식 배포 기준 브랜치 (PR 및 CI 통과 필수)
- `develop`: 개발 통합 브랜치
- `release/<버전>`: 릴리즈 준비 브랜치
- `<X.Y.Z>` 태그(Obsidian 커뮤니티 스토어 규격에 따라 `v` 접두사 없이 `manifest.json` 버전과 동일, 예: `0.22.0`) 푸시 시 `.github/workflows/release.yml`이 버전 일치(`manifest.json`, `package.json`, `versions.json`)를 자동 검증한 뒤 GitHub Release를 발행합니다.
  - 선택적으로 저장소 Secrets에 Apple Developer 서명 자격정보(`APPLE_SIGNING_IDENTITY` 등)를 등록하면 Developer ID 서명 단계가 활성화됩니다. Secrets가 없으면 ad-hoc 서명을 사용합니다.
  - 현재 워크플로에는 `notarytool`·스테이플링·`spctl --assess`가 없습니다. 따라서 Apple 공증과 Gatekeeper 경고 제거는 아직 완료되지 않았으며, 설치 문서의 우클릭→열기 안내가 계속 필요합니다.

자세한 브랜치 규칙은 [docs/BRANCHING.ko.md](BRANCHING.ko.md)를, 아키텍처·검증 기록은 [docs/STATUS.ko.md](STATUS.ko.md)와 [docs/plans/](plans/)를 참고하세요.
