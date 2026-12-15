# 한국어/영어 전환 및 다국어 기반 설계

작성일: 2026-12-16
상태: 구현 승인됨
대상: Obsidian Desktop 플러그인, 로컬 Python 워커, macOS native helper, 지원 패키지 설치기

## 1. intent and why

현재 플러그인은 설정·회의 UI·알림·AI 정리·노트·워커 오류가 한국어에 고정돼 있다. 영어권 사용자가 한국어를 거치지 않고 설치·녹음·전사·AI 정리·검토를 영어로 완료할 수 있어야 한다. 단순한 화면 번역이 아니라 영어 음성 인식, 영어 문맥 처리, 영어 요약 결과까지 실제로 동작해야 한다.

이번 작업은 한국어와 영어를 제공하되, 이후 일본어·중국어 등 로케일을 추가할 때 코드 구조를 바꾸지 않도록 번역 카탈로그와 로케일 전달 경로를 일반화한다.

## 2. goals

1. 설정 맨 위에 `언어 / Language` 항목을 두고 한국어와 English를 전환한다.
2. 언어 변경은 즉시 설정·회의 UI·알림·명령 이름·검토 화면에 반영하고 저장한다.
3. 새 회의의 음성 인식 언어를 선택 로케일에 맞춘다. 영어 모드에서는 영어 ASR을 사용한다.
4. AI 요약·프리셋 자동 선택·로컬 LLM·노트 출력·화자 기본 이름을 영어로 생성한다.
5. 내장 AI 프리셋과 스킬은 로케일별 버전을 제공한다. 사용자가 수정한 프리셋과 사용자 노트·전사·화자 이름은 번역하거나 덮어쓰지 않는다.
6. Python 워커와 native helper의 사용자 노출 오류·상태·권한 안내를 영어로 제공한다.
7. 지원 패키지 설치기도 영어 사용자가 이해할 수 있게 한다.
8. 로케일 코드, 번역 카탈로그, 워커 언어 전달, AI 프롬프트를 분리해 새 언어를 추가할 수 있게 한다.

## 3. non-goals

- 이번 릴리스에서 한국어·영어 외 제3언어를 실제 제공하지 않는다.
- 사용자가 작성한 노트, 전사 원문, 사용자 정의 프리셋, 기존 회의 데이터를 자동 번역하지 않는다.
- 기존 회의의 날짜 폴더·시간대·노트 형식을 소급 변경하지 않는다. `Asia/Seoul` 기준은 호환성을 위해 유지한다.
- 브라우저 확장이나 새로운 AI 제공자를 추가하지 않는다.
- 실제 GUI·권한·앱별 녹음·장시간 E2E를 자동 테스트로 대체하지 않는다.

## 4. anti-goals

- 영어 모드에서 한국어 UI·프롬프트·기본 노트 문구가 섞여 나오면 안 된다.
- 언어 전환이 사용자 정의 프리셋이나 기존 노트를 덮어쓰면 안 된다.
- 한국어 기본 동작과 기존 테스트를 깨면 안 된다.
- 로케일을 UI에만 적용하고 ASR·AI 문맥 처리는 한국어로 남기면 안 된다.
- 번역 키 누락을 조용히 한국어 문자열로 숨기면 안 된다. 테스트로 키 parity를 검증한다.

## 5. constraints

- 현재 `src/`의 사용자 노출 문자열은 한국어로 직접 박혀 있다.
- `DEFAULT_AI_PRESETS`와 `AI_SKILLS`는 한국어 내용을 포함하며 `normalizeAIPresets()`가 저장 설정을 정규화한다.
- 워커는 `WorkerBridge`가 `worker/main.py`를 별도 프로세스로 실행하고 `pipeline.json`에 세션 설정을 저장한다.
- ASR 백엔드는 `ko`/`en`과 `Korean`/`English`를 모두 받을 수 있다. 현재 호출부는 한국어로 고정돼 있다.
- native helper는 별도 실행 파일이며 권한 문구는 `Info.plist`/`AudioInfo.plist`에 있다.
- 기존 사용자의 저장 설정에는 로케일이 없으므로 한국어로 마이그레이션해야 한다.

## 6. approaches considered

### A. 언어별 브랜치·배포본 분리

구현은 단순하지만 두 버전을 각각 유지보수해야 하고 사용자가 설정에서 즉시 전환할 수 없다. 기각.

### B. UI만 번역하고 AI·ASR은 한국어 유지

작업량은 작지만 영어 음성 인식과 영어 문맥 처리가 되지 않아 요구사항을 충족하지 못한다. 기각.

### C. 통합 로케일 런타임 + 로케일별 AI/ASR 리소스

`locale` 하나를 설정·UI·ASR·AI·노트·워커에 전달한다. 번역 카탈로그와 내장 프리셋을 로케일별로 분리하고, 사용자 콘텐츠는 보존한다. 한 번의 전환으로 실제 영어 동작이 가능하고 새 언어 추가도 카탈로그 추가로 확장할 수 있어 선택.

## 7. chosen design

### 7.1 locale core

- `src/i18n.ts`를 추가한다.
- `Locale='ko'|'en'`, `DEFAULT_LOCALE='ko'`, `SUPPORTED_LOCALES`를 정의한다.
- `ko`/`en` 카탈로그는 같은 키 집합을 가지며 `t(key, vars)`가 활성 로케일 문자열을 반환한다.
- `setLocale()`, `getLocale()`, `localeLabel()`을 제공한다.
- 설정에 `locale: Locale`을 추가하고 `onload`에서 저장값을 검증·적용한다. 누락·손상 값은 `ko`로 처리한다.
- 설정 변경 시 `setLocale()` → `saveData()` → 설정 탭과 회의 뷰 재렌더 순서로 즉시 반영한다.

### 7.2 UI and notes

- 설정·모달·명령·알림·회의 뷰·검토·캘린더·음성 프로필·후처리 상태의 사용자 노출 문자열을 `t()`로 교체한다.
- `meetingNoteHeader`, `speakerName`, `segmentText`, `summaryMarkdown` 등 노트 생성 함수는 로케일 인자를 받는다. 기본값은 `ko`로 둬 기존 호출과 테스트를 보존한다.
- 새로 만드는 노트만 선택 로케일을 사용한다. 기존 노트와 `meeting.json`의 사용자 문자열은 변경하지 않는다.

### 7.3 AI localization

- 내장 프리셋은 로케일별 팩토리 정의를 가진다. `DEFAULT_AI_PRESETS`는 한국어 호환 별칭으로 유지하고 `defaultAIPresets(locale)`를 추가한다.
- `normalizeAIPresets(raw, locale)`, `resetBuiltInPreset(..., locale)`, `resetAllBuiltInPresets(..., locale)`로 로케일별 내장 프리셋을 제공한다.
- 사용자가 수정하지 않은 내장 프리셋은 언어 전환 시 새 로케일 정의로 교체하되 `enabledForAuto`는 보존한다. 수정한 내장 프리셋과 사용자 정의 프리셋은 그대로 둔다.
- `AI_SKILLS`도 로케일별 이름·설명·지침을 제공한다. 스킬 ID와 저장 형식은 유지한다.
- `SummaryInput`에 `locale`을 포함해 요약 캐시와 AI 출력이 언어별로 분리되게 한다.
- `buildSummaryInstructions`, `routingInstructions`, `buildRoutingExcerpt`, `summaryMarkdown`는 `input.locale`을 사용한다.
- OpenAI와 로컬 LLM이 같은 로케일 지침과 입력을 사용한다.

### 7.4 worker and ASR

- `pipeline.json`에 `language`를 기록하고 `WorkerBridge`에도 `--language`를 전달한다.
- `worker/i18n.py`에 `ko`/`en` 카탈로그와 `t()`를 둔다. 워커의 사용자 노출 상태·오류·단계 메시지를 `t()`로 교체한다.
- `text_worker`, `streaming_phrase`, `retranscribe`, `post_alignment`, `live_speakers`의 ASR 언어 인자를 세션 `language`에서 가져온다.
- `retranscribe.py`, `dictionary.py`처럼 별도 실행되는 워커도 `--language`를 받는다.
- 언어 코드는 `ko`/`en`으로 저장하고 백엔드별 `Korean`/`English` 변환은 `asr_backend`에 맡긴다.

### 7.5 native and installer

- `SystemAudioBridge`와 `CalendarBridge`는 `--language`를 받아 사용자 노출 오류를 선택한다.
- `Info.plist`/`AudioInfo.plist`의 권한 문구는 `en.lproj`/`ko.lproj`의 `InfoPlist.strings`로 지역화하고 빌드 스크립트가 helper app에 복사한다.
- `installer/setup_runtime.py`와 `Install Local Meeting Support.command`는 시스템 로케일 또는 `LOCAL_MEETING_LANG`으로 한국어/영어를 선택한다.

## 8. compatibility and migration

- 기존 설정에 `locale`이 없으면 `ko`를 저장한다.
- 기존 회의·노트·전사·사용자 프리셋은 변경하지 않는다.
- 기존 테스트는 기본 로케일 `ko`로 동작해야 한다.
- 언어 전환은 새 회의와 새 AI 정리에 적용하며, 기존 AI 요약은 `sourceHash`가 달라질 때만 다시 생성하도록 표시한다.
- `versions.json`의 최소 앱 버전은 바꾸지 않는다.

## 9. verification

### automated

- `tests/i18n.test.ts`: 지원 로케일, 키 parity, 변수 치환, 누락 키 검출, 기본 한국어.
- `tests/ai-presets.test.ts`: 로케일별 내장 프리셋, 사용자 수정 보존, `enabledForAuto` 보존, 언어별 해시.
- `tests/ai-summary.test.ts`: 영어 지침·노트 라벨·화자명·로컬 LLM 입력.
- `tests/meeting-files.test.ts`: 영어 노트 헤더와 기존 한국어 테스트.
- `tests/model.test.ts`: 영어 화자 fallback.
- Python: `worker/i18n.py` 키 parity, ASR 언어 전달, 시스템 캡처 언어 독립성.
- `npm run lint:community`, `npm run check`, `npm run package:distribution`, `scripts/build_native.sh`.

### manual / E2E

- 설정에서 English로 전환한 뒤 설정·회의 뷰·명령·알림이 영어로 바뀌는지 확인.
- 영어 음성으로 녹음·전사하고 영어 AI 정리 노트가 생성되는지 확인.
- 한국어로 되돌린 뒤 기존 한국어 회의와 노트가 그대로인지 확인.
- macOS 마이크·시스템 오디오·캘린더 권한 문구가 영어로 표시되는지 확인.
- 영어 지원 패키지 설치기 실행 확인.

## 10. release

- 구현 브랜치: `feature/i18n-multilingual`
- 릴리스 브랜치: `release/0.20.0`
- 버전: `0.20.0`
- 태그: `0.20.0`
- 릴리스 노트에 실제 GUI·권한·앱별 녹음·30–60분 E2E가 아직 수동 검증 필요임을 명시한다.