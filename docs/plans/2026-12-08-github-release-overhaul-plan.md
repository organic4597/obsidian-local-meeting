# GitHub 페이지 · 비개발자 배포 · 저장소 룰셋 개편 계획서

> 작성일: 2026-12-08 · 대상 저장소: `organic4597/obsidian-local-meeting` (`PUBLIC`, 기본 브랜치 `main`)  
> 확정 옵션: 동반 설치기 **안 2(`.command` 안내·UX 고도화)** · 코드 서명 **ad-hoc (추후 Secrets 자동 활성화 구조)** · GitHub 룰셋 **솔로 메인테이너 친화(Admin 우회 허용)**

---

## 1. 개편 목표

1. **비개발자 친화 GitHub 첫 화면**: 개발자 빌드 명령·구버전 베타 이력 나열을 걷어내고, 3단계 설치·핵심 기능·요구 사양·프라이버시·FAQ 중심으로 재구성한다.
2. **설치 장벽 최소화 (Obsidian 정책 100% 준수)**:
   - 플러그인 본체: GitHub Release에 `main.js`, `manifest.json`, `styles.css` 3파일을 자동 첨부해 **커뮤니티 스토어 규격 충족 + 승인 전 BRAT 1클릭 설치**를 지원한다.
   - 동반 엔진 설치기: 기존 `.command` + `setup_runtime.py`에 단계별 한국어 안내, Community-1 약관·HF 토큰 발급 페이지 열기 안내, 숨김 입력 주의 문구, Gatekeeper 1회 허용 가이드, 완료 후 창 유지 처리를 보강한다.
3. **정식 오픈소스 저장소 규격 & 안전장치**: 릴리즈 자동화 워크플로, 이슈/PR 템플릿, `CODEOWNERS`, `CONTRIBUTING.md`, `SECURITY.md`, GitHub Repository Rulesets(`main` 보호 + `v*` 태그 보호) 및 저장소 Topics를 정비한다.

---

## 2. 단계별 작업 상세

### Stage 1. 동반 설치기 UX 개선 (안 2) & 테스트 유지
- **대상 파일**: `installer/Install Local Meeting Support.command`, `installer/setup_runtime.py`, `tests/test_runtime_installer.py`
- **변경 내용**:
  - `Install Local Meeting Support.command`:
    - 대화형 실행 시 환영 배너·예상 디스크(~6GB)·소요 시간·재실행 이어받기 안내 출력(`--dry-run`, `--non-interactive`에는 무영향).
    - 실행 종료 시(성공/실패 모두) 더블클릭으로 열린 터미널 창이 결과를 읽기 전에 닫히지 않도록 대화형 종료 안내 추가(`--dry-run`, `--non-interactive` 제외).
  - `installer/setup_runtime.py`:
    - Community-1 게이트 모델 접근 오류(401/403) 시 ① 모델 약관 페이지(`https://huggingface.co/pyannote/speaker-diarization-community-1`), ② 토큰 생성 페이지(`https://huggingface.co/settings/tokens`) 주소를 명확히 출력하고, macOS 대화형 실행 시 브라우저로 바로 열지(`y/N`) 선택 제공.
    - `huggingface_hub.login` 직전 **"토큰 붙여넣기 시 보안상 화면에 글자가 보이지 않아도 정상 입력됩니다 → Enter"** 안내 문구 출력.
    - 완료 시 Obsidian 설정 → `자동으로 다시 연결` 클릭 절차와 다음 단계 안내 출력.
- **검증**: `tests/test_runtime_installer.py` + `tests/test_distribution.py` + `--dry-run` 100% 통과.

### Stage 2. GitHub 페이지 및 문서 전면 개편
- **`README.md` 전면 재작성 (일반 사용자 랜딩 페이지)**:
  - 상단 배지(CI, Latest Release, License MIT, macOS 15+ Apple Silicon) + 영문 전환 링크(`README.en.md`).
  - 핵심 강점 4가지(완전 로컬 녹음·STT·화자 구분 / 연속 녹음 + 백그라운드 후처리 / 필기 보호 + 문장 클릭 녹음 재생 / 선택적 AI 정리·Mac 캘린더) + Mermaid 작동 흐름도.
  - **비개발자 3단계 빠른 시작**:
    1. Obsidian 플러그인 설치 (커뮤니티 스토어 또는 BRAT 1클릭 — 수동 숨김 폴더 복사 불필요)
    2. GitHub Releases에서 동반 설치 패키지 다운로드 → `Install Local Meeting Support.command` 우클릭→열기
    3. Obsidian 설정 → Local Meeting → **자동으로 다시 연결** 클릭
  - 요구 사양(Apple Silicon, macOS 15+, 16GB/24GB+ 메모리별 연속 녹음 동작 안내, 디스크 ~6GB) · 프라이버시/권한 요약 표 · FAQ(Gatekeeper, HF 토큰, 단축키 직접 지정 안내 — 제거된 구 기본 단축키 표 삭제).
- **`README.en.md` 신설**: Obsidian 커뮤니티 스토어 심사 및 해외 사용자용 영문 안내(설치, 외부 런타임·모델 라이선스, 프라이버시/네트워크 고지 포함).
- **`docs/INSTALL.ko.md` 전면 최신화**: 구버전 수동 venv 안내 제거, 실제 5단계 자동 설치기 + BRAT 설치 + Gatekeeper 1회 허용 + HF 토큰 발급 + 문제 해결 절차로 개편.
- **`docs/DEVELOPMENT.md` 신설**: 기존 `README.md`에서 분리한 개발자 빌드·테스트·평가(`evaluate_quality.py`)·수동 모델 변환(`prepare_model.py`)·브랜치 운영 안내.
- **커뮤니티 거버넌스 파일 추가**:
  - `.github/ISSUE_TEMPLATE/bug_report.yml`
  - `.github/ISSUE_TEMPLATE/feature_request.yml`
  - `.github/ISSUE_TEMPLATE/config.yml`
  - `.github/PULL_REQUEST_TEMPLATE.md`
  - `.github/CODEOWNERS`
  - `CONTRIBUTING.md`, `SECURITY.md`

### Stage 3. 릴리즈 자동화 워크플로 (`.github/workflows/release.yml`)
- **트리거**: `v*.*.*` 태그 푸시 또는 `workflow_dispatch`.
- **동작 (`macos-15` arm64)**:
  1. 태그 버전(`vX.Y.Z`)과 `manifest.json` / `package.json` 버전 일치 검증.
  2. `npm ci` → `lint:community` → `build` → `test` → 경량 Python `test:worker`.
  3. **선택적 Apple 서명·공증 훅**: `APPLE_SIGNING_IDENTITY` Secret이 설정되어 있으면 Developer ID 서명·공증 단계 실행, 미설정 시 ad-hoc 서명 유지(실패 없이 동작).
  4. `npm run package:distribution` + `Install Local Meeting Support.command --dry-run`.
  5. GitHub Release 발행:
     - 첨부 자산: `main.js`, `manifest.json`, `styles.css`, `local-meeting-support-<ver>-macos-arm64.zip`, `SHA256SUMS.txt`
     - 비개발자용 3단계 설치·Gatekeeper 안내 릴리즈 본문 자동 생성.

### Stage 4. GitHub 저장소 룰셋 & 메타데이터 적용 (`gh api`)
- **Ruleset 1 — `Protect main branch`**:
  - Target: `~DEFAULT_BRANCH` (`main`)
  - Rules: `deletion` 차단, `non_fast_forward` 차단, `pull_request`(PR 경유 병합, 솔로 메인테이너용 승인 0명), `required_status_checks`(`Build, Lint, Test & Package (macOS arm64)`)
  - Bypass: `RepositoryAdmin` (`always`)
- **Ruleset 2 — `Protect release tags`**:
  - Target: `refs/tags/v*`
  - Rules: `deletion` 차단, `non_fast_forward` 차단
  - Bypass: `RepositoryAdmin` (`always`)
- **저장소 메타데이터**:
  - Topics 설정: `obsidian`, `obsidian-plugin`, `apple-silicon`, `mlx`, `korean`, `speech-to-text`, `speaker-diarization`, `meeting-notes`, `local-ai`, `macos`

---

## 3. 완료 기준 (DoD)
- `npm run lint:community` 0 오류/0 경고 + `npm run check` 전체 통과 + `npm run package:distribution` & `--dry-run` 통과
- `.github/workflows/release.yml` 및 이슈 템플릿 YAML 구문 검증 통과
- GitHub API로 `main`·`v*` 2개 Ruleset 등록 및 저장소 Topics 반영 확인 (`gh api repos/organic4597/obsidian-local-meeting/rulesets`)
- 변경분 분리 커밋 완료 (원격 푸시는 사용자 승인 시 수행)
