# 기여 가이드 (Contributing Guide)

Obsidian Local Meeting에 관심을 가져주셔서 감사합니다. 버그 제보, 문서 개선, 코드 기여 모두 환영합니다.

## 시작하기 전에

1. 개발 환경 구성과 빌드/테스트 명령은 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)를 참고하세요.
2. 브랜치 전략(`main` / `develop` / `release/*`)은 [docs/BRANCHING.ko.md](docs/BRANCHING.ko.md)를 따릅니다.
   - 일반 기능 개발 및 버그 수정 PR은 `develop` 브랜치를 대상으로 열어주세요.
   - `main` 브랜치는 CI(`Build, Lint, Test & Package (macOS arm64)`)를 통과한 PR을 통해 갱신합니다.

## 반드시 지켜야 할 원칙

- **Obsidian 커뮤니티 플러그인 정책 준수**: 플러그인(`src/`)은 Python·패키지·AI 모델을 자동 다운로드하거나 동반 설치기를 직접 실행해서는 안 됩니다.
- **사용자 데이터 보호**: 기존 회의록, 수동 수정 문장, 녹음 원본(`recording.wav`), `data.json`, `local-runtime.json`을 덮어쓰거나 삭제하지 마세요.
- **민감 정보 금지**: 실제 회의 원문, 녹음 파일, OpenAI/Hugging Face 토큰을 커밋·이슈·PR에 포함하지 마세요.

## PR 제출 전 검증

```sh
npm run lint:community
npm run check
```

배포 패키지나 설치기를 수정했다면 아래 검증도 함께 실행해 주세요.

```sh
npm run package:distribution
sh "dist/distribution/companion/Install Local Meeting Support.command" --dry-run
```
