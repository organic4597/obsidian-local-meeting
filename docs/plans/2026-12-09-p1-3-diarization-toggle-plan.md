# P1-3 화자 구분 On/Off (전사·요약 전용 고속 모드) 설계 및 구현 계획서

> 작성일: 2026-12-09 · 목표 릴리즈: `0.17.0` (Cohere Transcribe 2 교체와 함께 출시)

## 1. 목표
강의·세미나·1인 메모·단순 요약처럼 화자 분리가 불필요한 회의에서 **Community-1/MPS 화자 분석을 건너뛰고 즉시 전사 확정 → AI 요약**으로 진입할 수 있도록 전역 기본값과 회의별 On/Off 토글을 제공합니다.

## 2. 핵심 설계
1. **데이터 모델 (`src/model.ts`)**: `Meeting.diarizationEnabled?: boolean` 추가 (미지정 기존 세션은 `true`로 간주해 100% 하위 호환).
2. **런타임 검사 분리 (`src/local-runtime.ts`)**: `requiredRuntimeKeys(runtime, {diarizationEnabled})` — `diarizationEnabled === false`일 때 `communityPython`·`communityModel`·`alignerModel`을 필수 목록에서 제외. Cohere Transcribe 2 + 화자 구분 Off 조합은 **단일 모델 1개(`python` + `model`)만으로 동작**.
3. **설정 및 새 회의 모달 (`src/views/meeting-settings.ts`, `src/meeting-setup.ts`)**:
   - 전역 설정 `화자 구분 사용 (기본값)` 토글 추가 (변경 시 자동 재연결 갱신).
   - 새 회의 시작 모달에 `화자 구분 실행` 토글 추가 (끄면 화자 수/방식/실시간 잠정 화자/음성 프로필 비활성화).
4. **녹음 종료 & AI 요약 직행 (`src/main.ts`, `worker/text_worker.py`)**:
   - `diarizationEnabled === false`로 종료 시 `PostProcessQueue`에 Community-1을 넣지 않고 즉시 `finishPreview()`로 `text-only` 본문 확정(화자 접두사 없음, 필기 보호, 시간 표시 옵션 유지) → `aiAutoSummary` 켜짐 시 즉시 AI 요약 실행.
   - `worker/text_worker.py`도 `config.diarizationEnabled === False`이면 `LiveSpeakers` 및 `community_pipeline.finalize()`를 절대 기동하지 않음.
   - 원본 `recording.wav`와 `native-alignment.json`은 그대로 보존되므로, 추후 **화자 재분석** 실행 시 언제든 Community-1 화자 구분 추가 가능.
5. **복구 스캔 & 세션 레지스트리 (`src/recovery-scan.ts`, `src/session-registry.ts`)**:
   - `diarizationEnabled === false`이고 `presentation === 'document'`인 완료 세션을 `speakerPassId` 부재로 오탐하지 않도록 처리하고 `recordingHash` 정상 기록.

## 3. 완료 기준 (DoD)
- 화자 구분 Off 종료 시 Community-1 프로세스 기동 **0회**, 즉시 본문 확정·AI 요약 가능.
- Community-1 미설치 상태에서도 화자 구분 Off 모드 `missingRuntime() === []`.
- 복구 스캔이 화자 구분 Off 완료 세션을 정상 완료로 판정.
- 실제 60초 녹음본으로 Cohere Transcribe 2 + `diarizationEnabled: false` E2E 검증 통과 + `npm run lint:community` 0건 + `npm run check` 전체 통과.
