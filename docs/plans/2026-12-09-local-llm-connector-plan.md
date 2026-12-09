# 경량 로컬 LLM 연결부 설계 및 구현 계획

작성일: 2026-12-09  
대상 버전: `0.17.1` 이후 (`develop`)  
범위: P2-1 경량화 — 기존 OpenAI API(선택 호출) 유지 + 로컬 LLM 연결부 추가

---

## 1. 배경 및 목표

- 전체 회의록 요약 파이프라인을 멀티패스 로컬 전용 구조로 전면 개편하는 것은 유지보수·품질 리스크와 작업 부담이 크다.
- 기존 OpenAI(ChatGPT OAuth) 요약 경로는 **선택적으로 호출**할 수 있도록 100% 그대로 유지하고,
- 사용자가 로컬에서 실행 중인 OpenAI 호환 서버(**Ollama**, **MLX-LM**, **LM Studio** 등)를 연결해 요약을 생성할 수 있는 **경량 로컬 LLM 연결부**만 추가한다.

---

## 2. 설계 원칙

1. **기존 OpenAI 경로 무회귀**
   - `aiProvider` 기본값은 `'openai'`로 유지한다.
   - `src/openai-http.ts`의 allowlist(`auth.openai.com`, `api.openai.com`)와 `src/openai-auth.ts` OAuth 흐름은 수정하지 않는다.
2. **로컬호스트 전용 보안 경계 (`src/local-llm.ts`)**
   - `http:` / `https:` 프로토콜과 `localhost`, `127.0.0.1`, `[::1]` 호스트만 허용한다.
   - 원격 주소·인증정보 포함 URL(`user:pass@...`)은 거부한다.
   - OpenAI OAuth 토큰은 로컬 요청에 절대 전달하지 않는다.
3. **표준 OpenAI 호환 로컬 API 사용**
   - 모델 조회: `GET <baseUrl>/models` (기본값 `http://127.0.0.1:11434/v1`)
   - 요약 요청: `POST <baseUrl>/chat/completions` (`response_format: { type: 'json_object' }`, `stream: false`, `temperature: 0.2`)
   - 프롬프트 지침은 `src/ai-summary.ts`의 공통 빌더(`buildSummaryInstructions`)를 재사용해 OpenAI와 일관된 스키마·스킬 규칙을 유지한다.
4. **소형 로컬 모델 응답 경량 정규화**
   - `<think>...</think>` 추론 블록 및 Markdown 코드펜스(` ```json ... ``` `)를 제거한 뒤 JSON 객체를 파싱한다.
   - 누락된 선택 배열(`decisions`, `tasks`, `events`, `openQuestions`, `terms`, `speakerSummaries`)은 `[]`로 기본 채움하고, 잘못된 `evidence` / `speakerSummaries`는 안전하게 보정 후 기존 `validateSummary()` + `validateSpeakerEvidence()` + `normalizeEvents()`를 통과시킨다.
5. **캐시 격리**
   - 로컬 LLM 요약/용어 캐시 키와 `meeting.aiSummary.model`은 `local:<model>` 접두사를 사용해 기존 OpenAI 캐시와 충돌하지 않도록 한다.
6. **Obsidian 커뮤니티 심사 규칙 준수**
   - UI는 Obsidian 기본 API(`Setting`, `createEl`, `createDiv`, `createSpan`)만 사용한다.
   - `document.createElement`, `require()`, CSS `!important`, React/Astryx 번들 유입 금지.

---

## 3. 변경 대상 파일

| 파일 | 역할 |
|---|---|
| `src/local-llm.ts` (신규) | localhost URL 정규화·검증, HTTP 요청, `/models` 조회, JSON 추출·경량 정규화, `requestLocalSummary()` |
| `src/ai-summary.ts` (수정) | `buildSummaryInstructions()` 추출·export (기존 `requestSummary()` 동작 유지) |
| `src/main.ts` (수정) | `Settings`/`DEFAULT`에 `aiProvider`, `localLlmUrl`, `localLlmModel` 추가; `aiStatus`/`aiModels`/`testAIConnection`/`generateSummaryFor`/`extractTerms` 제공자 분기 |
| `src/ai-ui.ts` (수정) | 제공자 선택 드롭다운(`ChatGPT (OpenAI · 선택)` / `로컬 LLM (Ollama · MLX-LM)`), 로컬 엔드포인트 입력·프리셋(`Ollama :11434` / `MLX-LM :8080`), 모델 드롭다운 + 수동 입력, 연결 테스트, ChatGPT 로그인 없이 로컬 실행 허용 |
| `src/views/meeting-settings.ts` (수정) | `AI 정리` 섹션 문구를 OpenAI/로컬 LLM 공용으로 업데이트 |
| `src/views/meeting-view.ts` (수정) | 빠른 실행 버튼 라벨 `OpenAI 정리` → `AI 정리` |
| `tests/local-llm.test.ts` (신규) | URL 보안 검증, JSON 추출/보정, 로컬 HTTP 목 서버 통합 테스트 |
| `tests/postprocess-delivery.test.ts` (수정) | `aiProvider: 'local'` 시 OpenAI 인증 호출 0회로 요약 생성·캐시 재사용 검증 |

---

## 4. 검증 계획

1. `npm run lint:community` (0 errors / 0 warnings)
2. `npm run check` (TypeScript 빌드 + 전체 TS 테스트 + 전체 Python 워커 테스트)
3. `npm run package:distribution`
4. 커뮤니티 심사 회귀 점검 (`main.js` 내 `createElement('script')` 미존재, `styles.css` 내 `!important` 미존재)
