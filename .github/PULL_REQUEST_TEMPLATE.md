## 변경 요약

- 무엇을 왜 변경했는지 간결하게 적어주세요.
- 관련 이슈: #

## 변경 유형

- [ ] 버그 수정 (Bug fix)
- [ ] 기능 추가 (New feature)
- [ ] 리팩터링 / 성능 개선 (Refactor / Perf)
- [ ] 문서 / 배포 / CI 개선 (Docs / Release / CI)

## 검증 체크리스트

- [ ] `npm run lint:community` 통과 (오류 0 / 경고 0)
- [ ] `npm run check` 통과 (`build` + TS 테스트 + Python 워커 테스트)
- [ ] `npm run package:distribution` 및 동반 설치기 `--dry-run` 확인 (배포/설치 관련 변경 시)
- [ ] Obsidian 커뮤니티 플러그인 정책 준수 (플러그인 본체에서 Python/모델 자동 다운로드·실행 없음)
- [ ] 개인 회의록·녹음 파일·토큰 등 민감한 데이터가 포함되지 않음
