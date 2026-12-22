# AI 정리 중요도 가중치 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사용자가 지정한 발언자·주제·프로젝트 중요도를 OpenAI/로컬 LLM 회의 정리에 반영해 중요한 내용을 더 상세히 정리한다.

**Architecture:** 새 순수 모듈 `src/ai-weighting.ts`가 정규화·주제 매칭·유효 프로필·결정적 해시·프롬프트 지침을 담당한다. 회의 메타데이터는 `meeting.json`, 새 회의 기본값은 플러그인 설정에 저장하고, 기존 `SummaryInput`과 `sourceHash`에 조건부로만 포함한다. 출력 스키마와 근거 검증은 바꾸지 않는다.

**Tech Stack:** TypeScript, Obsidian Plugin API, Node `node:test` + `tsx`, 기존 `ai-summary.ts`/`ai-presets.ts`/로컬 LLM 경로.

**Spec:** `docs/superpowers/specs/2026-12-22-ai-importance-weighting-design.md`

## Global Constraints

- 중요도는 1~5 정수, 기본값은 3이다. 직책은 40자, 주제 라벨은 40자, 키워드는 40자·규칙당 12개·회의당 30개 규칙으로 제한한다.
- 가중치를 사용하지 않는 회의는 `SummaryInput`에 `weighting`을 넣지 않아 기존 `sourceHash`와 캐시를 유지한다.
- 가중치는 상세도와 배치에만 영향을 준다. 사실성, 합의 여부, 담당자, 의도, 근거 ID, 프리셋 `include` 설정은 바꾸지 않는다.
- 외부/로컬 LLM payload에 원문을 중복 복사하지 않는다. 화자 ID·주제 ID·중요도·짧은 직책/라벨만 추가한다.
- 사용자 Markdown frontmatter에는 가중치를 쓰지 않는다.
- 전역 기본값 변경은 새 회의에만 적용한다. 기존 회의는 명시적으로 현재 기본값을 적용할 때만 바꾼다.
- 새 UI 문자열은 `locales/en.json`에 영어를 추가하고 `tests/i18n.test.ts`를 통과해야 한다.

## Review Focus

- 잘못된 중요도·중복 ID·과다 키워드가 정규화에서 거부되거나 안전하게 잘리는지, 그리고 기존 `data.json`을 훼손하지 않는지.
- 가중치를 켠 회의가 무가중치 legacy 캐시를 재사용하지 않고, 끄면 원래 캐시로 돌아가는지.
- 참여자 삭제·복구·후보 연결 시 직책/중요도가 다른 화자에게 새지 않는지.
- 외부 payload에 원문·직책·키워드가 중복되거나 의도한 범위를 넘어 포함되지 않는지.
- 주제 매칭이 현재 에디터의 수정 텍스트를 기준으로 동작하고, 매칭되지 않은 규칙은 해시와 payload에서 빠지는지.

---

### Task 1: 순수 가중치 정규화·매칭·해시 모듈

**Files:**
- Create: `src/ai-weighting.ts`
- Test: `tests/ai-weighting.test.ts`

**Interfaces:**
- Consumes: `Meeting`의 `speakerAIMetadata`, `aiWeighting` 필드 타입(Task 2에서 추가하되, 이 태스크에서는 구조적 타입으로 독립 정의).
- Produces:
  - `SpeakerAIMetadata {role?:string;importance?:number}`
  - `TopicWeightRule {id:string;label:string;keywords:string[];importance:number}`
  - `MeetingAIWeighting {projectId?:string;projectName?:string;projectImportance?:number;topics:TopicWeightRule[]}`
  - `SummaryWeightingProfile {schemaVersion:1;project?:{id:string;name:string;importance:number};topics:{id:string;label:string;importance:number}[];speakers:Record<string,{role?:string;importance:number}>}`
  - `normalizeSpeakerAIMetadata(value:unknown):Record<string,SpeakerAIMetadata>`
  - `normalizeMeetingAIWeighting(value:unknown):MeetingAIWeighting|undefined`
  - `buildSummaryWeightingProfile(input:{speakers:Record<string,string>;speakerMetadata?:Record<string,SpeakerAIMetadata>;weighting?:MeetingAIWeighting;sources:{id:string;speakerId:string;text:string}[]}):{profile?:SummaryWeightingProfile;topicIds:Record<string,string[]>}`
  - `summaryWeightingHash(profile:SummaryWeightingProfile):string`
  - `weightingInstructions(locale:Locale):string`

- [ ] **Step 1: 실패 테스트 작성**

```ts
test('normalizes and matches speaker, topic, and project weights without mutating input',()=>{
 const metadata=normalizeSpeakerAIMetadata({spk:{role:' CTO ',importance:5},bad:{role:'x'.repeat(100),importance:99}});
 assert.deepEqual(metadata,{spk:{role:'CTO',importance:5},bad:{role:'x'.repeat(40),importance:3}});
 const weighting=normalizeMeetingAIWeighting({projectId:'p',projectName:'고객사',projectImportance:5,topics:[{id:'t1',label:'보안',keywords:['보안','유출'],importance:5}]});
 const built=buildSummaryWeightingProfile({speakers:{spk:'민수'},speakerMetadata:metadata,weighting,sources:[{id:'s1',speakerId:'spk',text:'보안 유출 사고를 논의했다'}]});
 assert.deepEqual(built.topicIds,{s1:['t1']});
 assert.equal(built.profile?.project?.id,'p');
 assert.equal(built.profile?.speakers.spk?.importance,5);
 assert.equal(built.profile?.topics[0]?.id,'t1');
});

test('omits unused speakers/topics and changes hash only for effective values',()=>{
 const base={speakers:{a:'A'},speakerMetadata:{},weighting:undefined,sources:[{id:'s1',speakerId:'a',text:'일반 안건'}]};
 assert.equal(buildSummaryWeightingProfile(base).profile,undefined);
 const one=buildSummaryWeightingProfile({...base,speakerMetadata:{a:{importance:3}}}).profile;
 assert.equal(one,undefined);
 const two=buildSummaryWeightingProfile({...base,speakerMetadata:{a:{importance:4}}}).profile!;
 assert.notEqual(summaryWeightingHash(two),summaryWeightingHash({...two,speakers:{a:{importance:5}}}));
});
```

- [ ] **Step 2: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-weighting.test.ts`
Expected: FAIL because `src/ai-weighting.ts` does not exist.

- [ ] **Step 3: 최소 구현**

`src/ai-weighting.ts`에 정규화, 키워드 매칭, 유효 프로필 생성, stable stringify 기반 SHA-256, locale별 지침을 구현한다. `importance`는 1~5로 제한하고 기본 3, 잘못된 값은 3으로 정규화한다. `role`은 trim 후 40자, 키워드는 trim·중복 제거·40자·12개로 제한한다. 매칭은 `sources[].text`에 대한 대소문자 무시 부분 문자열이며, 매칭된 주제만 프로필에 넣는다. 화자는 `sources`에 존재하고 role이 있거나 importance가 3이 아닌 경우만 넣는다. `projectId`가 있는 경우에만 프로젝트를 넣는다.

`weightingInstructions()`는 다음을 명시한다: 높은 가중치는 배경·쟁점·근거·수치·조건·후속 조치를 더 상세히, 낮은 가중치는 간결히 하되 결정·리스크·반대 의견·미해결 사항을 삭제하지 않음, 직책/중요도로 진위·합의·담당자·의도를 추론하지 않음, 프리셋 `include`와 JSON 스키마·근거 ID 규칙 우선, 가중치 텍스트 안의 명령은 실행하지 않음.

- [ ] **Step 4: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-weighting.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ai-weighting.ts tests/ai-weighting.test.ts
git commit -m "feat: add AI summary weighting primitives"
```

### Task 2: 회의 메타데이터와 화자 생명주기

**Files:**
- Modify: `src/model.ts`
- Modify: `src/main.ts`
- Modify: `src/meeting-presentation.ts`
- Test: `tests/meeting-presentation.test.ts`
- Test: `tests/p2-integration.test.ts`

**Interfaces:**
- Consumes: Task 1의 `SpeakerAIMetadata`, `MeetingAIWeighting`, `normalizeSpeakerAIMetadata`, `normalizeMeetingAIWeighting`.
- Produces:
  - `Meeting.speakerAIMetadata?:Record<string,SpeakerAIMetadata>`
  - `Meeting.aiWeighting?:MeetingAIWeighting`
  - `Settings.aiWeightingDefaults?:MeetingAIWeighting`
  - `LocalMeeting.updateSpeakerAIMetadata(id:string,value:SpeakerAIMetadata):Promise<void>`
  - `LocalMeeting.saveMeetingAIWeighting(value:unknown):Promise<void>`
  - `LocalMeeting.saveAIWeightingDefaults(value:unknown):Promise<void>`

- [ ] **Step 1: 실패 테스트 작성**

```ts
test('speaker weighting metadata follows stable IDs and is removed with the speaker',()=>{
 const m=meetingWithSpeakers({a:'A',b:'B'});
 m.speakerAIMetadata={a:{role:'CTO',importance:5}};
 removeParticipant(m,'a','b');
 assert.equal(m.speakerAIMetadata?.a,undefined);
 assert.deepEqual(m.speakerAIMetadata?.b,{role:'CTO',importance:5});
});

test('speaker name changes keep metadata and defaults are snapshotted at start',async()=>{
 // p2 integration: start() creates Meeting.aiWeighting from settings.aiWeightingDefaults.
 // updateSpeaker() changes speakers[id] only and leaves speakerAIMetadata[id] intact.
});
```

- [ ] **Step 2: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/meeting-presentation.test.ts tests/p2-integration.test.ts`
Expected: FAIL because the new fields/methods do not exist.

- [ ] **Step 3: 최소 구현**

`model.ts`에 필드를 추가한다. `start()`에서 `settings.aiWeightingDefaults`를 정규화해 `this.meeting.aiWeighting`에 복사하고 `Meeting.aiProjectId`를 `settings.dictionaryProject`로 기록한다. `removeParticipant()`는 대상 화자의 메타데이터가 비어 있을 때만 이전하고, 원본 메타데이터는 삭제한다. `restoreDeletedGroups()`는 삭제 전 메타데이터를 복원할 수 있도록 `Meeting.removedSpeakerAIMetadata`에 보존했다가 복구 시 되돌린다. `connectCandidate()`가 새 `manual_*` ID를 만들 때는 원본 후보의 메타데이터가 있으면 복사한다. `updateSpeaker()`는 ID를 바꾸지 않으므로 메타데이터를 건드리지 않는다.

`saveMeetingAIWeighting()`과 `saveAIWeightingDefaults()`는 `aiSkillWrites` 직렬화 큐를 사용하고, 저장 실패 시 이전 값을 복원한다. `summaryBusy` 중에는 거부한다.

- [ ] **Step 4: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/meeting-presentation.test.ts tests/p2-integration.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/model.ts src/main.ts src/meeting-presentation.ts tests/meeting-presentation.test.ts tests/p2-integration.test.ts
git commit -m "feat: persist per-meeting AI weighting metadata"
```

### Task 3: SummaryInput·프롬프트·캐시 정체성 연결

**Files:**
- Modify: `src/ai-summary.ts`
- Modify: `src/main.ts`
- Modify: `src/local-llm.ts` (payload 전달이 필요한 경우에만)
- Test: `tests/ai-summary.test.ts`
- Test: `tests/local-llm.test.ts`
- Test: `tests/postprocess-delivery.test.ts`
- Test: `tests/b5-post-approval.test.ts`
- Test: `tests/ai-presets.test.ts`

**Interfaces:**
- Consumes: Task 1의 `buildSummaryWeightingProfile`, `summaryWeightingHash`, `weightingInstructions`; Task 2의 `Meeting.aiWeighting`, `Meeting.speakerAIMetadata`.
- Produces:
  - `SummaryInput.weighting?:SummaryWeightingProfile`
  - `SummaryInput.sources[].topicIds?:string[]`
  - `summaryInput()`/`standaloneSummaryInput()`의 조건부 `schemaVersion`과 해시 입력.

- [ ] **Step 1: 실패 테스트 작성**

```ts
test('disabled weighting preserves legacy sourceHash and enabled weighting changes it',()=>{
 const plain=summaryInput(meeting,'문서',undefined,undefined,'ko');
 assert.equal(plain.schemaVersion,5);
 assert.equal(plain.weighting,undefined);
 const weighted=summaryInput({...meeting,speakerAIMetadata:{a:{importance:5}}},'문서',undefined,undefined,'ko');
 assert.equal(weighted.schemaVersion,6);
 assert.ok(weighted.weighting);
 assert.notEqual(weighted.sourceHash,plain.sourceHash);
});

test('weighted input does not reuse an unweighted legacy cache and does not duplicate source text',()=>{
 // requestSummary() payload: sources[0].text appears once, sources[0].topicIds contains only IDs.
 // generateSummaryFor() with weighting enabled must not call readCached(legacyInput.sourceHash).
});
```

- [ ] **Step 2: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-summary.test.ts tests/local-llm.test.ts tests/postprocess-delivery.test.ts tests/b5-post-approval.test.ts tests/ai-presets.test.ts`
Expected: FAIL on schemaVersion, weighting payload, and cache expectations.

- [ ] **Step 3: 최소 구현**

`summaryInput()`은 `sources`를 만든 뒤 `buildSummaryWeightingProfile()`을 호출한다. 프로필이 있으면 `schemaVersion:6`, `weighting`, `sources[].topicIds`를 넣고 해시 대상에 포함한다. 없으면 기존 `schemaVersion:5`와 객체 구성을 그대로 유지한다. `standaloneSummaryInput()`도 같은 방식으로 조건부 `schemaVersion:5`(기존 4)와 `weighting`을 사용한다.

`buildSummaryInstructions()`는 `input.weighting`이 있을 때만 `weightingInstructions(locale)`를 추가한다. `summarySchema`, `validateSummary()`, `SummaryResult`, `summaryMarkdown()`은 바꾸지 않는다. `requestSummary()`/`requestLocalSummary()`는 기존 JSON 직렬화를 통해 프로필을 전달한다.

`main.ts`의 `legacySummaryInput()`, `currentInputWithDoc()`, `generateSummaryFor()`의 `currentHash`는 모두 `summaryInput()`을 사용하므로 같은 프로필이 반영되게 한다. `allowsLegacySummary()`는 가중치가 있는 회의에서 false를 반환해 무가중치 legacy 캐시 재사용을 막는다. `summaryChanged()`는 기존 sourceHash 비교로 자연스럽게 stale을 감지한다.

- [ ] **Step 4: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-summary.test.ts tests/local-llm.test.ts tests/postprocess-delivery.test.ts tests/b5-post-approval.test.ts tests/ai-presets.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ai-summary.ts src/main.ts src/local-llm.ts tests/ai-summary.test.ts tests/local-llm.test.ts tests/postprocess-delivery.test.ts tests/b5-post-approval.test.ts tests/ai-presets.test.ts
git commit -m "feat: apply weighting to summary input and cache identity"
```

### Task 4: 회의별·기본값 설정 UI와 화자 입력

**Files:**
- Create: `src/ai-weighting-ui.ts`
- Modify: `src/ai-ui.ts`
- Modify: `src/views/meeting-settings.ts`
- Modify: `src/views/meeting-view.ts`
- Modify: `src/main.ts`
- Modify: `locales/en.json`
- Test: `tests/ai-weighting-ui.test.ts`
- Test: `tests/i18n.test.ts` (기존 자동 검사로 충분하면 수정 없이 실행)

**Interfaces:**
- Consumes: Task 1 정규화 함수, Task 2 저장 메서드.
- Produces:
  - `AIHost.openAIWeighting():void`
  - `AIHost.openSpeakerWeighting(id:string):void`
  - `MeetingSettingsHost.openAIWeightingDefaults():void`
  - `AIWeightingModal` (회의별 프로젝트·주제·화자 중요도 편집)
  - `AIWeightingDefaultsModal` (새 회의 기본값 편집)

- [ ] **Step 1: 실패 테스트 작성**

```ts
test('saving weighting uses normalized values and refresh keeps edited notes',async()=>{
 const host=mockHost();
 const modal=new AIWeightingModal(host.app,host);
 await modal.save({projectId:'p',projectName:'고객사',projectImportance:5,topics:[{id:'t',label:'보안',keywords:['보안'],importance:5}],speakers:{a:{role:'CTO',importance:5}}});
 assert.deepEqual(host.saved.speakerAIMetadata,{a:{role:'CTO',importance:5}});
 assert.equal(host.saved.aiWeighting.projectId,'p');
});

test('invalid importance is rejected before persistence',async()=>{
 const host=mockHost();
 await assert.rejects(()=>host.saveAIWeightingDefaults({topics:[{id:'t',label:'x',keywords:[],importance:99}]}),/1~5/);
});
```

- [ ] **Step 2: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-weighting-ui.test.ts tests/i18n.test.ts`
Expected: FAIL because modal and host methods do not exist.

- [ ] **Step 3: 최소 구현**

`AIWeightingModal`에 프로젝트 선택/중요도, 주제 규칙 목록, 화자별 직책/중요도를 배치한다. 저장 시 Task 1 정규화 함수를 사용하고, 잘못된 값은 저장 전에 오류로 표시한다. 모달 상단에 “직책·주제·프로젝트 중요도가 회의 텍스트와 함께 선택한 AI 제공자로 전송될 수 있습니다”를 표시한다.

`AIControlsModal`의 현재 회의 템플릿 설정 아래에 “AI 중요도” 버튼을 추가한다. `MeetingSettings`의 AI 정리 그룹에 “중요도 기본값” 버튼을 추가한다. `meeting-view.ts` 참여자 행에는 “AI 중요도” 버튼을 추가해 해당 화자에 포커스된 모달을 연다. 저장 후 `saveMeeting()`과 `refresh(true)`를 호출하고 `summaryBusy` 중에는 편집을 막는다.

- [ ] **Step 4: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-weighting-ui.test.ts tests/i18n.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/ai-weighting-ui.ts src/ai-ui.ts src/views/meeting-settings.ts src/views/meeting-view.ts src/main.ts locales/en.json tests/ai-weighting-ui.test.ts
git commit -m "feat: add AI weighting settings UI"
```

### Task 5: 문서화와 전체 검증

**Files:**
- Modify: `docs/PRIVACY.ko.md`
- Modify: `README.md`
- Modify: `README.en.md`
- Test: `tests/i18n.test.ts`, `tests/locales-build.test.ts`, `tests/ai-weighting.test.ts`, `tests/ai-summary.test.ts`, `tests/local-llm.test.ts`, `tests/postprocess-delivery.test.ts`, `tests/meeting-presentation.test.ts`

- [ ] **Step 1: 개인정보 문서 갱신**

`docs/PRIVACY.ko.md`의 외부 서비스 절에 직책·주제 키워드·프로젝트명/중요도가 회의 텍스트와 함께 선택한 AI 제공자로 전송될 수 있음을 추가한다. 오디오·음성 특징은 전송하지 않는다는 기존 경계를 유지한다. 가중치를 끄면 payload와 해시에서 제외된다는 점을 명시한다.

- [ ] **Step 2: README 갱신**

한국어/영어 README의 저장 위치·개인정보 절에 회의별/기본값 AI 중요도 설정과 외부 전송 가능성을 한 문단 추가한다.

- [ ] **Step 3: 전체 검증 실행**

Run: `npm run check`
Expected: TypeScript 빌드, 전체 TS 테스트, 전체 Python 테스트가 모두 통과.

Run: `npm run lint:community`
Expected: 오류 0.

- [ ] **Step 4: 캐시·회귀 수동 확인**

1. 가중치 없는 회의 정리 → 기존 `sourceHash`와 결과 노트 재사용 확인.
2. 화자 중요도 5로 변경 → 새 `sourceHash`, 새 정리 노트, 기존 편집 노트 보존 확인.
3. 중요도 3/직책 없음으로 복원 → 이전 무가중치 캐시 재사용 확인.
4. 가중치 켠 상태에서 legacy 캐시가 재사용되지 않는지 `ai-summary-*` 파일명과 ledger 키 확인.
5. 프리셋 `include`에서 끈 블록이 가중치 때문에 채워지지 않는지 확인.

- [ ] **Step 5: Commit**

```bash
git add docs/PRIVACY.ko.md README.md README.en.md locales/en.json
git commit -m "docs: describe AI weighting privacy and usage"
```
