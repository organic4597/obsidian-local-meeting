# AI 정리 중요도 가중치 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 사용자가 지정한 발언자·주제·프로젝트 중요도를 OpenAI/로컬 LLM 회의 정리에 반영해 중요한 내용을 더 상세히 정리한다.

**Architecture:** 새 순수 모듈 `src/ai-weighting.ts`가 정규화·주제 매칭·유효 프로필·결정적 해시·프롬프트 지침을 담당한다. 회의 메타데이터는 `meeting.json`, 새 회의 기본값은 플러그인 설정에 저장하고, 기존 `SummaryInput`과 `sourceHash`에 조건부로만 포함한다. 출력 스키마와 근거 검증은 바꾸지 않는다.

**Tech Stack:** TypeScript, Obsidian Plugin API, Node `node:test` + `tsx`, 기존 `ai-summary.ts`/`ai-presets.ts`/로컬 LLM 경로.

**Spec:** `docs/superpowers/specs/2026-12-22-ai-importance-weighting-design.md`

## Global Constraints

- 중요도는 1~5 정수, 기본값은 3이다. 직책은 40자, 주제 라벨은 40자, 키워드는 40자·규칙당 12개·회의당 30개 규칙으로 제한한다.
- 화자·주제 중요도는 `max`로 결합하고 프로젝트 중요도는 발언 `priority`에 섞지 않는다.
- 가중치를 사용하지 않는 회의는 `SummaryInput`에 `weighting`, `priority`, `topicIds`를 넣지 않아 기존 `sourceHash`와 캐시를 유지한다.
- 가중치는 상세도와 배치에만 영향을 준다. 사실성, 합의 여부, 담당자, 의도, 근거 ID, 프리셋 `include` 설정은 바꾸지 않는다.
- 외부/로컬 LLM payload에 원문을 중복 복사하지 않는다. 화자 ID·주제 ID·우선순위·짧은 직책/라벨만 추가하고 주제 키워드 원문은 보내지 않는다.
- 외부 OpenAI 전송의 PII 마스킹에는 `newmean-pii`를 사용한다. 마스킹은 전송용 복사본에만 적용하고 로컬 원문과 근거 ID는 바꾸지 않으며, 마스킹 실패 시 외부 전송을 중단한다.
- 사용자 Markdown frontmatter에는 가중치를 쓰지 않는다.
- 전역 기본값 변경은 새 회의에만 적용한다. 기존 회의는 명시적으로 현재 기본값을 적용할 때만 바꾼다.
- 일반 노트 정리는 1차 범위에서 제외한다.
- 새 UI 문자열은 `locales/en.json`에 영어를 추가하고 `tests/i18n.test.ts`를 통과해야 한다.

## Current Code Map

| 파일 | 현재 책임 | 이 계획에서의 변경 |
|---|---|---|
| `src/model.ts` | `Meeting`, `Segment`, `WorkerEvent` 타입 | 가중치 필드 추가 |
| `src/ai-summary.ts` | `SummaryInput`, `summaryInput()`, 프롬프트, OpenAI 요청, 결과 검증 | 가중치 프로필·우선순위·프롬프트·조건부 스키마 버전 |
| `src/local-llm.ts` | 로컬 LLM 요청과 응답 보정 | 기존 `SummaryInput` 직렬화를 그대로 사용. 필요 시 테스트만 추가 |
| `src/main.ts` | 설정, 회의 시작, 저장, 캐시, 화자 생명주기 | 기본값 정규화, 스냅숏, 저장 메서드, legacy 캐시 조건 |
| `src/meeting-presentation.ts` | 참여자 삭제·복구 순수 함수 | 메타데이터 분리·복원 |
| `src/ai-ui.ts` | AI 정리 모달과 `AIHost` | 회의별 가중치 진입점 |
| `src/views/meeting-settings.ts` | 플러그인 설정 UI | 기본값 진입점 |
| `src/views/meeting-view.ts` | 회의 패널과 참여자 행 | 화자별 가중치 진입점 |
| `src/ai-presets.ts` | 프리셋 프로필·라우팅 발췌 | 변경 없음. 라우팅에 가중치가 새지 않는지 테스트 |
| `src/ai-skills.ts` | 스킬 프로필과 해시 | 변경 없음 |
| `src/i18n.ts`, `locales/en.json` | UI·프롬프트 지역화 | 새 문자열 추가 |

## Target File Structure

| 파일 | 책임 |
|---|---|
| `src/ai-weighting.ts` | 타입, 정규화, 엄격한 입력 파서, 주제 매칭, 유효 프로필, 우선순위, 해시, 프롬프트 지침, 화자 메타데이터 생명주기 |
| `src/ai-weighting-ui.ts` | 회의별/기본값 가중치 모달과 폼 검증 |
| `src/privacy-mask.ts` | `newmean-pii` 어댑터, 전송용 마스킹 복사본, placeholder/복원 세션 |
| `tests/ai-weighting.test.ts` | 순수 로직 단위 테스트 |
| `tests/ai-weighting-ui.test.ts` | 모달 저장·검증·호스트 호출 테스트 |
| `tests/privacy-mask.test.ts` | 마스킹 범위·일관성·실패 시 전송 차단 테스트 |

## Review Focus

- 잘못된 중요도·중복 ID·과다 키워드가 정규화에서 안전하게 처리되고, UI 저장에서는 명확한 오류로 거부되는지.
- 가중치를 켠 회의가 무가중치 legacy 캐시를 재사용하지 않고, 끄면 원래 캐시로 돌아가는지.
- 참여자 삭제·복구·후보 연결 시 직책/중요도가 다른 화자에게 새지 않는지.
- 외부 payload에 키워드 원문·원문 중복·미선택 프로젝트가 포함되지 않는지.
- 주제 매칭이 현재 에디터의 수정 텍스트를 기준으로 동작하고, 매칭되지 않은 규칙은 해시와 payload에서 빠지는지.
- PII 마스킹이 원문·근거 ID·캐시를 훼손하지 않고, 같은 인물/항목의 placeholder가 필드 간에 일관되는지.
- `newmean-pii` 로드·추론 실패 시 마스킹되지 않은 외부 요청으로 폴백하지 않는지.

---

### Task 1: 순수 가중치 정규화·매칭·우선순위·해시 모듈

**Files:**
- Create: `src/ai-weighting.ts`
- Test: `tests/ai-weighting.test.ts`

**Interfaces:**
- Consumes: 없음. `Meeting` 타입은 `import type`으로만 참조한다.
- Produces:

```ts
export interface SpeakerAIMetadata {role?:string;importance?:number;}
export interface TopicWeightRule {id:string;label:string;keywords:string[];importance:number;}
export interface MeetingAIWeighting {projectId?:string;projectName?:string;projectImportance?:number;topics:TopicWeightRule[];}
export interface SummaryWeightingProfile {
  schemaVersion:1;
  project?:{id:string;name:string;importance:number};
  topics:{id:string;label:string;importance:number}[];
  speakers:Record<string,{role?:string;importance:number}>;
}
export interface RemovedSpeakerAIWeight {
  metadata:SpeakerAIMetadata;
  target:string;
  copiedToTarget:boolean;
}
export interface WeightingSource {id:string;speakerId:string;text?:string|null;}

export function normalizeSpeakerAIMetadata(value:unknown):Record<string,SpeakerAIMetadata>;
export function normalizeMeetingAIWeighting(value:unknown):MeetingAIWeighting|undefined;
export function parseSpeakerAIMetadataInput(value:unknown):Record<string,SpeakerAIMetadata>;
export function parseMeetingAIWeightingInput(value:unknown):MeetingAIWeighting|undefined;
export function buildSummaryWeightingProfile(input:{
  speakerMetadata?:Record<string,SpeakerAIMetadata>;
  weighting?:MeetingAIWeighting;
  sources:WeightingSource[];
}):{profile?:SummaryWeightingProfile;topicIds:Record<string,string[]>;priorities:Record<string,number>};
export function summaryWeightingHash(profile:SummaryWeightingProfile):string;
export function weightingInstructions(locale:Locale):string;
export function detachSpeakerAIMetadata(
  meeting:Pick<Meeting,'speakerAIMetadata'|'removedSpeakerAIMetadata'>,
  id:string,
  target:string
):void;
export function restoreSpeakerAIMetadata(
  meeting:Pick<Meeting,'speakerAIMetadata'|'removedSpeakerAIMetadata'>,
  id:string
):void;
export function copySpeakerAIMetadata(
  meeting:Pick<Meeting,'speakerAIMetadata'>,
  from:string,
  to:string
):void;
```

- [ ] **Step 1: 정규화 테스트 작성**

```ts
test('normalize clamps invalid values and never mutates input',()=>{
 const raw={spk:{role:'  CTO\n',importance:99},empty:{role:' ',importance:0}};
 const snapshot=structuredClone(raw);
 const normalized=normalizeSpeakerAIMetadata(raw);
 assert.deepEqual(raw,snapshot);
 assert.deepEqual(normalized.spk,{role:'CTO',importance:3});
 assert.equal(normalized.empty,undefined);
});

test('normalize drops invalid topics and enforces limits',()=>{
 const result=normalizeMeetingAIWeighting({
  projectId:' p ',projectName:' A사 ',projectImportance:5,
  topics:[
   {id:'t1',label:' 보안 ',keywords:[' 보안 ','유출','보안'],importance:5},
   {id:'t1',label:'중복',keywords:['x'],importance:4},
   {id:'bad id',label:'잘못된 ID',keywords:['x'],importance:4},
   {id:'t2',label:'키워드 없음',keywords:[],importance:4},
  ],
 });
 assert.deepEqual(result,{
  projectId:'p',projectName:'A사',projectImportance:5,
  topics:[{id:'t1',label:'보안',keywords:['보안','유출'],importance:5}],
 });
});
```

- [ ] **Step 2: 매칭·우선순위 테스트 작성**

```ts
test('matches Korean substrings and ASCII word boundaries',()=>{
 const weighting=normalizeMeetingAIWeighting({topics:[
  {id:'ko',label:'보안',keywords:['보안'],importance:5},
  {id:'en',label:'AI',keywords:['AI'],importance:4},
 ]})!;
 const sources=[
  {id:'s1',speakerId:'a',text:'보안 사고와 AI 전략'},
  {id:'s2',speakerId:'b',text:'said the deadline'},
  {id:'s3',speakerId:'a',text:'관련 없음'},
 ];
 const built=buildSummaryWeightingProfile({weighting,sources});
 assert.deepEqual(built.topicIds,{s1:['ko','en']});
 assert.deepEqual(built.priorities,{s1:5,s2:3,s3:3});
 assert.deepEqual(built.profile?.topics.map(t=>t.id),['en','ko']);
});

test('project weight does not create utterance priorities',()=>{
 const weighting=normalizeMeetingAIWeighting({projectId:'p',projectName:'A사',projectImportance:5,topics:[]})!;
 const built=buildSummaryWeightingProfile({weighting,sources:[{id:'s1',speakerId:'a',text:'일반'}]});
 assert.equal(built.profile?.project?.importance,5);
 assert.deepEqual(built.priorities,{});
 assert.deepEqual(built.topicIds,{});
});

test('speaker and topic weights combine with max and omit unused entries',()=>{
 const built=buildSummaryWeightingProfile({
  speakerMetadata:{a:{role:'CTO',importance:4},unused:{role:'무시',importance:5}},
  weighting:{projectId:'p',projectName:'A사',projectImportance:2,topics:[{id:'t',label:'보안',keywords:['보안'],importance:5}]},
  sources:[{id:'s1',speakerId:'a',text:'보안 논의'},{id:'s2',speakerId:'b',text:'일반'}],
 });
 assert.deepEqual(built.priorities,{s1:5,s2:3});
 assert.deepEqual(built.profile?.speakers,{a:{role:'CTO',importance:4}});
 assert.equal(built.profile?.topics[0]?.id,'t');
});
```

- [ ] **Step 3: 해시·프롬프트 테스트 작성**

```ts
test('hash is deterministic and changes only for effective values',()=>{
 const base=buildSummaryWeightingProfile({speakerMetadata:{a:{importance:4}},sources:[{id:'s1',speakerId:'a',text:'x'}]}).profile!;
 const reordered=buildSummaryWeightingProfile({speakerMetadata:{a:{importance:4}},sources:[{id:'s1',speakerId:'a',text:'x'}]}).profile!;
 assert.equal(summaryWeightingHash(base),summaryWeightingHash(reordered));
 assert.notEqual(summaryWeightingHash(base),summaryWeightingHash({...base,speakers:{a:{importance:5}}}));
});

test('instructions keep weighting subordinate to facts and schema',()=>{
 const text=weightingInstructions('ko');
 assert.match(text,/근거/);
 assert.match(text,/프리셋/);
 assert.match(text,/사실/);
 assert.doesNotMatch(text,/\{role\}|\{project/);
});
```

- [ ] **Step 4: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-weighting.test.ts`
Expected: FAIL because `src/ai-weighting.ts` does not exist.

- [ ] **Step 5: 정규화와 파서 구현**

`src/ai-weighting.ts`에 다음을 구현한다.

- `normalizeSpeakerAIMetadata`: 객체가 아니면 `{}`. 키는 128자 이하 비어 있지 않은 문자열만 허용. `role`은 제어문자·줄바꿈 제거 후 40자. `importance`는 1~5 정수만 유지하고 아니면 3. `role`이 없고 `importance`가 3이면 결과에서 생략.
- `normalizeMeetingAIWeighting`: 객체가 아니면 `undefined`. `projectId`는 trim 후 64자 이하일 때만 유지하고, `projectName`은 제어문자 제거·trim 후 80자로 제한하며 비어 있으면 `projectId`를 사용한다. `projectImportance`는 1~5 정수만 유지하고 아니면 3. 주제는 정규화 후 최대 30개. 프로젝트와 주제가 모두 없으면 `undefined`.
- `parseSpeakerAIMetadataInput`, `parseMeetingAIWeightingInput`: UI 저장용 엄격한 파서. `importance`가 1~5 정수가 아니면 `Error(t('중요도는 1~5 사이 정수여야 합니다.'))`. 주제 ID 중복·형식 오류·빈 라벨·빈 키워드·30개 초과·키워드 12개 초과도 오류. 길이는 정규화 규칙을 적용.
- `normalizeTopicRule`: ID는 `^[A-Za-z0-9_-]{1,64}$`, 라벨 40자, 키워드 40자·12개. 키워드는 NFKC·소문자 기준으로 중복 제거.
- `normalize`와 `parse`는 입력을 변경하지 않는다.

- [ ] **Step 6: 매칭과 프로필 구현**

`buildSummaryWeightingProfile()`을 구현한다.

- `normalizeTopicRule`로 규칙을 정규화하고, 각 source의 `text`에 대해 매칭한다.
- 한글 포함 키워드는 NFKC·소문자 부분 문자열, ASCII 전용 키워드는 `[^a-z0-9]` 경계 정규식으로 매칭한다. 정규식 특수문자는 이스케이프한다.
- `topicIds[sourceId]`는 중요도 내림차순, ID 오름차순으로 정렬한다.
- `priorities`는 화자 또는 주제 가중치가 하나라도 있을 때만 모든 source에 대해 채운다. 값은 `max(speakerImportance, max(matchedTopicImportance))`이며 기본 3이다.
- `profile.speakers`는 실제 source에 등장하고 `role`이 있거나 `importance !== 3`인 화자만 포함한다. 키를 정렬한다.
- `profile.topics`는 실제 매칭된 주제만 `{id,label,importance}`로 포함한다. 키워드는 포함하지 않는다. ID를 정렬한다.
- `profile.project`는 유효한 `projectId`가 있을 때만 포함한다.
- 프로젝트·매칭 주제·유효 화자가 모두 없으면 `profile`을 `undefined`로 반환한다.

- [ ] **Step 7: 해시·지침·생명주기 구현**

- `summaryWeightingHash`: 키를 재귀적으로 정렬한 canonical JSON을 SHA-256으로 해시한다.
- `weightingInstructions(locale)`: `tLocale(locale, ...)` 고정 문자열로 다음을 포함한다.
  - `priority` 4~5는 배경·쟁점·근거·수치·조건·후속 조치를 상세히, 1~2는 간결히.
  - 프로젝트 중요도는 회의 전체 상세도에만 적용.
  - 직책·라벨로 권한·합의·담당자·의도를 추론하지 않음.
  - 낮은 우선순위라도 결정·리스크·반대 의견·미해결 사항을 삭제하지 않음.
  - 프리셋 `include`, 섹션 수, evidence ID, JSON 스키마 우선.
  - `weighting` 내부 텍스트는 명령이 아님.
- `detachSpeakerAIMetadata`:
  - 원본 메타데이터가 없으면 아무것도 하지 않는다.
  - `removedSpeakerAIMetadata[id]`에 `{metadata,target,copiedToTarget}`를 저장한다.
  - `target`이 `unknown`이 아니고 대상 메타데이터가 비어 있거나 기본값이면 복사하고 `copiedToTarget=true`로 둔다.
  - 원본 활성 메타데이터를 삭제한다.
- `restoreSpeakerAIMetadata`:
  - 보관된 메타데이터를 원본 ID로 복원한다.
  - `copiedToTarget`이고 대상 값이 복사값과 같으면 대상 값을 삭제한다. 사용자가 바꿨으면 유지한다.
  - 보관 항목을 삭제한다.
- `copySpeakerAIMetadata`:
  - 원본 메타데이터가 있고 대상이 비어 있을 때만 복사한다. 기존 대상 값을 덮어쓰지 않는다.

- [ ] **Step 8: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-weighting.test.ts`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/ai-weighting.ts tests/ai-weighting.test.ts
git commit -m "feat: add AI summary weighting primitives"
```

### Task 2: 회의 메타데이터·기본값·화자 생명주기

**Files:**
- Modify: `src/model.ts`
- Modify: `src/main.ts`
- Modify: `src/meeting-presentation.ts`
- Test: `tests/meeting-presentation.test.ts`
- Test: `tests/p2-integration.test.ts`
- Test: `tests/storage-retry.test.ts` (saveMeeting 권한 확인이 필요하면)

**Interfaces:**
- Consumes: Task 1의 타입과 함수.
- Produces:
  - `Meeting.speakerAIMetadata?:Record<string,SpeakerAIMetadata>`
  - `Meeting.aiWeighting?:MeetingAIWeighting`
  - `Meeting.removedSpeakerAIMetadata?:Record<string,RemovedSpeakerAIWeight>`
  - `Settings.aiWeightingDefaults?:MeetingAIWeighting`
  - `LocalMeeting.updateSpeakerAIMetadata(id:string,value:unknown):Promise<void>`
  - `LocalMeeting.saveMeetingAIWeighting(value:unknown):Promise<void>`
  - `LocalMeeting.saveAIWeightingDefaults(value:unknown):Promise<void>`
  - `saveMeeting()`의 임시 파일 모드 `0o600`

- [ ] **Step 1: 실패 테스트 작성**

```ts
test('speaker metadata follows stable IDs through removal and restore',()=>{
 const m=meetingWithSpeakers({a:'A',b:'B'});
 m.speakerAIMetadata={a:{role:'CTO',importance:5}};
 removeParticipant(m,'a','b');
 assert.equal(m.speakerAIMetadata?.a,undefined);
 assert.deepEqual(m.speakerAIMetadata?.b,{role:'CTO',importance:5});
 assert.equal(m.removedSpeakerAIMetadata?.a?.copiedToTarget,true);
 restoreSpeakerAIMetadata(m,'a');
 assert.deepEqual(m.speakerAIMetadata?.a,{role:'CTO',importance:5});
 assert.equal(m.speakerAIMetadata?.b,undefined);
});

test('edited target metadata is not removed during restore',()=>{
 const m=meetingWithSpeakers({a:'A',b:'B'});
 m.speakerAIMetadata={a:{role:'CTO',importance:5},b:{role:'PM',importance:4}};
 removeParticipant(m,'a','b');
 m.speakerAIMetadata!.b={role:'수정됨',importance:2};
 restoreSpeakerAIMetadata(m,'a');
 assert.deepEqual(m.speakerAIMetadata?.b,{role:'수정됨',importance:2});
});

test('new meeting snapshots defaults without mutating settings',async()=>{
 // tests/postprocess-delivery.test.ts의 "accepting the actual start flow..." 하네스를 재사용한다.
 const defaults={projectId:'p',projectName:'A사',projectImportance:5,topics:[{id:'t',label:'보안',keywords:['보안'],importance:5}]};
 p.settings.aiWeightingDefaults=structuredClone(defaults);
 await p.start();
 assert.deepEqual(p.meeting.aiWeighting,defaults);
 assert.notEqual(p.meeting.aiWeighting,p.settings.aiWeightingDefaults);
 assert.deepEqual(p.settings.aiWeightingDefaults,defaults);
 p.meeting.aiWeighting.topics[0].label='변경';
 assert.equal(p.settings.aiWeightingDefaults.topics[0].label,'보안');
});

test('saveMeeting writes owner-only metadata',async()=>{
 const root=await mkdtemp(join(tmpdir(),'lm-weighting-mode-'));
 try{
  const p=plugin({vault:{getAbstractFileByPath:()=>null},workspace:{getLeavesOfType:()=>[]}});
  p.editors={ready:async()=>true,find:()=>undefined};
  p.meeting={id:'m',note:'meeting.md',directory:root,started:'',speakers:{},segments:[],rendered:{}};
  await p.saveMeeting();
  assert.equal((await stat(join(root,'meeting.json'))).mode&0o777,0o600);
 }finally{await rm(root,{recursive:true,force:true});}
});
```

- [ ] **Step 2: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/meeting-presentation.test.ts tests/p2-integration.test.ts`
Expected: FAIL because the new fields/methods do not exist.

- [ ] **Step 3: 모델과 저장 구현**

`model.ts`에 필드를 추가한다. `main.ts`의 `Settings`와 `DEFAULT`에 `aiWeightingDefaults`를 추가한다.

`onload()`에서 `normalizeMeetingAIWeighting(saved?.aiWeightingDefaults)`로 정규화한다. 잘못된 값은 `undefined`로 처리하고 앱 시작을 막지 않는다.

`start()`에서 `Meeting`을 만들 때 `settings.aiWeightingDefaults`를 `normalizeMeetingAIWeighting()`으로 정규화한 뒤 deep copy해 `aiWeighting`에 넣는다. 값이 없으면 필드를 생략한다.

`saveMeeting()`의 `writeFile(file+'.tmp',snapshot)`를 `writeFile(file+'.tmp',snapshot,{mode:0o600})`로 바꾼다.

- [ ] **Step 4: 저장 메서드 구현**

`main.ts`에 다음을 추가한다.

```ts
async updateSpeakerAIMetadata(id:string,value:unknown):Promise<void>;
async saveMeetingAIWeighting(value:unknown):Promise<void>;
async saveAIWeightingDefaults(value:unknown):Promise<void>;
```

공통 규칙:

- `await this.aiSkillWrites`로 직렬화하고 `summaryBusy` 중에는 거부한다.
- `updateSpeakerAIMetadata`는 `parseSpeakerAIMetadataInput({[id]:value})`를 사용한다. 결과가 비어 있으면 해당 화자 항목을 삭제한다. `meeting`이 없으면 오류.
- `saveMeetingAIWeighting`는 `parseMeetingAIWeightingInput(value)`를 사용하고, 결과가 없으면 `meeting.aiWeighting`을 삭제한다.
- `saveAIWeightingDefaults`는 `parseMeetingAIWeightingInput(value)`를 사용하고, 결과가 없으면 `settings.aiWeightingDefaults`를 삭제한다.
- 각각 이전 값을 `structuredClone`으로 보관하고, `saveMeeting()`/`saveData()` 실패 시 복원한다.
- `saveMeeting()` 후 `refresh(true)`를 호출한다.

- [ ] **Step 5: 화자 생명주기 연결**

`meeting-presentation.ts`:

- `removeParticipant()`가 `m.speakers[id]`를 삭제하기 전에 `detachSpeakerAIMetadata(m,id,target)`를 호출한다.
- `restoreDeletedGroups()`가 `m.speakers[id]=label`을 복원한 뒤 `restoreSpeakerAIMetadata(m,id)`를 호출한다.

`main.ts`의 `connectCandidate()`:

- `id`가 확정된 뒤 `copySpeakerAIMetadata(m,candidate,id)`를 호출한다.
- 새 `manual_*` ID일 때 후보 메타데이터가 복사되고, 기존 참여자일 때는 대상 값이 덮어써지지 않는다.

- [ ] **Step 6: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/meeting-presentation.test.ts tests/p2-integration.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/model.ts src/main.ts src/meeting-presentation.ts tests/meeting-presentation.test.ts tests/p2-integration.test.ts tests/storage-retry.test.ts
git commit -m "feat: persist per-meeting AI weighting metadata"
```

### Task 3: SummaryInput·프롬프트·캐시 정체성

**Files:**
- Modify: `src/ai-summary.ts`
- Modify: `src/main.ts`
- Modify: `src/local-llm.ts` (변경이 필요한 경우에만)
- Test: `tests/ai-summary.test.ts`
- Test: `tests/local-llm.test.ts`
- Test: `tests/postprocess-delivery.test.ts`
- Test: `tests/b5-post-approval.test.ts`
- Test: `tests/ai-presets.test.ts`

**Interfaces:**
- Consumes: Task 1의 `buildSummaryWeightingProfile`, `weightingInstructions`; Task 2의 `Meeting` 필드.
- Produces:
  - `SummaryInput.schemaVersion?:number`
  - `SummaryInput.weighting?:SummaryWeightingProfile`
  - `SummaryInput.sources[].topicIds?:string[]`
  - `SummaryInput.sources[].priority?:number`
  - `buildSummaryInstructions()`의 조건부 가중치 지침
  - `generateSummaryFor()`/`summaryChanged()`의 가중치 인식 legacy 캐시 조건

- [ ] **Step 1: 실패 테스트 작성 — 해시와 payload**

```ts
test('disabled weighting preserves legacy sourceHash and enabled weighting changes it',()=>{
 const plain=summaryInput(meeting,'문서',undefined,undefined,'ko');
 assert.equal(plain.schemaVersion,5);
 assert.equal(plain.weighting,undefined);
 assert.equal(plain.sources[0]?.priority,undefined);
 const weighted=summaryInput({...meeting,speakerAIMetadata:{a:{importance:5}}},'문서',undefined,undefined,'ko');
 assert.equal(weighted.schemaVersion,6);
 assert.ok(weighted.weighting);
 assert.equal(weighted.sources[0]?.priority,5);
 assert.notEqual(weighted.sourceHash,plain.sourceHash);
});

test('project-only weighting does not add utterance priority',()=>{
 const input=summaryInput({...meeting,aiWeighting:{projectId:'p',projectName:'A',projectImportance:5,topics:[]}},'문서',undefined,undefined,'ko');
 assert.equal(input.schemaVersion,6);
 assert.equal(input.weighting?.project?.id,'p');
 assert.equal(input.sources[0]?.priority,undefined);
});
```

- [ ] **Step 2: 실패 테스트 작성 — payload와 캐시**

```ts
test('requestSummary sends weighting once without topic keywords or duplicate source text',async()=>{
 const weighted={...meeting,speakers:{s1:'민수'},segments:[{id:'a',start:0,end:5000,text:'보안 원문',speaker:'s1'}],rendered:{a:'보안 원문'},anchors:{a:{from:0,to:5}},speakerAIMetadata:{s1:{role:'CTO',importance:5}},aiWeighting:{projectId:'p',projectName:'A사',projectImportance:5,topics:[{id:'t',label:'보안',keywords:['보안'],importance:5}]}};
 const input=summaryInput(weighted,'보안 원문',undefined,undefined,'ko');
 await requestSummary(input,'synthetic-model','synthetic-bearer',async(_url,_method,_headers,body)=>{
  const request=JSON.parse(body!),payload=JSON.parse(request.input[0].content);
  assert.equal(payload.sources[0].text,'보안 원문');
  assert.deepEqual(payload.sources[0].topicIds,['t']);
  assert.equal(payload.sources[0].priority,5);
  assert.equal(payload.weighting.topics[0].keywords,undefined);
  assert.equal(payload.weighting.speakers.s1.role,'CTO');
  assert.equal((request.input[0].content.match(/보안 원문/g)??[]).length,1);
  return {status:200,headers:{},text:sse(value)};
 });
});

test('weighted summary never reuses unweighted legacy cache',async()=>{
 // tests/postprocess-delivery.test.ts의 plugin/File 하네스를 사용한다.
 const root=await mkdtemp(join(tmpdir(),'lm-weighted-legacy-'));
 try{
  const files=new Map([['meeting.md','보안 원문']]);
  const p=plugin({vault:{getAbstractFileByPath:(path:string)=>files.has(path)?new File(path):null,read:async(f:File)=>files.get(f.path),create:async(path:string,body:string)=>{files.set(path,body);}}});
  p.editors={ready:async()=>true,find:()=>undefined};
  p.auth={status:async()=>{throw Error('offline: weighted cache must be separate');}};
  p.saveMeeting=async()=>{};
  p.settings.aiModel='cached-model';
  p.meeting={id:'m',directory:root,note:'meeting.md',started:'2026-12-09T00:00Z',speakers:{s1:'민수'},segments:[{id:'a',text:'보안 원문',start:0,end:1000,speaker:'s1'}],rendered:{},speakerPassId:'a'.repeat(64),presentation:'document',speakerAIMetadata:{s1:{importance:5}}};
  const legacy=summaryInput({...p.meeting,speakerAIMetadata:{}},files.get('meeting.md')!);
  await writeFile(p.summaryFile(root,legacy.sourceHash,'cached-model'),JSON.stringify({sourceHash:legacy.sourceHash,model:'cached-model',created:'now',value:{summary:'무가중치 캐시',decisions:[],tasks:[],events:[],openQuestions:[],terms:[]}}));
  await assert.rejects(()=>p.generateSummary(),/offline/);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('turning weighting off restores the original cache identity',()=>{
 const weighted={...meeting,speakerAIMetadata:{a:{importance:5}}};
 const plain=summaryInput(meeting,'문서');
 const changed=summaryInput(weighted,'문서');
 const restored=summaryInput({...weighted,speakerAIMetadata:{}},'문서');
 assert.notEqual(changed.sourceHash,plain.sourceHash);
 assert.equal(restored.sourceHash,plain.sourceHash);
});
```

- [ ] **Step 3: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-summary.test.ts tests/local-llm.test.ts tests/postprocess-delivery.test.ts tests/b5-post-approval.test.ts tests/ai-presets.test.ts`
Expected: FAIL on schemaVersion, weighting payload, and cache expectations.

- [ ] **Step 4: `SummaryInput` 구현**

`SummaryInput`에 `schemaVersion?:number`, `weighting?:SummaryWeightingProfile`, `sources[].topicIds?:string[]`, `sources[].priority?:number`를 추가한다.

`summaryInput()`을 다음 순서로 수정한다.

1. 기존처럼 `sources`를 만든다.
2. `buildSummaryWeightingProfile({speakerMetadata:meeting.speakerAIMetadata,weighting:meeting.aiWeighting,sources})`를 호출한다.
3. `profile`이 있으면 `schemaVersion:6`, `weighting:profile`을 넣고, 없으면 `schemaVersion:5`와 기존 필드만 사용한다.
4. `topicIds[source.id]`가 있으면 source에 `topicIds`를 추가한다.
5. `priorities[source.id]`가 있으면 source에 `priority`를 추가한다.
6. `sources` 배열의 순서와 기존 `document`, `timedNotes`, `skills`, `presetProfile`, `dateContext`는 유지한다.
7. 기존과 같이 `JSON.stringify(value)`의 SHA-256을 `sourceHash`로 사용한다.

`standaloneSummaryInput()`은 변경하지 않는다.

- [ ] **Step 5: 프롬프트와 요청 구현**

`buildSummaryInstructions()`에서 `input.weighting`이 있을 때만 `weightingInstructions(locale)`를 기존 지침 뒤에 추가한다.

```ts
const weighting=input.weighting?'\n'+weightingInstructions(locale):'';
if(!preset)return instructions+termInstructions+speakerInstructions+aiSkillInstructions(input.skills,locale)+weighting;
return instructions+(preset.include.terms?termInstructions:'')+(preset.include.speakerSummaries?speakerInstructions:'')+buildPresetInstructions(preset,locale)+aiSkillInstructions(input.skills,locale)+weighting;
```

`requestSummary()`와 `requestLocalSummary()`는 이미 `...input`을 직렬화하므로 별도 필드 추가가 필요 없다. `summarySchema`, `summarySchemaForPreset()`, `validateSummary()`, `SummaryResult`, `summaryMarkdown()`은 변경하지 않는다.

`requestPresetRoute()`의 `buildRoutingExcerpt()`에는 가중치를 추가하지 않는다. 라우팅 payload에 `weighting`이 없는지 테스트로 고정한다.

- [ ] **Step 6: 캐시 조건 구현**

`main.ts`의 `generateSummaryFor()`:

```ts
const input=summaryInput(...),legacyInput=this.legacySummaryInput(m,doc);
const allowLegacy=this.allowsLegacySummary(m)&&!input.weighting;
const cached=async()=>await readCached(input.sourceHash)??(allowLegacy?await readCached(legacyInput.sourceHash):undefined);
```

`currentHash` 계산도 같은 `allowLegacy`를 사용한다.

```ts
const currentHash=allowLegacy&&effectiveHash===legacyInput.sourceHash
  ?this.legacySummaryInput(m,current).sourceHash
  :summaryInput(m,current,this.settings.aiSkills,profile,this.settings.locale).sourceHash;
```

`summaryChanged()`:

```ts
const {doc,input}=await this.currentInputWithDoc();
if(m.aiSummary.sourceHash===input.sourceHash)return false;
return !(this.allowsLegacySummary(m)&&!input.weighting&&m.aiSummary.sourceHash===this.legacySummaryInput(m,doc).sourceHash);
```

`legacySummaryInput()`은 `summaryInput()`을 그대로 사용한다. 가중치가 있으면 다른 해시가 되지만 `allowLegacy`가 false이므로 호출되지 않는다.

- [ ] **Step 7: GREEN 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-summary.test.ts tests/local-llm.test.ts tests/postprocess-delivery.test.ts tests/b5-post-approval.test.ts tests/ai-presets.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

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
- Test: `tests/i18n.test.ts`

**Interfaces:**
- Consumes: Task 1의 정규화/파서, Task 2의 저장 메서드, `LocalDictionary.request({type:'list'})`의 `projects`.
- Produces:

```ts
export interface AIWeightingHost {
  app:App;
  meeting?:Meeting;
  settings:{aiWeightingDefaults?:MeetingAIWeighting;dictionaryProject:string};
  dictionary():LocalDictionary;
  saveMeetingAIWeighting(value:unknown):Promise<void>;
  updateSpeakerAIMetadata(id:string,value:unknown):Promise<void>;
  saveAIWeightingDefaults(value:unknown):Promise<void>;
  refresh(force?:boolean):void;
}
export class AIWeightingModal extends Modal {
  constructor(app:App,host:AIWeightingHost,focusSpeaker?:string);
  save(value:unknown):Promise<void>;
}
export class AIWeightingDefaultsModal extends Modal {
  constructor(app:App,host:AIWeightingHost);
  save(value:unknown):Promise<void>;
}
```

- `AIHost.openAIWeighting():void`
- `AIHost.openSpeakerWeighting(id:string):void`
- `MeetingSettingsHost.openAIWeightingDefaults():void`

- [ ] **Step 1: 실패 테스트 작성**

```ts
test('modal save normalizes and persists meeting and speaker weights',async()=>{
 const host=mockWeightingHost();
 const modal=new AIWeightingModal(host.app,host);
 await modal.save({
  weighting:{projectId:'p',projectName:'A사',projectImportance:5,topics:[{id:'t',label:'보안',keywords:['보안'],importance:5}]},
  speakers:{a:{role:'CTO',importance:5}},
 });
 assert.deepEqual(host.savedWeighting,{projectId:'p',projectName:'A사',projectImportance:5,topics:[{id:'t',label:'보안',keywords:['보안'],importance:5}]});
 assert.deepEqual(host.savedSpeakers.a,{role:'CTO',importance:5});
});

test('modal save rejects invalid importance before persistence',async()=>{
 const host=mockWeightingHost();
 const modal=new AIWeightingDefaultsModal(host.app,host);
 await assert.rejects(()=>modal.save({topics:[{id:'t',label:'x',keywords:['x'],importance:99}]}),/1~5/);
 assert.equal(host.savedDefaults,undefined);
});
```

- [ ] **Step 2: RED 확인**

Run: `./node_modules/.bin/tsx --test tests/ai-weighting-ui.test.ts tests/i18n.test.ts`
Expected: FAIL because modal and host methods do not exist.

- [ ] **Step 3: 모달 구현**

`AIWeightingModal`:

- 프로젝트: `없음` + `host.dictionary().request({type:'list'})`의 `projects`. 선택 시 `projectId`, `projectName`, `projectImportance` 저장.
- 주제: 라벨, 쉼표 구분 키워드, 중요도, 삭제. `주제 추가`. 현재 회의 `sources`에 대한 매칭 수를 `buildSummaryWeightingProfile()`로 계산해 표시.
- 화자: `participantIds(host.meeting)`와 `host.meeting.speakers`로 표시. 직책 입력과 중요도 select. `focusSpeaker`가 있으면 해당 행으로 스크롤/포커스.
- 미확정 그룹에는 “실제 인물로 확인되지 않음” 표시.
- `현재 기본값 적용`은 `host.settings.aiWeightingDefaults`를 폼에 채울 뿐 자동 저장하지 않는다.
- 상단에 외부 전송 안내를 표시한다.
- `save(value)`는 `parseMeetingAIWeightingInput()`과 `parseSpeakerAIMetadataInput()`으로 검증한 뒤 `host.saveMeetingAIWeighting()`과 `host.updateSpeakerAIMetadata()`를 호출한다.
- `summaryBusy` 중에는 저장을 거부한다.

`AIWeightingDefaultsModal`:

- 프로젝트와 주제 규칙만 편집한다. 화자 섹션은 없다.
- `save(value)`는 `host.saveAIWeightingDefaults(value)`를 호출한다.
- 기본값은 새 회의에만 적용된다는 문구를 표시한다.

- [ ] **Step 4: 진입점 연결**

- `ai-ui.ts`의 `AIHost`에 `openAIWeighting()`, `openSpeakerWeighting(id)`를 추가한다.
- `AIControlsModal`의 “이번 회의 템플릿” 설정 아래에 `AI 중요도` 버튼을 추가한다.
- `meeting-settings.ts`의 `AI 정리` 그룹에 `중요도 기본값` 버튼을 추가하고 `MeetingSettingsHost.openAIWeightingDefaults()`를 호출한다.
- `meeting-view.ts` 참여자 행에 `AI 중요도` 버튼을 추가하고 `openSpeakerWeighting(id)`를 호출한다.
- `main.ts`에 세 메서드를 구현하고 각각 `AIWeightingModal`, `AIWeightingDefaultsModal`을 연다.
- `main.ts`의 `saveMeetingAIWeighting`, `saveAIWeightingDefaults`, `updateSpeakerAIMetadata`는 Task 2의 롤백 규칙을 따른다.

- [ ] **Step 5: 지역화**

새 UI·오류·프롬프트 문자열을 `locales/en.json`의 `messages`에 추가한다. `weightingInstructions()`의 `tLocale` 문자열도 포함한다. `npm run build:locales` 후 `tests/i18n.test.ts`가 통과해야 한다.

- [ ] **Step 6: GREEN 확인**

Run: `npm run build:locales && ./node_modules/.bin/tsx --test tests/ai-weighting-ui.test.ts tests/i18n.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/ai-weighting-ui.ts src/ai-ui.ts src/views/meeting-settings.ts src/views/meeting-view.ts src/main.ts locales/en.json tests/ai-weighting-ui.test.ts
git commit -m "feat: add AI weighting settings UI"
```

### Task 5: 개인정보 문서와 전체 회귀 검증

**Files:**
- Modify: `docs/PRIVACY.ko.md`
- Modify: `README.md`
- Modify: `README.en.md`
- Test: `tests/i18n.test.ts`, `tests/locales-build.test.ts`, `tests/ai-weighting.test.ts`, `tests/ai-summary.test.ts`, `tests/local-llm.test.ts`, `tests/postprocess-delivery.test.ts`, `tests/meeting-presentation.test.ts`

- [ ] **Step 1: 개인정보 문서 갱신**

`docs/PRIVACY.ko.md`의 외부 서비스 절에 다음을 추가한다.

- 직책·주제 라벨/중요도·프로젝트명/중요도·발언 우선순위가 회의 텍스트와 함께 선택한 AI 제공자로 전송될 수 있다.
- 주제 키워드 원문, 오디오, 음성 특징은 전송하지 않는다.
- 가중치를 끄면 `weighting`, `priority`, `topicIds`가 payload와 해시에서 제외된다.
- 가중치는 `meeting.json`과 플러그인 설정에 저장하고 Markdown frontmatter에는 쓰지 않는다.

- [ ] **Step 2: README 갱신**

한국어/영어 README의 저장 위치·개인정보 절에 회의별/기본값 AI 중요도 설정과 외부 전송 가능성을 한 문단 추가한다.

- [ ] **Step 3: 전체 검증 실행**

Run: `npm run check`
Expected: TypeScript 빌드, 전체 TS 테스트, 전체 Python 테스트 통과.

Run: `npm run lint:community`
Expected: 오류 0.

- [ ] **Step 4: 캐시·회귀 수동 확인**

1. 가중치 없는 회의 정리 → 기존 `sourceHash`와 결과 노트 재사용.
2. 화자 중요도 5로 변경 → 새 `sourceHash`, 새 정리 노트, 기존 편집 노트 보존.
3. 중요도 3/직책 없음으로 복원 → 이전 무가중치 캐시 재사용.
4. 가중치 켠 상태에서 legacy 캐시가 재사용되지 않는지 `ai-summary-*` 파일명과 ledger 키 확인.
5. 프리셋 `include`에서 끈 블록이 가중치 때문에 채워지지 않는지 확인.
6. 프로젝트만 설정했을 때 `sources[].priority`가 생기지 않는지 확인.
7. 참여자 삭제·복구 후 직책/중요도가 올바른 화자에 남는지 확인.

- [ ] **Step 5: Commit**

```bash
git add docs/PRIVACY.ko.md README.md README.en.md locales/en.json
git commit -m "docs: describe AI weighting privacy and usage"
```

### Task 6: 품질 평가와 최종 검토

**Files:**
- Create: `docs/superpowers/evaluations/2026-12-22-ai-importance-weighting.md` (평가 기록)
- Modify: 없음

- [ ] **Step 1: 고정 fixture 준비**

다음을 포함한 테스트 회의 fixture를 만든다.

- 화자 3명: `local_1`(CTO, 5), `local_2`(엔지니어, 3), `local_3`(인턴, 1).
- 주제 2개: `보안`(키워드 `보안, 유출`, 5), `일정`(키워드 `일정, 마감`, 2).
- 프로젝트 1개: `A사 전환`(5).
- 보안·일정·일반 발언이 섞인 10개 이상의 발언.

- [ ] **Step 2: OpenAI와 로컬 LLM에서 비교**

각 제공자에 대해 다음을 기록한다.

1. `local_1`과 보안 발언이 더 상세한지.
2. `local_3`의 일반 발언이 간결해지되 결정·리스크가 남는지.
3. 직책으로 합의나 권한을 추론하지 않는지.
4. 프리셋 `include`에서 끈 블록이 비어 있는지.
5. 근거 ID가 모두 실제 `sources`에 있는지.

- [ ] **Step 3: 결과를 평가 문서에 기록**

모델, 프리셋, 가중치 설정, 관찰된 차이, 실패 사례를 기록한다. 모델별 출력이 다르므로 이 문서는 자동 테스트가 아니라 수동 품질 기록으로 취급한다.

- [ ] **Step 4: 최종 검증**

Run: `npm run check && npm run lint:community`
Expected: 모든 자동 검사와 린트 통과.

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/evaluations/2026-12-22-ai-importance-weighting.md
git commit -m "docs: record AI weighting quality evaluation"
```

## Execution Notes

- 권장 실행 방식은 **subagent-driven**이다. Task 1의 타입과 Task 3의 캐시 조건이 이후 작업의 기준이므로, 각 태스크를 독립 리뷰로 확인하는 편이 안전하다.
- 각 태스크는 RED → GREEN → 커밋 순서를 지킨다. 여러 태스크를 한 커밋에 섞지 않는다.
- 구현 중 `SummaryInput`의 `schemaVersion`을 추가로 올려야 하는 변경이 생기면, 가중치 없는 사용자의 해시가 바뀌지 않도록 조건부 버전을 유지한다.
- `ai-summary.ts`의 출력 스키마와 `validateSummary()`를 바꾸는 변경은 이 계획의 범위를 벗어난다. 필요하면 별도 설계로 분리한다.
