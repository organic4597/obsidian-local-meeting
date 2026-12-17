# ASR + 화자 분석 번들 설치 감지 설계

기준일: 2026-12-17. 대상 저장소: `organic4597/obsidian-local-meeting`.

## 문제와 목표

사용자는 플러그인만 설치한 뒤 ASR·화자 분석 준비 여부를 알기 어렵고, 동반 설치기를 직접 찾아 실행해야 한다. 설치기가 복잡하게 느껴지는 문제를 해결하되, Obsidian 정책상 플러그인이 설치 코드를 내려받거나 실행해서는 안 된다. 따라서 플러그인은 **설치 상태를 감지하고 설치/업데이트 팝업과 다운로드 링크를 제공**한다.

- 목표: 미설치·구버전·비호환·정상 상태를 구분하고, GitHub Release의 ASR+화자 분석 번들을 안내한다.
- 비목표: 플러그인 자동 설치/업데이트, 모델 가중치 재배포, 회의 중 네트워크 다운로드.
- 제약: ASR 모델은 약 2.39GiB로 GitHub Release 단일 파일 제한(2GiB)을 넘고 Community-1은 게이트 모델이다. 따라서 모델을 릴리스에 묶지 않는다.

## 접근 대안

1. **모델까지 포함한 단일 번들**: 설치는 단순해지지만 GitHub 파일 제한·게이트 모델 재배포·수 GB CI 업로드 문제가 있어 제외.
2. **플러그인 버전을 번들 버전으로 사용**: UI만 바뀌어도 매번 업데이트를 요구하므로 제외.
3. **지원/설치기 아카이브 + 독립 번들 매니페스트(채택)**: 기존 검증된 설치 흐름을 유지하고, 릴리스에 `asr-diarization-bundle.json`을 추가해 번들 버전·아카이브 크기/SHA-256·설치 위치·모델 리비전을 공개한다. 플러그인은 설치 영수증과 로컬 파일 상태로 판정한다.

## 설계

### 번들 버전과 매니페스트

- `installer/recipe.json`에 `bundleVersion`(예: `1.0.0`)을 추가한다. 모델·실행환경 레시피가 바뀔 때만 올린다.
- `scripts/package_distribution.py`가 `asr-diarization-bundle.json`을 만든다.
  - `schemaVersion`, `id: "asr-diarization"`, `version`(bundleVersion), `pluginVersion`
  - `asset`: 기존 `local-meeting-support-<pluginVersion>-macos-arm64.zip`의 이름·바이트 크기·SHA-256·다운로드 URL
  - `installLocation`: `~/Library/Application Support/obsidian-local-meeting/runtime`
  - `models.asr`, `models.diarization`: 저장소와 고정 리비전
- 릴리스 워크플로가 매니페스트를 아카이브와 함께 업로드한다. `releases/latest/download/asr-diarization-bundle.json`은 안정 URL이다.
- 설치기는 기존 `installation.json` 영수증의 `recipe` 안에 `bundleVersion`을 자연히 보존한다. 새 설치는 최상위 `bundleVersion`도 기록한다.

### 플러그인 감지

새 순수 모듈 `src/asr-bundle.ts`:

- `parseBundleManifest(unknown)`: 스키마·HTTPS URL·파일명·크기·SHA-256을 검증한다.
- `readInstalledBundle(home)`: `runtime/installation.json`을 읽고 `bundleVersion`(없으면 `recipe.bundleVersion`)과 플러그인 버전을 반환한다. 손상·누락은 `null`.
- `resolveBundleStatus({pluginVersion,support,runtimeMissing,installed,latest})`:
  - 지원 파일 누락 또는 런타임 누락 → `missing`
  - 지원 파일 구버전 → `outdated`
  - 지원 파일 비호환 → `incompatible`
  - 정상이고 설치 영수증의 번들 버전이 매니페스트와 다름 → `outdated`
  - 정상이고 매니페스트를 가져오지 못함 → `installed` (로컬 상태 우선, 네트워크 오류로 경고하지 않음)
- `fetchBundleManifest(transport,url,timeoutMs)`: 주입된 전송 함수로만 네트워크를 수행하고 실패·비정상 응답은 `null`을 반환한다.

`main.ts`는 Obsidian `requestUrl`을 전송 함수로 주입한다. 레이아웃 준비 후 한 번 검사하고, 조치가 필요하면 설치/업데이트 모달을 띄운다. 같은 상태·버전은 사용자가 닫으면 반복하지 않는다. 모달은 릴리스/설치 안내를 열 뿐 설치기를 실행하지 않는다. 설정의 `음성 처리 엔진` 행도 같은 상태와 링크를 보여준다.

### 오류 처리와 보안

- 매니페스트 조회 실패·지연은 플러그인 로드나 녹음을 막지 않는다.
- 매니페스트의 URL은 `https:`이고 GitHub 릴리스 호스트만 허용한다. 크기·해시는 표시/검증용 메타데이터이며 플러그인이 파일을 내려받지 않는다.
- 토큰·회의 데이터·로컬 경로를 매니페스트나 네트워크 요청에 넣지 않는다.

## 검증

- TypeScript: 미설치·정상·구버전·비호환·영수증 손상·매니페스트 오류·네트워크 실패.
- Python: 패키지 매니페스트의 버전·크기·SHA-256·설치 위치, 설치 영수증 번들 버전.
- 168에서 `npm test`, `npm run lint:community`, `tsc`를 실행하고 macOS CI에서 빌드·패키지·설치기 dry-run을 확인한다.

## 릴리스

- 기능 브랜치 → `develop` PR → `release/0.22.0` → `main` 태그 `0.22.0`.
- 기존 회의·녹음·설정·모델을 변경하지 않는다.