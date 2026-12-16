# Locale files

`<code>.json` 하나가 언어 하나입니다. 파일 이름과 `locale` 필드를 같게 하세요.

번역 방법과 스키마는 [docs/locales.md](../docs/locales.md)를 참고하세요.

- `en.json`을 복사해 값만 번역합니다.
- `label`과 `asr` 메타데이터를 채웁니다.
- `messages`/`worker`/`installer`/`native`의 키와 `{placeholder}`는 바꾸지 않습니다.
- `npm run build:locales`로 검증합니다.