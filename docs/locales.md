# 번역 파일 추가 가이드

Local Meeting은 `locales/<code>.json` 파일을 자동으로 찾아 설정의 언어 선택 목록에 표시합니다. 새 언어를 추가할 때 TypeScript/Python/Swift 코드를 수정할 필요가 없습니다.

## 빠른 시작

1. `locales/en.json`을 `locales/<code>.json`으로 복사합니다. 예: `ja.json`, `fr.json`, `pt-BR.json`.
2. `locale`을 파일 이름과 같은 코드로, `label`을 해당 언어의 자체 이름으로 바꿉니다.
3. `asr.code`와 `asr.name`을 ASR 모델이 기대하는 값으로 지정합니다.
4. `messages`, `worker`, `installer`, `native`의 **값만** 번역합니다. 키는 바꾸지 마세요.
5. 플러그인 폴더의 `locales/`에 파일을 넣고 Obsidian을 재로드하면 **설정 → Local Meeting → 언어**에 나타납니다. 공식 릴리스에 포함하려면 저장소 루트 `locales/`에 커밋합니다.

## 파일 형식

```json
{
  "locale": "ja",
  "label": "日本語",
  "asr": {"code": "ja", "name": "Japanese"},
  "messages": {
    "회의가 없습니다.": "会議が読み込まれていません。"
  },
  "worker": {
    "회의가 없습니다.": "会議が読み込まれていません。"
  },
  "installer": {
    "설치 경로": "インストール先"
  },
  "native": {
    "시스템 오디오 캡처를 시작하지 못했습니다.": "システムオーディオキャプチャを開始できませんでした。"
  }
}
```

- `locale`: 파일 이름과 같은 BCP-47 코드. 영문자·숫자·하이픈 2~35자.
- `label`: 언어 선택에 표시할 이름.
- `asr`: 선택. 스트리밍/정렬용 `name`, 배치 전사용 `code`. 없으면 locale 코드 사용.
- `messages`: 플러그인 UI·AI·노트. 가장 많은 키를 담당합니다.
- `worker`: Python 워커 상태·오류. 없으면 `messages`를 사용합니다.
- `installer`: 설치기 메시지. 없으면 `messages`를 사용합니다.
- `native`: Swift helper 실행 메시지. 없으면 번들 영어를 사용합니다.

키는 한국어 소스 문자열입니다. 번역하지 않은 키는 영어 카탈로그 → 한국어 소스 순으로 대체됩니다. 빈 문자열로 두지 마세요.

## 번역 시 주의

- `{name}`, `{0}` 같은 플레이스홀더는 이름과 개수를 그대로 유지하세요. 빌드 테스트가 불일치를 검출합니다.
- 사용자 노트·전사·기존 회의 데이터를 번역하는 기능은 없습니다. 번역 파일은 UI와 새로 생성되는 문구에만 적용됩니다.
- 사용자가 수정한 AI 프리셋과 사용자 정의 프리셋은 번역으로 덮어쓰지 않습니다.
- macOS 권한 승인 문구는 `native/<code>.lproj/InfoPlist.strings`로 별도 추가합니다. TCC 제약상 런타임 JSON으로 바꿀 수 없습니다.

## 검증

```sh
npm run build:locales
npm run check
npm run package:distribution
scripts/build_native.sh
git diff --check
```

`build:locales`는 locale 코드·파일명·필수 필드·플레이스홀더를 검사하고 `dist/locales`와 `dist/support/locales`를 생성합니다. 지원 패키지에는 `support/locales`와 설치기용 `locales`가 포함됩니다.