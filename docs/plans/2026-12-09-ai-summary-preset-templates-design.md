# AI 회의 정리 템플릿(프리셋) 및 2단계 자동 판별 설계서

작성일: 2026-12-09  
대상 리포지토리: `obsidian-local-meeting` (`develop`, `0.17.1` 이후)  
작성 배경: 기존 AI 정리가 인물별 발언·할 일·일정 관리 중심의 단일 고정 양식에 치우쳐 있어, 팀 회의·스터디·발표 피드백·면접 등 다양한 기록 성격을 아우르는 프리셋 시스템과 에이전트형 2단계 자동 판별 구조를 도입한다.

---

## 1. 의도와 목표 (Intent & Why)

현재 `src/ai-summary.ts`는 모든 회의를 단일 고정 스키마(`요약 · 인물별 발언 요약 · 결정사항 · 할 일 · 일정 후보 · 확인할 사항`)와 단일 마크다운 레이아웃(`summaryMarkdown`)으로만 정리한다. 기존 `AI 정리 스킬`(`src/ai-skills.ts`)은 문체·윤문 지침만 조정할 뿐 문서 구조 자체를 바꿀 수 없다.

사용자는 이 플러그인으로 일반 팀/단체 회의뿐 아니라 **스터디, 발표 후 피드백·리뷰, 면접, 자유 메모** 등 성격이 다른 음성을 폭넓게 녹음한다. 따라서 다음 두 가지가 필요하다.

1. **상황별 정리 템플릿(프리셋)과 설정 기반 편집**: 내장 프리셋을 기본 제공하고, 사용자가 설정 화면에서 프리셋과 내부 섹션을 직접 추가·수정·순서 변경할 수 있어야 한다.
2. **에이전트형 2단계 점진적 로딩(Progressive Disclosure)**: 프리셋 종류가 늘어나도 프롬프트가 비대해지지 않도록, AI가 먼저 **프리셋 제목 + 1~3줄 설명 카탈로그**만 보고 기록의 성격을 판별한 뒤, 선택된 1개 프리셋의 상세 규칙·섹션 배치만 넘겨받아 정리 노트를 작성해야 한다.

---

## 2. 목표 / 비목표 / 금지 사항 (Goals, Non-Goals, Anti-Goals)

### Goals
- 대표 상황 10종(팀·단체 회의, 1:1 미팅·면담, 고객·외부 미팅, 발표·리뷰·피드백, 회고·장애 리뷰, 면접·인터뷰, 스터디·학습, 강의·세미나 청강, 브레인스토밍·기획, 자유 요약·일반 메모)의 내장 프리셋 제공.
- 설정 화면 및 AI 정리 모달에서 커스텀 프리셋 CRUD(추가·편집·복제·삭제·내장 기본값 복원) 및 **섹션 추가·수정·삭제·순서 이동** 지원.
- 기본 모드 `자동 판별` + 수동 프리셋 지정(재정리 시 다른 템플릿으로 새 노트 생성).
- **OpenAI(Responses API)** 와 **로컬 LLM(Ollama / MLX-LM)** 모두 동일한 2단계 파이프라인으로 동작.
- 모든 프리셋의 동적 섹션 항목에 근거 발언 ID(`evidence`)를 유지해 **문장 클릭 녹음 구간 재생**이 그대로 동작.
- 프리셋별 선택 블록(`인물별 요약`, `결정사항`, `할 일`, `일정 후보`, `확인할 사항`, `용어 추출`) on/off 제어 및 기존 `SummaryReviewStore`(Mac 캘린더·원문 할 일 추가·사전 용어 등록) 호환 유지.

### Non-Goals
- 근거(`evidence`) 없이 AI가 임의 마크다운(자유 HTML/복잡한 임의 표 등)을 생성하는 비구조화 마크다운 템플릿.
- Obsidian Vault 내 임의 `.md` 템플릿 파일을 감시·파싱하는 파일 기반 템플릿 엔진(플러그인 설정 `data.json` 기반 관리로 한정).
- API Function Calling / Tool-Use 멀티턴 루프.
- `src/openai-http.ts` 호스트 allowlist, `src/openai-auth.ts` OAuth 흐름, `src/local-llm.ts` localhost 전용 보안 경계 변경.

### Anti-Goals (기술적으로 동작해도 실패로 간주하는 결과)
- 모든 프리셋의 전체 규칙·섹션 정의를 단일 프롬프트에 통째로 넣어 보내는 것.
- 스터디·면접·피드백 노트에 `"확정된 결정사항 없음"`, `"확인된 일정 없음"` 같은 무관한 빈 섹션을 억지로 출력하는 것.
- 프리셋을 변경하거나 다시 정리할 때 사용자가 수정한 기존 정리 노트를 덮어쓰는 것.
- 기존 `0.17.1` 이전 캐시된 정리 결과(`ai-summary-*.json`, `sections`/`preset` 필드 없음)를 읽지 못하거나 검토 모달이 깨지는 것.
- Obsidian 커뮤니티 플러그인 심사 규칙 위반(`document.createElement`, `innerHTML`, `require()`, CSS `!important`, React/Astryx 번들 유입).

---

## 3. 제약 사항 (Constraints)

1. **프라이버시 정책**: OpenAI Responses API 호출은 1단계·2단계 모두 `store: false`를 유지한다.
2. **로컬 LLM 호환**: `src/local-llm.ts`의 localhost 전용 경계, OpenAI 토큰 미전송, `response_format` 400/422 자동 폴백, `<think>`·코드펜스 제거 및 경량 정규화 규칙을 1단계·2단계 모두 동일하게 적용한다.
3. **Obsidian UI 제약**: 모든 UI는 Obsidian 기본 API(`Modal`, `Setting`, `createEl`, `createDiv`, `createSpan`)와 CSS 변수만 사용한다(`!important` 금지).
4. **원문·편집본 보호**: 기존 전사 원문, 필기, 수동 화자 배정, 기존 정리 노트는 절대 덮어쓰지 않는다.
5. **보안 검증 유지**: 동적 섹션 항목의 `evidence`도 기존 `validateSummary()`의 `proof()` 규칙(`'note'` 또는 실제 `input.sources`의 segment ID)과 `plain()`/`line()` 마크다운 이스케이프를 반드시 통과해야 한다.

---

## 4. 검토한 접근법 (Approaches)

### 방안 1: 명시적 2단계 에이전트 오케스트레이션 (`판별 호출 → 프리셋 로드 → 정리 생성`) — **채택**
```text
[1단계: 프리셋 판별]  회의록 대표 발췌 + 필기 + 활성 프리셋 카탈로그(id, title, 1~3줄 description)
        ↓  응답: { presetId, reason }  (수동 지정 또는 활성 프리셋 1개 이하 시 생략)
[로컬 로드]          선택된 1개 프리셋의 rules, sections[], include 옵션 로드
        ↓
[2단계: 정리 생성]   전체 회의록 + 선택 프리셋 상세 규칙 + AI 스킬 → 구조화 JSON(sections + evidence)
```
- **장점**:
  - OpenAI와 로컬 LLM(4B~8B 포함) 모두 동일한 단일 코드 경로로 안정적으로 동작한다.
  - 1단계는 전체 원문이 아닌 대표 발췌(앞·중·뒤 + 필기)와 카탈로그만 보내고, 응답도 `{ presetId, reason }` 수십 토큰이라 빠르고 비용이 낮다.
  - 선택된 템플릿과 판별 사유를 결과 메타데이터·UI에 투명하게 노출할 수 있고, 1단계 판별 실패 시 기본 프리셋으로 안전 폴백할 수 있다.
- **트레이드오프**:
  - 자동 판별 시 API 호출이 2회 발생한다(1단계 판별에 소량의 지연 추가).

### 방안 2: API Function Calling / Tool-Use 에이전트 루프 (`get_preset_details`) — 미채택
- 모델에 `get_preset_details(presetId)` 도구를 제공해 멀티턴으로 프리셋 상세를 받아오는 방식.
- **미채택 사유**:
  - 현재 플러그인은 `store: false`를 쓰므로 `previous_response_id`로 서버 상태를 유지할 수 없어 턴 2에서 전체 회의록을 다시 전송해야 한다(토큰 이점 없음).
  - Ollama / MLX-LM 소형 모델은 `tools` + `json_object` 동시 사용 시 실패율이 높아 로컬 LLM용 별도 폴백 경로가 이중으로 필요해진다.

### 방안 3: 로컬 키워드 휴리스틱 판별 + 1회 생성 — 미채택
- 사용자가 작성한 자연어 설명(1~3줄)과 발표 피드백/면접/회의 간 맥락 차이를 키워드만으로 판별할 수 없어 핵심 요구사항과 어긋난다.

---

## 5. 상세 설계

### 5.1 프리셋 데이터 모델 (`src/ai-presets.ts` 신규)

```ts
export interface PresetSection {
  id: string;        // 프리셋 내 고유 식별자 (영문/숫자/하이픈/언더스코어 또는 UUID 짧은 키)
  title: string;     // 마크다운 ## 제목 (1~80자)
  guidance: string;  // 해당 섹션에 무엇을 어떻게 적을지 안내 (0~500자)
}

export interface PresetIncludeOptions {
  speakerSummaries: boolean;
  decisions: boolean;
  tasks: boolean;
  events: boolean;
  openQuestions: boolean;
  terms: boolean;
}

export interface SummaryPreset {
  id: string;                    // 고유 ID (내장: 고정 슬러그, 커스텀: custom_<uuid8>)
  title: string;                 // 프리셋 제목 (1~60자)
  description: string;           // 1단계 자동 판별용 1~3줄 사용 상황 설명 (1~400자)
  rules: string;                 // 2단계 정리 시 전달할 전체 작성 규칙·톤·초점 (0~2000자)
  sections: PresetSection[];     // 사용자 추가·수정·순서 변경 가능한 동적 섹션 (1~12개)
  include: PresetIncludeOptions; // 기존 구조화 블록 포함 여부
  builtIn: boolean;              // 내장 프리셋 여부 (삭제 대신 '기본값 복원' 제공)
  enabledForAuto: boolean;       // 자동 판별 카탈로그 포함 여부
}

export type AIPresetMode = 'auto' | string; // 'auto' 또는 특정 preset.id
// 전역 기본값: Settings.aiPresetMode (기본 'auto')
// 회의별 덮어쓰기: Meeting.aiPresetMode? (undefined = 전역 기본값 따름)

export interface PresetCatalogEntry {
  id: string;
  title: string;
  description: string;
}

export interface PresetSelectionMeta {
  id: string;
  title: string;
  mode: 'auto' | 'manual';
  reason?: string;
  hash: string; // 선택 시점 프리셋 내용 해시
}
```

#### 내장 기본 프리셋 10종 (`DEFAULT_AI_PRESETS`)
초기 설치 시 아래 **10종**이 모두 내장 제공된다(모두 기본 `enabledForAuto: true`, 사용자가 설정 화면에서 개별 프리셋의 자동 판별 포함 여부·설명·규칙·섹션·블록을 자유롭게 수정하거나 기본값으로 복원 가능). 각 프리셋은 실무에서 검증된 회의·기록 프레임워크(Weekly Sync, Employee-led 1:1, Discovery Call, Plus/Delta Critique, KPT+Blameless Postmortem, STAR Evidence Scorecard, Active Recall/Cornell Notes, Divergent Ideation)를 반영한다.

| ID | 제목 | 자동 판별용 1~3줄 설명 (`description`) | 세부 작성 규칙 (`rules`) | 기본 동적 섹션 (`sections`: 제목 · 가이드) | 기본 `include` 옵션 |
|---|---|---|---|---|---|
| `team-meeting` | 팀 · 단체 회의 | 여러 명이 참여하는 일반 정기·프로젝트·부서 업무 회의에서 안건 논의, 진행 장애요인 조율, 의사결정과 업무 배정·일정을 정리할 때 사용합니다. | 단순 경과 나열 대신 핵심 쟁점, 진행 장애요인(Blocker), 합의된 결정, 담당자·기한 중심의 후속 조치를 명확히 구분한다. 제안·검토와 확정 결정을 섞지 않으며, 다루지 않은 섹션은 빈 배열로 둔다. | 1) `안건별 주요 논의`: 안건별 배경, 핵심 쟁점, 각 입장과 근거를 정리한다.<br>2) `진행 현황 · 장애요인`: 공유된 진척 상황, 병목·리스크, 해소가 필요한 지원을 정리한다. | decisions ✅, tasks ✅, events ✅, openQuestions ✅, terms ✅ (speakerSummaries ❌ — 필요 시 설정에서 ON) |
| `one-on-one` | 1:1 미팅 · 면담 | 같은 조직 내부의 매니저-구성원 또는 동료 간 정기 1:1 면담·코칭에서 컨디션·업무 부하, 장애요인, 양방향 피드백·성장 논의, 지원 합의를 정리할 때 사용합니다. | 지시형 회의록이 아니라 구성원의 고민·장애요인·성장 목표와 상호 피드백 맥락을 존중해 사실대로 기록한다. 구체적 담당·기한이 정해진 실행 항목은 `tasks`로 분리해 중복을 피한다. | 1) `근황 · 컨디션 · 업무 부하`: 공유된 현재 컨디션, 업무량, 우선순위 부담을 정리한다.<br>2) `진행 업무 및 장애요인`: 막혀 있는 업무, 리소스·협업 마찰, 해소가 필요한 병목을 정리한다.<br>3) `피드백 · 성장 논의`: 주고받은 피드백, 커리어·역량 개발 방향, 상호 기대치를 정리한다.<br>4) `지원 요청 · 합의된 방향`: 매니저·구성원이 지원하거나 유지하기로 한 방향·약속을 정리한다. | tasks ✅, events ✅, openQuestions ✅, terms ✅ (speakerSummaries·decisions ❌) |
| `client-meeting` | 고객 · 외부 미팅 | 외부 고객사·파트너·벤더와의 영업·도입 상담·요구사항 및 계약 조건 협의 미팅에서 상대방 페인포인트, 기대 성과, 예산·일정·범위 제약, 협의 내용을 정리할 때 사용합니다. | 내부 추정과 외부 상대방의 실제 발언을 엄격히 구분한다. 예산·일정·의사결정권자·범위 같은 거래/계약 제약 조건과 수치·단서를 누락 없이 보존하며, 확정 합의는 `decisions`, 실행 조치는 `tasks`로 분리한다. | 1) `상대방 현황 · 핵심 페인포인트`: 고객/파트너의 현재 환경, 도입 배경, 시급히 해결하려는 문제를 정리한다.<br>2) `기대 성과 · 요구사항`: 상대방이 원하는 성공 기준, 필수 기능·품질 요건을 정리한다.<br>3) `제약 조건 (예산·일정·의사결정·범위)`: 언급된 예산 범위, 목표 기한, 승인권자, 계약·기술 제약을 정리한다.<br>4) `제안 내용 · 주요 협의 쟁점`: 우리가 제안한 방안, 상대방 반응, 조율 중인 쟁점을 정리한다. | decisions ✅, tasks ✅, events ✅, openQuestions ✅, terms ✅ (speakerSummaries ❌) |
| `presentation-review` | 발표 · 리뷰 · 피드백 | 발표 자료, 데모 시연, 디자인·코드·기획안을 공유하고 참석자들과 평가·크리틱 피드백 및 질의응답을 주고받는 리뷰 세션을 정리할 때 사용합니다. | 발표자가 전달한 내용과 리뷰어·청중의 피드백을 명확히 분리한다. 막연한 호불호보다 실행 가능한 수정 요청, UX·기술·목표 정합성 지적과 대안을 구체적으로 기록한다. | 1) `발표 · 공유 핵심`: 발표 목적, 시연·공유한 핵심 내용과 맥락을 요약한다.<br>2) `잘된 점 · 강점 (+)`: 긍정 평가를 받은 요소와 유지할 강점·이유를 정리한다.<br>3) `개선 제안 · 보완 포인트 (Δ)`: 수정·보완·재검토가 요청된 문제점과 구체적 대안을 정리한다.<br>4) `질의응답 (Q&A)`: 제기된 질문과 답변(미해결 질문 포함)을 짝지어 정리한다. | decisions ✅, tasks ✅, events ✅, openQuestions ✅, terms ✅ (speakerSummaries ❌) |
| `retrospective` | 회고 · 장애/이슈 리뷰 (KPT) | 스프린트·프로젝트 회고나 장애 포스트모템에서 현상·영향, 잘된 점(Keep), 문제점과 구조적 원인(Problem), 개선 방향·재발 방지 원칙(Try)을 정리할 때 사용합니다. | 비난 금지(Blameless) 원칙에 따라 개인 책임 추궁 대신 시스템·프로세스·도구 관점의 원인과 재발 방지 원칙에 초점을 맞춘다. 담당자·기한이 지정된 구체적 실행 과제는 `tasks`로 분리해 `Try`와 중복 기재하지 않는다. | 1) `배경 · 현상 · 영향 범위`: 발생한 이슈/프로젝트 범위, 시간순 주요 경과와 사용자·업무 영향을 사실 중심으로 정리한다.<br>2) `잘된 점 (Keep)`: 효과적이었으며 다음에도 유지할 협업·대응·프로세스를 정리한다.<br>3) `문제점 · 구조적 원인 (Problem)`: 장애·마찰을 일으킨 병목과 근본 원인을 시스템·프로세스 관점으로 정리한다.<br>4) `개선 방향 · 재발 방지 원칙 (Try)`: 다음에 도입할 프로세스 개선 실험, 가드레일 원칙, 교훈을 정리한다. | decisions ✅, tasks ✅, events ✅, openQuestions ✅, terms ✅ (speakerSummaries ❌) |
| `interview` | 면접 · 인터뷰 | 채용 지원자 면접 또는 리서치 목적의 사용자·고객 심층 인터뷰에서 대상자의 핵심 경험(STAR 근거), 주요 질의응답, 확인된 강점과 추가 검증 포인트를 정리할 때 사용합니다. | 인상 비평이나 성급한 합불 판정을 금지하고, 대상자가 실제로 말한 구체적 사례(상황·과제·행동·결과, STAR)와 수치·역할 근거만 객관적으로 기록한다. 검증 질문은 `우려 · 추가 검증 포인트` 섹션에 일원화한다. | 1) `핵심 경력 · 사례 (STAR 근거)`: 발언에서 확인된 주요 경험의 상황·역할·행동·결과를 사실 중심으로 정리한다.<br>2) `주요 질문과 답변`: 핵심 질문별 응답 요지와 구체적 근거를 짝지어 정리한다.<br>3) `확인된 강점 · 긍정 신호`: 역량·문제 해결·협업·커뮤니케이션에서 확인된 강점을 발언 근거와 함께 적는다.<br>4) `우려 · 추가 검증 포인트`: 설명이 모호했거나 다음 면접·레퍼런스 체크에서 확인할 지점을 적는다. | tasks ✅, events ✅, terms ✅ (speakerSummaries·decisions·openQuestions ❌) |
| `study-session` | 스터디 · 학습 세션 | 여러 참여자가 함께 책·논문·코드·기술 주제를 읽고 대화·토론·질의하며 학습하는 스터디·북클럽·리딩 모임을 정리할 때 사용합니다. | 일정·업무 배정보다 개념 구조화와 참여자 간 토론 정리에 집중한다. 전문 용어·원리·수식·코드·예시의 정확성을 유지하며, 원문에 없는 퀴즈나 내용을 임의로 창작하지 않는다. | 1) `핵심 개념 · 원리`: 다룬 핵심 개념, 정의, 동작 원리와 대표 예시를 체계적으로 정리한다.<br>2) `토론 · 비교 인사이트`: 참여자 간 나눈 관점 차이, 대안 비교, 실무 적용 논의를 정리한다.<br>3) `주요 질문 · 헷갈린 포인트`: 대화나 필기에서 제기된 핵심 질문과 혼동하기 쉬운 개념을 정리한다.<br>4) `추가 학습 · 참고 자료`: 더 조사하기로 한 주제, 언급된 책·문서·다음 스터디 범위를 정리한다. | tasks ✅, events ✅, terms ✅ (speakerSummaries·decisions·openQuestions ❌) |
| `lecture-seminar` | 강의 · 세미나 청강 | 1인(또는 연사)이 전달하는 강의, 수업, 세미나, 컨퍼런스 강연을 청강하며 핵심 논지·프레임워크, 근거 사례, 핵심 키워드, 실무 시사점을 정리할 때 사용합니다. | 연사의 핵심 주장과 근거 사례를 구조화하고, 핵심 개념어·쟁점과 연사(또는 사용자 필기)가 제시한 시사점·참고 자료를 분리해 남긴다. 발언이나 필기에 없는 개인 적용안을 지어내지 않는다. | 1) `강연 핵심 논지 · 프레임워크`: 강연자가 전달한 중심 메시지, 모델·프레임워크, 전체 흐름을 정리한다.<br>2) `세부 내용 · 사례 · 근거`: 논지를 뒷받침하는 구체적 사례, 데이터, 인용, 시연 내용을 정리한다.<br>3) `핵심 키워드 · 주요 쟁점`: 강연에서 강조된 핵심 개념어와 다뤄진 중심 질문·쟁점을 정리한다.<br>4) `실무 시사점 · 참고 자료`: 강연자가 제시한 권장 사항·시사점, 사용자 필기 메모, 언급된 참고 출처를 정리한다. | tasks ✅, terms ✅ (speakerSummaries·decisions·events·openQuestions ❌) |
| `brainstorming` | 브레인스토밍 · 기획 아이디어 | 정해진 답 없이 신규 기획, 문제 해결책, 아이디어를 다각도로 발산·탐색하고 장단점과 검증 방향을 논의하는 초기 아이디어 회의를 정리할 때 사용합니다. | 확정된 결정만 남기지 말고, 아직 채택되지 않았거나 보류된 대안 아이디어와 반론·트레이드오프까지 누락 없이 보존한다. 확정된 실행 과제는 `tasks`, 미결 쟁점은 `openQuestions`로 분리한다. | 1) `문제 정의 · 목표`: 해결하려는 문제, 타깃, 성공 목표와 전제 조건을 정리한다.<br>2) `제안된 아이디어 목록`: 회의에서 나온 모든 아이디어를 주제별로 묶어 보류안까지 포함해 정리한다.<br>3) `장단점 · 제약 및 현실성 검토`: 각 아이디어의 기대 효과, 리스크, 비용·기술 제약을 비교 정리한다.<br>4) `유력 후보 · 검증 방향`: 우선순위가 높게 꼽힌 후보와 가설 검증(프로토타입·조사) 방향을 정리한다. | decisions ✅, tasks ✅, events ✅, openQuestions ✅, terms ✅ (speakerSummaries ❌) |
| `general-note` | 자유 요약 · 일반 메모 | 특정 회의 양식에 딱 맞지 않는 1인 음성 메모, 일상 상담·대화, 비정형 기록에서 핵심 내용과 생각을 부담 없이 정리할 때 사용합니다. | 형식적인 업무 항목을 억지로 채우지 말고, 대화나 메모에서 실제로 중요한 맥락과 생각의 흐름을 간결하게 정리한다. 명시적으로 약속한 할 일·일정이 있을 때만 `tasks`/`events`에 담는다. | 1) `핵심 내용`: 언급된 주요 포인트와 이야기를 주제별로 간결하게 정리한다.<br>2) `메모 · 이어서 생각해 볼 점`: 대화 중 남긴 여운, 아이디어, 추후 떠올려 볼 생각을 정리한다. | tasks ✅, events ✅, terms ✅ (speakerSummaries·decisions·openQuestions ❌) |

- **정규화 규칙 (`normalizeAIPresets`)**:
  - 저장 데이터가 없거나 손상된 경우 `DEFAULT_AI_PRESETS` 복사본을 반환한다.
  - 기존 사용자 설정에서 편집된 내장 프리셋과 커스텀 프리셋은 그대로 보존한다.
  - 향후 버전에서 새 내장 프리셋이 추가되어도 기존 사용자 커스텀을 덮어쓰지 않고 없는 내장 ID만 보충한다.
  - 각 프리셋의 `title`, `description`, `rules`, `sections`(최소 1개, 최대 12개), `include` 필드를 길이·타입 검증해 안전한 값으로 정규화한다.

### 5.2 2단계 오케스트레이션 파이프라인

#### 1단계: 프리셋 자동 판별 (`routeSummaryPreset`)
- **유효 모드 결정**: `effectiveMode = meeting.aiPresetMode ?? settings.aiPresetMode` (참조 ID가 삭제된 경우 `'auto'`로 폴백).
- **실행 조건**: `effectiveMode === 'auto'`이고 `enabledForAuto === true`인 프리셋이 **2개 이상**일 때만 호출한다.
  - `effectiveMode`가 특정 `preset.id`를 가리키면(수동 지정) 1단계를 생략하고 해당 프리셋을 즉시 사용한다(`mode: 'manual'`).
  - 활성 프리셋이 1개뿐이면 1단계를 생략하고 그 프리셋을 사용한다.
  - 활성 프리셋이 0개면 `team-meeting` 내장 기본 프리셋으로 폴백한다.
- **경량 발췌 빌더 (`buildRoutingExcerpt(input)`)**:
  - 1단계 요청에 전체 장문 회의록을 그대로 보내지 않고, 판별에 충분한 신호만 담아 토큰·지연을 최소화한다(총 최대 ~6,000자):
    - 메타 요약: 발언 수, 구별된 화자 수, 화자 구분 사용 여부, 문서 길이
    - 사용자 필기(`timedNotes` / 비-발언 본문) 우선 포함(최대 1,500자)
    - 본문/전사 앞부분(2,000자) + 중간부분(1,500자) + 뒷부분(1,000자) 발췌(문서가 6,000자 이하면 전체 그대로 전달)
- **카탈로그 전달 형식**:
  - 각 활성 프리셋의 `{ id, title, description }`만 배열로 전달한다(`rules`, `sections`, `include`는 1단계에 절대 포함하지 않는다).
- **1단계 스키마 및 응답**:
  - OpenAI: `POST https://api.openai.com/v1/responses` (`store: false`, `stream: true`, `json_schema` `strict: true`, `presetId`에 `enum: catalog.map(c => c.id)` 적용, `reason`: string).
  - Local LLM: `POST <baseUrl>/chat/completions` (`response_format: { type: 'json_object' }` + 기존 400/422 폴백, `extractJsonObject` 파싱).
- **안전 폴백**:
  - 로컬 모델이 카탈로그에 없는 `presetId`를 반환하거나 JSON 파싱에 실패해도 전체 정리를 실패시키지 않고, `team-meeting`(없으면 첫 번째 활성 프리셋)으로 폴백하며 `reason`에 `"자동 판별 결과를 확인하지 못해 기본 템플릿을 적용했습니다."`를 기록한다.
  - 네트워크/인증 오류 자체는 기존과 동일하게 에러로 전파한다.

#### 2단계: 선택 프리셋 기반 구조화 생성 (`requestSummary` / `requestLocalSummary`)
- **지침 조립 (`buildSummaryInstructions(input, preset)`) 및 스킬 우선순위 `[설계자 결정]`**:
  - 기존 `src/ai-skills.ts`의 `AI_SKILLS` 텍스트·해시·업스트림 핀(`tests/ai-skills.test.ts`)은 변경하지 않는다.
  - 공통 사실 보존·상대 날짜(`Asia/Seoul`, `dateContext.referenceDate`)·근거 ID(`evidence`) 규칙 위에 **선택된 1개 프리셋**의 `title`, `rules`, `sections` 목록(`id`, `title`, `guidance`), `include` on/off 규칙을 주입하고, `aiSkillInstructions(input.skills)`를 덧붙인다.
  - 기본 활성화 스킬인 `summarize-meeting`이 `decisions`/`tasks`/`openQuestions` 추출을 언급하더라도 충돌하지 않도록 **프리셋 우선 규칙**을 명시한다: 비활성화된 구조화 블록(`include.<field> === false`)은 반드시 빈 배열 `[]`로 반환하고, 관련 내용은 선택된 프리셋의 동적 `sections`에 통합 정리하며, 활성화된 AI 스킬은 프리셋이 허용한 섹션과 문체·사실 보존에만 적용한다.
  - 또한 모든 프리셋 공통 지침으로 **"실제 발언이나 필기에서 다루지 않은 섹션·블록은 '언급 없음' 같은 설명 문구를 지어내지 말고 빈 배열 `[]`로 비워 둔다"** 를 명시해 억지 채움(슬롭)을 차단한다.
- **응답 데이터 모델 확장 (`src/ai-summary.ts`)**:
  ```ts
  export interface SummarySection {
    id: string;
    title: string;
    items: EvidencePoint[];
  }
  export interface MeetingSummary {
    sections?: SummarySection[]; // 신규: 프리셋 정의 동적 섹션
    speakerSummaries?: SpeakerSummary[];
    summary: string;
    decisions: EvidencePoint[];
    tasks: MeetingTask[];
    events: MeetingEvent[];
    openQuestions: EvidencePoint[];
    terms?: MeetingTerm[];
  }
  export interface SummaryResult {
    skills?: AISkillProfile;
    preset?: PresetSelectionMeta; // 신규: 적용된 프리셋 및 판별 사유
    sourceHash: string;
    model: string;
    created: string;
    value: MeetingSummary;
  }
  ```
- **스키마·검증·정규화 (`summarySchemaForPreset`, `normalizeSummarySections`, `validateSummary`, `coerceLocalSummary`) `[설계자 결정]`**:
  - 기존 `summarySchema` export는 하위 호환과 `tests/ai-skills.test.ts` 무회귀를 위해 유지한다(`requestSummary()`에 프리셋 미전달 시 기존 경로 그대로 사용).
  - 프리셋 기반 2단계 OpenAI 호출에서는 `summarySchemaForPreset(preset)`을 사용해 `strict: true` JSON Schema의 `sections[].id`를 `enum: preset.sections.map(s => s.id)`로 제약한다.
  - OpenAI와 로컬 LLM 양쪽 모두 `validateSummary()` 직전 공통 `normalizeSummarySections(rawSections, preset)`을 통과시킨다:
    - `id` 기준 매칭(로컬 모델 폴백 시 정확히 일치하는 `title` 보조 매칭)으로 프리셋 정의 순서·제목에 맞추고,
    - 중복 `id`가 반환되면 해당 섹션의 `items`를 순서대로 병합하며,
    - 프리셋에 정의되지 않은 임의 `id`는 제거한다.
  - `validateSummary()`는 `sections`가 있을 때 배열 길이 ≤ 20, 각 섹션의 `id`(1~80자), `title`(1~100자), `items`(기존 `points()` 규칙 — 유효 `evidence` ID 배열)를 검증한다.
  - 로컬 LLM(`coerceLocalSummary`)에서는 누락된 `sections`를 `[]`로, 잘못된 `evidence`는 `['note']`로 보정한다.
  - `preset.include.<field> === false`인 선택 블록은 모델이 임의로 채워 넣더라도 정제 단계에서 `[]`로 비워 검토 모달이나 노트에 새어 나오지 않게 한다(`terms`가 꺼진 경우에도 `terms: []`로 두어 구버전 `"용어 후보 추출"` 안내와 혼동하지 않도록 한다).

### 5.3 마크다운 렌더링 (`summaryMarkdown`) 및 하위 호환
- **헤더**:
  - `result.preset`이 있으면: `회의일: YYYY-MM-DD · 템플릿: <preset.title> · [[원문|원문 보기]]`
  - 구버전 캐시(`result.preset` 없음)는 기존 헤더 형식 100% 유지.
- **본문 섹션 배치**:
  1. `## 요약` (`s.summary`)
  2. **프리셋 동적 섹션 (`s.sections`)**: 프리셋에 정의된 순서대로 `## <section.title>` 렌더링. 각 항목은 `- <line(p.description)><proof(p.evidence)>` 형식으로 출력되어 기존 `hoverRecordingRanges()`가 **문장 클릭 녹음 구간 재생**을 자동 적용한다. (빈 `items`인 동적 섹션은 생략해 노트를 깔끔하게 유지)
  3. **활성화된 구조화 블록**:
     - `인물별 발언 요약`, `결정사항`, `할 일`, `일정 후보`, `확인할 사항`은 `preset.include`가 켜져 있고(또는 구버전 캐시이고) 출력 대상일 때 렌더링한다.
     - **빈 섹션 처리 규칙 `[설계자 결정]`**: 구버전 캐시(`result.preset` 없음)는 기존 출력을 100% 그대로 유지하고, 프리셋 기반 정리(`result.preset` 존재, `team-meeting` 포함 전체)에서는 `decisions`/`tasks`/`events`/`openQuestions`/`speakerSummaries`가 비어 있으면 `"확인된 일정 없음"` 같은 빈 안내 문구 대신 섹션 자체를 생략한다.
- **검토 모달 (`SummaryReviewStore`) 호환**:
  - `SummaryReviewStore`는 기존처럼 `decisions`, `tasks`, `events`, `openQuestions`, `terms`만 읽어 동작하므로 기존 `ai-review.json` 스키마를 깨뜨리지 않는다.
  - `createReviewedSummary()`는 `result.value.sections`와 `result.preset`을 그대로 보존한 채 검토된 결정·할 일·일정·확인사항을 반영해 새 검토 노트를 생성한다.

### 5.4 캐시 키·변경 감지·비파괴 재생성
- `summaryInput(meeting, document, skills, presetSpec)`에 현재 회의의 유효 프리셋 설정 스냅샷을 포함한다(`schemaVersion: 5` 또는 `presetProfile` 필드 추가):
  - 유효 모드가 `'auto'`일 때: `{ mode: 'auto', catalog: enabledPresets.map(p => [p.id, p.title, p.description, presetContentHash(p)]) }` 해시 포함.
  - 유효 모드가 특정 `<presetId>`일 때: `{ mode: 'manual', preset: presetContentHash(selectedPreset) }` 해시 포함.
- **효과**:
  - 현재 회의의 템플릿 선택(`기본 설정 사용` ↔ `자동 판별` ↔ 수동 프리셋)이나 프리셋의 섹션/규칙을 수정하면 `sourceHash`가 달라져 `summaryChanged()`가 변경을 감지하고, 다시 정리 시 `chooseSummaryPath()`가 **새 정리 노트**를 생성해 이전 정리 노트·사용자 편집본을 보존한다.
  - 회의별 덮어쓰기(`meeting.aiPresetMode`)는 `meeting.json`에만 저장되므로, 한 회의를 수동으로 다른 템플릿으로 재정리해도 다른 회의의 `summaryChanged()`나 향후 자동 정리 기본값(`settings.aiPresetMode`)에 영향을 주지 않는다.
  - 동일한 입력·스킬·프리셋 설정으로 재시도하면 기존 캐시(`ai-summary-<sourceHash>-<modelHash>.json`)를 그대로 재사용해 불필요한 API 재호출을 막는다.
- **진행 상태 표시**:
  - 1단계 진행 중: `this.state = 'AI 템플릿 판별 중'`
  - 2단계 진행 중: `this.state = isLocal ? \`로컬 LLM 회의 정리 중 (\${preset.title})\` : \`OpenAI 회의 정리 중 (\${preset.title})\``
  - `openPostprocess()`의 `ai` 단계 실시간 표시와 자연스럽게 연동된다.

### 5.5 UI 설계 (`src/ai-ui.ts`, `src/ai-presets-ui.ts`, `src/views/meeting-settings.ts`)

모든 UI는 Obsidian 기본 API(`Modal`, `Setting`, `createEl`, `createDiv`, `createSpan`)만 사용한다.

1. **`AIControlsModal` (`src/ai-ui.ts`) — 이번 회의 한정 선택**
   - 액션 버튼 상단(접히지 않는 주 영역)에 **이번 회의 템플릿** 드롭다운 배치:
     ```text
     이번 회의 템플릿   [ 기본 설정 사용 (자동 판별) ▾ ]   [ 템플릿 관리 ]
     적용된 템플릿: 발표 · 리뷰 · 피드백 (자동 판별 · 발표 시연 후 개선 피드백과 Q&A 중심 대화)
     [ 정리 노트 열기 ]  [ 최신 내용으로 다시 정리 ]
     ```
   - 드롭다운 옵션: `기본 설정 사용 (<현재 전역 기본값 표시>)`, `자동 판별 (AI 추천)`, 그리고 등록된 개별 프리셋 목록.
   - 드롭다운 변경은 `meeting.aiPresetMode`에만 저장(`meeting.json`)되어 현재 회의의 `summaryChanged()`만 갱신하며, 전역 기본값(`settings.aiPresetMode`)과 향후 자동 정리는 건드리지 않는다.
2. **설정 탭 (`src/views/meeting-settings.ts` → `AI 정리` 그룹) — 전역 기본값**
   - `기본 정리 템플릿` 드롭다운(`자동 판별 (AI 추천)` / 프리셋 선택 → `settings.aiPresetMode` 저장)
   - `정리 템플릿 관리` 버튼 → `AIPresetManagerModal` 열기
3. **`AIPresetManagerModal` & `AIPresetEditorModal` (`src/ai-presets-ui.ts` 신규)**
   - **목록 모달 (`AIPresetManagerModal`)**:
     - 상단 `+ 새 템플릿 추가` 버튼 (`mod-cta`)
     - 프리셋 카드 목록: 제목, `내장`/`사용자` 배지, 1~3줄 설명 미리보기, `자동 판별 포함` 토글, `편집` / `복제` / (`삭제` 또는 내장 프리셋의 `기본값 복원`) 버튼
   - **편집 모달 (`AIPresetEditorModal`)**:
     - `템플릿 제목` (텍스트 입력)
     - `자동 판별용 상황 설명 (1~3줄)` (`textarea` — "AI가 어떤 회의인지 고를 때 제목과 이 설명만 참고합니다." 안내)
     - `세부 작성 규칙` (`textarea` — 톤, 강조할 관점, 제외할 내용 등)
     - **섹션 구성 편집기**:
       ```text
       섹션 구성 (순서대로 정리 노트에 배치됩니다)        [ + 섹션 추가 ]
       ┌────────────────────────────────────────────────────────────┐
       │ [ 섹션 제목: 개선 제안 · 보완 피드백        ] [↑] [↓] [삭제] │
       │ [ 작성 가이드: 수정 요청과 구체적 대안을 근거와 함께 정리... ] │
       └────────────────────────────────────────────────────────────┘
       ```
       (최소 1개 섹션 유지, 최대 12개)
     - **구조화 블록 포함 옵션** (토글 6종): 인물별 발언 요약 · 결정사항 · 할 일 · 일정 후보 · 확인할 사항 · 용어 후보 추출
     - 하단 `취소` / `저장` 버튼 (`summaryBusy` 중에는 수정 저장 차단, 저장 실패 시 롤백).

---

## 6. 변경 대상 파일 개요

| 파일 | 구분 | 역할 |
|---|---|---|
| `src/ai-presets.ts` | 신규 | 프리셋 타입, 내장 10종 정의, 정규화/검증/해시, 1단계 발췌 빌더(`buildRoutingExcerpt`), 1단계 라우터 지침·스키마 |
| `src/ai-presets-ui.ts` | 신규 | `AIPresetManagerModal` 및 `AIPresetEditorModal` (Obsidian 네이티브 UI) |
| `src/ai-summary.ts` | 수정 | `SummarySection` / `PresetSelectionMeta` 타입 추가, `requestPresetRoute()`(OpenAI), `buildSummaryInstructions(input, preset)`, 동적 `sections` 스키마·검증·마크다운 렌더링 |
| `src/local-llm.ts` | 수정 | `requestLocalPresetRoute()`(로컬 1단계 판별 + 폴백), `coerceLocalSummary()` 동적 `sections` 정규화, `requestLocalSummary()` 프리셋 연동 |
| `src/model.ts` | 수정 | `Meeting` 인터페이스에 회의별 템플릿 덮어쓰기 `aiPresetMode?: AIPresetMode` 추가 |
| `src/main.ts` | 수정 | `Settings`/`DEFAULT`에 `aiPresetMode`, `aiPresets` 추가 및 `onload()` 정규화, `saveAIPresets`/`setAIPresetMode`/`setMeetingPresetMode` 저장, `generateSummaryFor()` 2단계 오케스트레이션 연결 |
| `src/ai-ui.ts` | 수정 | 주 영역 템플릿 선택 드롭다운, 적용된 템플릿·판별 사유 표시, `템플릿 관리` 버튼 연결 |
| `src/views/meeting-settings.ts` | 수정 | `AI 정리` 그룹에 `기본 정리 템플릿` 드롭다운 및 `정리 템플릿 관리` 버튼 추가 |
| `styles.css` | 수정 | 프리셋 목록·섹션 편집기 레이아웃 스타일 (Obsidian CSS 변수 사용, `!important` 금지) |
| `tests/ai-presets.test.ts` | 신규 | 내장 프리셋 정규화, 발췌 빌더, 1단계 라우팅(OpenAI/로컬 목 서버 + 잘못된 ID 폴백), 2단계 동적 섹션 검증·렌더링·빈 섹션 생략·녹음 구간 재생 링크 테스트 |
| `tests/postprocess-delivery.test.ts` | 수정 | 프리셋 전환 시 캐시 분리·기존 노트 보존, 자동 판별 2단계 흐름 통합 테스트 |

---

## 7. 빌더에게 위임하는 사항 (Left to the Builder)

- 내장 10종 프리셋의 세부 한국어 작성 지침 문구(사실 보존·근거 ID 규칙 준수 범위 내).
- `styles.css`의 세부 여백·그리드 비율(커뮤니티 심사 규칙 및 다크/라이트 테마 대응 범위 내).
- `src/ai-presets.ts` 내부 헬퍼 함수 분리 구조 및 오류 메시지 문구.
- `npm run lint:community`, `npm run build`, `npm test`, `npm run test:worker`, `npm run package:distribution` 검증 구성.
