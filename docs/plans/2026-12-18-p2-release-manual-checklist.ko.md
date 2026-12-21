# 0.23.0 릴리스 수동 실기기 검증 및 롤백 체크리스트

날짜: 2026-12-18  
대상 버전: `0.23.0` (최소 Obsidian `1.13.0`, Apple Silicon, macOS 15+)

자동화 테스트(TS/Python/린트)로 대체할 수 없는 **실제 Obsidian GUI·실기기·배포 서명** 항목만 모았다.

## B3 · 동시 필기 (실제 Obsidian)
- [ ] STT 적체 중 한글 조합(IME) · 줄바꿈 · 붙여넣기 · 삭제 · `⌘Z` 되돌리기 시 글자 깨짐·손실 없음
- [ ] 마이크 단독 및 마이크+시스템 오디오 분리 녹음 각각 확인
- [ ] 다중 창(같은 노트 분할/새 창), 절전 복귀, 새 회의 전환 후 이전 노트 재개방 확인
- [ ] 화자 재분리 및 누락 후보 승인 후 원문 1회·표시 1회, 겹침 ID·전후 10초 문맥 유지

## B4 · 긴 문서 편집기 비용
- [ ] 15분 / 60분 / 120분 분량 회의록에서 필기 입력 지연·커서·선택·스크롤·실행 취소 이력 체감 확인

## E3 · 실제 Obsidian 설치·업데이트·복귀 (별도 테스트 보관함)
- [ ] **Obsidian 1.13.0** 및 **현재 최신 지원 버전** 각각에서 별도 보관함으로 확인
- [ ] 최초 설치(`missing`) 시 3단계 마법사가 추천 ZIP 파일명·용량을 표시하고 **설치 파일 다운로드** 클릭 시 브라우저가 직접 ZIP을 받으며 모달이 닫히지 않음
- [ ] `Local Meeting Installer.app` 실행 → 환경 사전 점검 배지 → `전사 전용`(토큰 없음) 설치 → **Obsidian으로 돌아가기** 클릭 시 포커스 복귀로 자동 감지·연결되고 `화자 구분 사용`이 자동으로 꺼짐
- [ ] `전사 + 화자 포함` 선택 시 HF 약관·토큰 버튼 및 `SecureField` 입력 정상 동작, 상세 로그에 `hf_` 토큰이 노출되지 않음(`hf_***`)
- [ ] `0.22.0 → 0.23.0` 경량 업데이트 ZIP (`local-meeting-update-...zip`) 실행 시 모델 재다운로드 없이 완료되고 기존 회의·노트·모델 캐시 보존

## E5 · 0.22.0 롤백 절차 (검증용)
1. **미처리 큐 소진:** 롤백 전 0.23.0 상태에서 진행 중·미처리 회의 복구를 완료하고 `transcript.json` 생성과 대기 0건을 확인한다.
2. **원본 백업 해시 기록:** 대상 회의 폴더의 `recording.wav`와 수동 편집한 회의록 `.md`의 SHA-256을 기록한다.
3. **쌍으로 복원:**
   - 보관함 `.obsidian/plugins/local-meeting/`의 `main.js`, `manifest.json`, `styles.css`를 **0.22.0** 3파일로 교체
   - `~/Library/Application Support/obsidian-local-meeting/runtime/installation.json`을 0.22.0 영수증으로 복원 (이전 `support/0.22.0/` 폴더는 0.23.0 설치 시 보존됨)
   - 필요 시 `support/0.23.0/` 폴더 제거
4. **무결성 확인:** Obsidian 재시작 후 `recording.wav` · 회의록 `.md` SHA-256 일치, 기존 회의 재생·열람 정상 여부 확인.

## D5 · 정식 배포 서명 (공개 릴리스 전)
- [ ] Developer ID Application 서명 (`Local Meeting Installer.app`, `Local Meeting Audio.app`, `calendar-bridge`, `calendar-bridge-en`)
- [ ] `notarytool` 공증 및 `stapler` 스테이플
- [ ] `spctl --assess --type execute --verbose` 및 격리 속성(`com.apple.quarantine`) 있는 다운로드 파일로 Gatekeeper 통과 확인
