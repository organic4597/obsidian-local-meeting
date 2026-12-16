# 런타임 번역 파일 자동 발견 설계

작성일: 2026-12-16
상태: 승인됨
대상: Obsidian 플러그인, Python 워커, 지원 패키지 설치기

## 1. intent and why

0.20.x는 한국어와 영어를 지원하지만 `Locale='ko'|'en'`, `SUPPORTED_LOCALES`, `src/i18n/en.ts`, 워커·설치기 카탈로그가 코드에 고정돼 있다. 새 언어를 추가하려면 TypeScript/Python/Swift 코드를 고치고 다시 빌드해야 하므로 번역자가 독립적으로 작업하기 어렵다.

번역 파일을 언어별로 한 개씩 추가하면 플러그인이 이를 자동 발견하고 설정의 언어 선택 목록에 표시해야 한다. 공식 릴리스는 검증된 언어 파일을 지원 패키지에 포함하고, 사용자가 추가한 파일도 재빌드 없이 읽을 수 있어야 한다.

## 2. goals

1. 저장소 루트 `locales/`를 단일 번역 원본으로 사용한다. 파일 하나가 언어 하나다.
2. 플러그인은 시작 시 플러그인 폴더와 지원 패키지의 `locales/`를 검색해 언어 선택 목록을 만든다.
3. 언어 파일은 UI·AI·워커·설치기 번역을 함께 담고, 각 계층은 같은 파일을 읽는다.
4. 새 언어는 `en.json`을 복사해 값만 번역한 뒤 `locales/`에 넣고 플러그인을 재로드하면 선택할 수 있다.
5. 기본 `ko`/`en`은 번들에 포함해 BRAT·3파일 설치와 기존 사용자를 보존한다.
6. 누락 키·플레이스홀더 불일치·잘못된 메타데이터는 테스트에서 실패시키고, 런타임에는 영어 → 한국어 순으로 안전하게 대체한다.
7. ASR 언어는 locale 메타데이터의 `asr` 값을 사용하고, 없으면 locale 코드를 전달한다.

## 3. non-goals

- 이번 작업에서 제3언어의 실제 번역을 제공하지 않는다. 테스트용 fixture와 `en.json` 마이그레이션만 포함한다.
- macOS TCC 권한 문구를 런타임에 바꾸지 않는다. 권한 `lproj`는 빌드 시 생성한다.
- 기존 사용자 노트·전사·프리셋·회의 데이터를 번역하거나 다시 쓰지 않는다.
- 번역 품질을 자동으로 보장하지 않는다. 카탈로그 검증은 누락·형식·플레이스홀더를 다룬다.

## 4. anti-goals

- 언어 파일을 추가했는데 선택 목록에 나타나지 않으면 안 된다.
- 번역 파일 하나가 손상돼도 플러그인 전체가 로드되지 않으면 안 된다.
- 기존 `ko`/`en` 동작과 테스트가 깨지면 안 된다.
- 이전 지원 패키지의 워커와 새 로케일 파일을 섞어 실행하면 안 된다.
- 번역 키가 없다고 조용히 한국어 UI로 남으면 안 된다. 영어 대체와 테스트 검출을 우선한다.

## 5. constraints

- `src/i18n/en.ts`에는 1,500개가 넘는 영어 UI 카탈로그가 있고, `worker/locales/en.json`과 `installer/locales/en.json`은 별도다.
- Obsidian 커뮤니티/BRAT 3파일 설치에는 `locales/` 폴더가 포함되지 않을 수 있다.
- 워커는 별도 프로세스이며 `pipeline.json.language`와 `--language`를 받는다.
- `supportFile()`은 하나의 호환 지원 트리만 선택하므로 지원 패키지의 로케일도 같은 트리에서 해석해야 한다.
- Swift helper의 권한 문자열은 번들 리소스이고, 사용자 노출 런타임 문자열은 코드에 있다.

## 6. approaches considered

### A. 빌드 시 TypeScript/Python 모듈 생성

`locales/*.json`을 읽어 `src/i18n/*.ts`, `worker/locales/*.json`, `installer/locales/*.json`을 생성한다. 구현은 단순하지만 사용자가 파일을 넣어도 재빌드가 필요해 요구사항의 핵심인 런타임 확장을 충족하지 못한다.

### B. 계층별 런타임 폴더

UI·워커·설치기가 각자 폴더를 검색한다. 기존 구조 변경은 작지만 번역자가 같은 언어를 세 파일로 관리해야 하고 선택 목록의 기준이 모호해진다.

### C. 단일 런타임 로케일 파일 + 기본 번들 (선택)

`locales/<code>.json` 하나에 메타데이터와 계층별 메시지를 담는다. 플러그인·워커·설치기가 같은 파일을 읽고, 빌드 시 검증·복사한다. 번역 편의성과 배포 안정성이 가장 좋고, 3파일 설치도 기본 `ko`/`en` 번들로 보존된다.

## 7. chosen design

### 7.1 locale file

```json
{
  "locale": "ja",
  "label": "日本語",
  "asr": {"code": "ja", "name": "Japanese"},
  "messages": {"회의가 없습니다.": "会議が読み込まれていません。"},
  "worker": {"...": "..."},
  "installer": {"...": "..."},
  "native": {"...": "..."}
}
```

- `locale`: BCP-47 형식의 안전한 코드(`^[A-Za-z0-9-]{2,35}$`).
- `label`: 언어 선택에 표시할 자체 언어명.
- `asr`: 선택. `code`는 ASR 코드, `name`은 스트리밍/정렬 API용 이름. 없으면 `locale` 사용.
- `messages`: 플러그인 UI·AI·노트의 소스 문자열 키.
- `worker`, `installer`, `native`: 해당 계층의 소스 문자열 키. 없으면 `messages`를 사용.
- `ko`는 소스 언어이므로 `messages`가 없어도 된다.

### 7.2 plugin loader

`src/i18n.ts`는 다음을 제공한다.

- `configureLocales(directories:string[])`: 허용된 디렉터리의 `*.json`을 동기 로드.
- `availableLocales()`: `{id,label,source:'builtin'|'file'}` 목록.
- `getLocale()`, `setLocale(locale)`, `hasLocale(locale)`, `localeLabel(locale)`.
- `t`, `tf`, `tLocale`는 활성/명시 로케일의 카탈로그를 사용.
- `Locale`은 문자열 타입으로 일반화하고 런타임 검증으로 제한.
- `locale` 파일은 플러그인 폴더 `locales/`를 먼저, 지원 패키지 `support/locales/`를 다음으로 읽는다. 같은 locale은 앞선 파일이 우선한다.
- 기본 `ko`와 번들 `en`은 항상 존재한다. 손상 파일·중복 locale·잘못된 코드는 무시하고 로그 가능 상태로 남긴다.

`main.ts`는 `onload`에서 `configureLocales()`를 호출한 뒤 저장된 `settings.locale`을 검증한다. `settings.locale`이 사라진 파일이면 `ko`로 대체하고 저장한다. `MeetingSettings`는 `availableLocales()`로 드롭다운을 만든다.

### 7.3 AI presets and skills

- `defaultAIPresets(locale)`, `localizeBuiltInPresets`, `normalizeAIPresets`는 `availableLocales()`의 모든 locale을 인식한다.
- 사용자 수정 프리셋과 사용자 정의 프리셋은 계속 보존한다.
- `aiSkills(locale)`는 `en`의 전용 문구를 유지하고, 다른 locale은 `tLocale`로 카탈로그를 사용한다.
- 날짜·시간 포맷은 `Intl` locale로 `locale`을 직접 사용하고 `ko`만 `ko-KR`로 매핑한다.

### 7.4 worker and ASR

- `worker/i18n.py`는 `worker/locales`, `support/locales`, `--locale-dir`/`LOCAL_MEETING_LOCALE_DIR`을 검색한다.
- `set_language`는 발견된 파일과 `asr` 메타데이터를 사용하고, 알 수 없는 코드는 `ko`로 대체한다.
- `language_name()`은 `asr.name`, 배치 전사는 `asr.code`를 사용한다.
- `WorkerBridge`는 `--locale-dir <플러그인 locales>`를 전달한다.
- `pipeline.json.language`가 없는 기존 세션은 계속 `ko`를 사용한다.
- 지원 패키지에는 `support/locales/`를 포함하고, `supportSetComplete`의 호환 마커에 `support/locales/en.json`을 추가한다.

### 7.5 installer

- `installer/i18n.py`는 번들 루트 `locales/`와 기존 `installer/locales/`를 읽는다.
- `detect_language()`는 `LOCAL_MEETING_LANG`, 시스템 로케일, 발견된 파일을 사용한다.
- `.command`는 임의 locale 코드를 `LOCAL_MEETING_LANG`으로 전달하고, 번역이 없는 셸 초기 문구는 영어로 대체한다.

### 7.6 native

- `SystemAudioBridge`와 `CalendarBridge`는 `--language`/`language`에 더해 `--locale-dir`/`localeDir`를 받아 런타임 오류 문구를 `native` 섹션에서 읽는다.
- 권한 `InfoPlist.strings`는 기존 `lproj` 빌드 방식을 유지한다. 새 언어의 권한 문구는 `native/<code>.lproj` 추가로 제공한다.

## 8. compatibility and migration

- `locales/en.json`은 기존 `src/i18n/en.ts`의 `messages`와 워커·설치기 영어 카탈로그를 합친 단일 원본이 된다.
- `src/i18n/en.ts`는 기존 3파일/BRAT 설치를 위한 생성형 번들 폴백으로 유지한다. 빌드 시 `locales/en.json`의 `messages`와 일치하는지 검증한다.
- 기존 `worker/locales/en.json`과 `installer/locales/en.json`은 호환 폴백으로 남기되, 새 원본은 루트 `locales/`다.
- 기존 설정 `locale`이 없거나 잘못되면 `ko`를 저장한다.
- 새 locale 파일을 추가한 뒤 선택하면 내장 프리셋·스킬·새 노트·AI 정리에 적용하고, 기존 데이터는 변경하지 않는다.

## 9. verification

- 임시 `locales/xx.json` fixture를 만들어 `availableLocales()`에 나타나고 선택·번역·변수 치환이 되는지 검증.
- 파일 삭제 후 재로드 시 언어 목록에서 사라지고 저장 locale이 `ko`로 복구되는지 검증.
- 손상 JSON, 잘못된 locale 코드, 중복 locale, 누락 키, 플레이스홀더 불일치 검출.
- `en.json`과 기존 `src/i18n/en.ts`, 워커·설치기 키 parity 검증.
- `defaultAIPresets`, `aiSkills`, `summaryInput`, `summaryMarkdown`이 새 locale을 사용하고 캐시 해시가 달라지는지 검증.
- Python: 동적 locale 파일 로드, ASR 메타데이터 전달, 누락 locale 폴백, 카탈로그 parity.
- `npm run lint:community`, `npm run check`, `npm run package:distribution`, `scripts/build_native.sh`, `git diff --check`.

## 10. release

- 브랜치: `feature/runtime-locales`
- 버전: `0.21.0`
- 기존 `0.20.1` 사용자는 그대로 `ko`/`en`을 사용하며, 새 locale 파일이 없어도 동작이 바뀌지 않는다.
- 릴리스 노트에는 새 언어 추가 절차와 실제 GUI/권한/장시간 E2E 잔여 범위를 명시한다.