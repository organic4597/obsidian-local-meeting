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

## 배포 패키지 빌드 및 검증

```sh
npm run package:distribution
sh "dist/distribution/companion/Install Local Meeting Support.command" --dry-run
```

생성 결과물 (`dist/distribution/`):
- `community/`: `main.js`, `manifest.json`, `styles.css` (Obsidian 커뮤니티 스토어 & BRAT 규격)
- `local-meeting-support-<version>-macos-arm64.zip`: 체크섬 검증(`BUNDLE-SHA256SUMS.txt`, `SUPPORT-SHA256SUMS.txt`)과 `uv` 바이너리가 포함된 사용자 실행용 동반 설치기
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
- `<X.Y.Z>` 태그(Obsidian 커뮤니티 스토어 규격에 따라 `v` 접두사 없이 `manifest.json` 버전과 동일, 예: `0.18.2`) 푸시 시 `.github/workflows/release.yml`이 버전 일치(`manifest.json`, `package.json`, `versions.json`)를 자동 검증한 뒤 GitHub Release를 발행합니다.
  - 선택적으로 저장소 Secrets에 Apple Developer 서명 자격정보(`APPLE_SIGNING_IDENTITY` 등)를 등록하면 Developer ID 서명 단계가 활성화됩니다. Secrets가 없으면 ad-hoc 서명을 사용합니다.
  - 현재 워크플로에는 `notarytool`·스테이플링·`spctl --assess`가 없습니다. 따라서 Apple 공증과 Gatekeeper 경고 제거는 아직 완료되지 않았으며, 설치 문서의 우클릭→열기 안내가 계속 필요합니다.

자세한 브랜치 규칙은 [docs/BRANCHING.ko.md](BRANCHING.ko.md)를, 아키텍처·검증 기록은 [docs/STATUS.ko.md](STATUS.ko.md)와 [docs/plans/](plans/)를 참고하세요.
