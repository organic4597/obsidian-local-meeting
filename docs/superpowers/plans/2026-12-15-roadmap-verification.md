# 로드맵 검증 설계

작성일: 2026-12-15
대상: `road_map.md`의 P1-4, P1-2, P2-2, P2-3, P3-1

## 1. 상태 판정 규칙

로드맵의 상태는 코드 존재 여부가 아니라 아래 증거로 판정한다.

- **[계획 완료]**: 설계·구현 계획이 있고 구현 전이다.
- **[부분 완료]**: 코드와 자동 테스트가 일부 있지만 DoD의 수동 검증이나 잔여 기능이 남아 있다.
- **[완료]**: 해당 항목의 자동 검증과 수동 E2E가 모두 통과하고 증거 위치가 기록됐다.
- 문서에 `[완료]`를 쓸 때는 검증일, 실행 명령, 결과, 증거 파일 또는 릴리스 링크를 함께 남긴다.
- 실제 앱·권한·장시간 측정은 단위 테스트로 대체하지 않는다.

## 2. P1-4 소스 분리 캡처·시각적 앱 선택

### 자동 검증

```sh
npx tsx --test tests/audio-apps.test.ts tests/source-speakers.test.ts tests/meeting-files.test.ts tests/meeting-setup.test.ts tests/meeting-presentation.test.ts tests/voice-profiles.test.ts
.venv/bin/python -m unittest tests.test_system_capture tests.test_source_audio tests.test_community_diarize_sources tests.test_community_pipeline_sources tests.test_text_pipeline tests.test_voice_features -v
npm run lint:community
npm run check
scripts/build_native.sh
npm run package:distribution
```

통과 조건:

- `--list`가 PID 대신 앱 그룹·아이콘·창 정보를 반환하고, 썸네일 실패 시 아이콘 목록으로 폴백한다.
- 다중 오디오 PID가 helper까지 전달되고 상위 앱 종료 시 명시적으로 중단된다.
- 믹스·마이크·시스템 WAV의 샘플 수가 같고 소스 매니페스트가 완료 상태다. 믹스와 길이가 다르면 소스 모드를 쓰지 않고 자동 추정으로 폴백한다.
- 로컬/온라인 turn ID가 분리되고, 믹스 폴백은 자동 인원 추정을 사용한다.
- 한쪽 소스 분석 실패 시 최종 화자 결과가 방출되지 않는다.
- 음성 프로필 특징은 마이크 소스에서만 생성되고 `local_SPEAKER_00` 클러스터가 `speakerClusters`와 일치한다.
- `appPid`가 없는 앱 그룹은 일부 오디오 PID가 종료돼도 남은 프로세스로 캡처를 계속한다. `appPid`가 있어도 모든 오디오 PID가 종료되면 무음 녹음을 중단한다.
- `parseEvent`는 소스 분리 이벤트에서 총 64명까지 허용하고, 로컬/온라인 각각 32명 상한을 유지한다. 믹스·레거시·`sourceFallback` 이벤트는 기존 32명 상한을 유지한다.

### 수동 E2E 매트릭스

| 앱/조건 | 확인할 동작 |
|---|---|
| Chrome/Edge + Google Meet | 앱 선택, 로컬/온라인 화자 분리, 창 닫기 후 앱 생존 시 녹음 유지 |
| YouTube | 미디어 소리가 온라인 화자로 분리되고 마이크 발화와 섞이지 않음 |
| Discord | 앱 아이콘·창 선택, 앱 종료 시 명시적 중단 |
| Zoom | 다자 통화에서 온라인 화자 분리와 로컬 인원수 적용 |
| 마이크 1명 + 온라인 1명 | `로컬 1`, `온라인 1`로 표시 |
| 마이크 2명 + 온라인 2명 | 소스별 화자 분리 유지, 동일 cluster 번호 병합 없음 |
| 썸네일 권한 거부 | 아이콘·이름 목록으로 폴백하고 녹음 가능 |
| 기존 모노 세션 | 재생·요약 구간 재생·화자 재분석·복구 회귀 없음 |
| 30~60분 녹음 | 소스 정렬, 드롭, 피크 RSS, 디스크 사용량 기록 |

증거:

- 실행한 명령과 종료 코드
- `sources.json`, `community-refinement.json`의 소스별 화자 ID
- 생성된 회의 노트의 `로컬 N`/`온라인 N` 표시
- 앱별 E2E 결과표와 실패 시 재현 절차
- 장시간 측정 JSON 또는 Markdown 보고서

## 3. P1-2 서명·공증

자동/명령 검증:

```sh
codesign --verify --deep --strict --verbose=2 'dist/native/Local Meeting Audio.app'
spctl --assess --type execute -vv 'dist/native/Local Meeting Audio.app'
xcrun stapler validate 'dist/native/Local Meeting Audio.app'
shasum -a 256 -c SHA256SUMS.txt
```

수동 검증:

- 초기화된 Apple Silicon Mac에서 지원 패키지 설치 → Obsidian 자동 재연결 → 업데이트 → 복구
- Gatekeeper 우회 없이 설치되는지 확인
- 서명 Secrets가 없는 포크/로컬 빌드에서 ad-hoc 경로가 명확히 문서화되는지 확인

증거: 명령 출력, 설치 화면 기록, 사용한 Mac/macOS 버전, 릴리스 자산 체크섬.

## 4. P2-2 스케줄러·파생 파일 정리

자동 검증:

```sh
npx tsx --test tests/postprocess-queue.test.ts tests/continuous-recording.test.ts
.venv/bin/python -m unittest tests.test_source_audio tests.test_system_capture -v
```

추가로 확인할 것:

- 완료 세션의 `queue/*.pcm`과 `sources/*.wav`만 정리되고 `recording.wav`는 보존된다.
- `recording.wav` SHA-256이 정리 전후 동일하다.
- 무결성 검증 실패·소스 누락·활성 녹음 세션은 정리하지 않는다.
- 정리 후 요약 구간 재생과 화자 재분석이 동작한다.

수동 실측:

- 16GB와 24GB 환경에서 각각 30~60분 녹음 + 후처리 중 새 녹음 시작
- 피크 RSS, 스왑, 오디오 드롭, 선점·재개 시간 기록
- 24GB 병렬과 16GB 지연/선점 정책이 설정대로 동작하는지 확인

증거: 정책별 테스트 로그, 전후 해시, 정리 대상 목록, 하드웨어별 자원 보고서.

## 5. P2-3 EventKit 참석자 연동

자동 검증:

- `CalendarBridge` 참석자 필드 fixture 테스트
- 참석자 이름과 음성 프로필 후보를 결합하는 순수 함수 테스트
- 사용자 승인 전 이름 덮어쓰기가 없는지 확인하는 `speaker-refinement` 회귀 테스트

수동 검증:

- 참석자가 있는 반복 일정에서 후보 상단에 실제 참석자가 표시되는지 확인
- 승인 전에는 노트·참여자 이름이 바뀌지 않는지 확인
- 참석자가 없는 일정, 동명이인, 거절/취소 일정 처리 확인

증거: 테스트 fixture, 승인 전후 화면, 자동 이름 변경 0건 확인.

## 6. P3-1 스키마 동결·품질 게이트

자동 검증:

- `meeting.json`, `postprocess-v1.json`, `registry.json`, `local-runtime.json`, `sources.json`의 v1 스키마 검증
- 구버전 fixture 읽기·마이그레이션·재저장 회귀 테스트
- `scripts/evaluate_quality.py`의 CER/DER 임계치 검사
- `.github/workflows/release.yml`에서 모델 없는 PR CI와 릴리스 게이트가 분리됐는지 확인

수동/릴리스 검증:

- 한국어 정답셋 CER, 구간 DER, 30~60분 실시간 공급 UI 지연·RSS 보고서
- 네트워크 차단 상태에서 전사·화자·로컬 LLM 요약·노트·ICS 완료
- 외부 추론·외부 일정·원격 폴백 호출 0건 확인

증거: 스키마 문서, 마이그레이션 테스트, 평가 JSON, 장시간 보고서, 네트워크 차단 검증 기록.

## 7. 로드맵 갱신 절차

1. 구현자가 계획의 자동 검증 명령을 실행하고 결과를 남긴다.
2. 검토자가 변경 diff와 실제 코드 경로를 대조한다.
3. 수동 E2E가 필요한 항목은 실제 앱에서 확인하기 전까지 `[부분 완료]`로 둔다.
4. `road_map.md`의 상태와 `docs/STATUS.ko.md`의 현재 검증 수치를 함께 갱신한다.
5. 릴리스 후 `docs/releases/README.md`와 GitHub Release 링크를 추가한다.
6. 검증 증거는 `docs/audits/` 또는 `work/`에 남기고 로드맵에서 링크한다.