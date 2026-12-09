# AI Summary Preset Templates & 2-Stage Auto-Routing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add 10 built-in + user-editable summary format presets (with editable/reorderable sections) and a 2-stage progressive-disclosure auto-routing pipeline across both OpenAI and Local LLM providers.

**Architecture:** Stage 1 sends only a compact meeting excerpt plus the enabled preset catalog (`id`, `title`, 1–3 line `description`) to choose a preset; Stage 2 loads only that preset's full rules, section definitions, and optional structured block toggles (`include`) to produce a structured JSON summary whose dynamic `sections` preserve per-item `evidence` audio-playback links. Global defaults live in `Settings.aiPresetMode`/`aiPresets`, while per-meeting overrides live in `Meeting.aiPresetMode` so re-summarizing a past meeting never mutates future automatic summaries.

**Tech Stack:** TypeScript 5.9, Node built-in test runner (`tsx --test`), esbuild, Obsidian Plugin API (`Modal`, `Setting`, `createEl`, `createDiv`, `createSpan`), `node:http` (local LLM mock tests), ESLint (`eslint-plugin-obsidianmd`).

**Spec:** `docs/plans/2026-12-09-ai-summary-preset-templates-design.md`

## Global Constraints

- OpenAI Responses API calls MUST keep `store: false` in both Stage 1 and Stage 2; `src/openai-http.ts` allowlist and `src/openai-auth.ts` OAuth flow MUST NOT be modified.
- Local LLM calls MUST remain strictly localhost-only (`localhost`, `127.0.0.1`, `[::1]`), never send `Authorization` headers, and retain `response_format` 400/422 auto-fallback and `<think>`/code-fence stripping.
- Existing `src/ai-skills.ts` (`AI_SKILLS` text/hashes/pins in `tests/ai-skills.test.ts`) MUST NOT be modified; preset-over-skill priority is enforced in `buildSummaryInstructions()` and post-processing.
- Existing `summarySchema` export and legacy cached `ai-summary-*.json` (without `sections`/`preset`) MUST remain 100% backward compatible.
- All UI MUST use Obsidian native DOM/Setting APIs only: zero `document.createElement`, `innerHTML`, `require()`, React/Astryx bundle imports, or CSS `!important`.
- Verification gates: `npm run lint:community` (0 errors/warnings), `npm run build`, `npm test`, `npm run test:worker`, `npm run package:distribution`.

## Review Focus

1. **Deleted preset ID in `meeting.aiPresetMode` or `settings.aiPresetMode`:** Must fall back cleanly to `'auto'` without throwing in `currentInput()`, `summaryChanged()`, or `generateSummaryFor()`.
2. **Zero presets enabled for auto-routing (`enabledForAuto: false` on all):** Must skip Stage 1 and fall back to built-in `team-meeting` without error.
3. **Malformed or unknown `presetId` from Stage 1 router (e.g. 4B–8B local LLM):** Must gracefully fall back to `team-meeting` (or first enabled preset) with fallback `reason`, rather than aborting summary generation (network/auth errors still propagate).
4. **LLM populates disabled `include` blocks (e.g. `summarize-meeting` skill triggers `decisions`/`openQuestions` on `interview`):** Post-processing must strip disabled blocks to `[]` (including `terms: []`, never `undefined`) so nothing leaks into Markdown or `SummaryReviewStore`.
5. **Legacy v4 cached summary + `createReviewedSummary()`:** Legacy summaries without `sections`/`preset` render identically; v5 preset summaries preserve `sections` and `preset` header when creating a reviewed summary note.

---

### Task 1: Preset Domain Model, 10 Built-In Presets & Routing Helpers

**Files:**
- Create: `src/ai-presets.ts`
- Test: `tests/ai-presets.test.ts`

**Interfaces:**
- Consumes: `SummaryInput`, `EvidencePoint`, `MeetingSummary` (type-only or shared interfaces from `src/ai-summary.ts`)
- Produces (`src/ai-presets.ts`):
  - Types: `PresetSection`, `PresetIncludeOptions`, `SummaryPreset`, `AIPresetMode`, `PresetCatalogEntry`, `PresetSelectionMeta`, `PresetProfile`, `SummarySection`, `RouteDecision`
  - Constants: `DEFAULT_PRESET_ID = 'team-meeting'`, `DEFAULT_AI_PRESETS: readonly SummaryPreset[]` (exact 10 audited presets from Spec §5.1)
  - `normalizeAIPresets(raw: unknown): SummaryPreset[]`
  - `resetBuiltInPreset(presets: SummaryPreset[], id: string): SummaryPreset[]`
  - `resolveEffectivePreset(presets: SummaryPreset[], mode: AIPresetMode): { mode: 'auto' | 'manual'; preset?: SummaryPreset; catalog: PresetCatalogEntry[]; fallback: SummaryPreset }`
  - `presetContentHash(preset: SummaryPreset): string`
  - `presetProfile(presets: SummaryPreset[], mode: AIPresetMode): PresetProfile`
  - `buildRoutingExcerpt(input: SummaryInput): string`
  - `routingInstructions(): string`
  - `routingSchema(catalog: PresetCatalogEntry[]): Record<string, unknown>`
  - `parseRouteDecision(raw: unknown, catalog: PresetCatalogEntry[], fallback: SummaryPreset): RouteDecision`
  - `normalizeSummarySections(raw: unknown, preset: SummaryPreset, validIds: Set<string>, coerceEvidence?: boolean): SummarySection[]`
  - `applyPresetIncludeFilters(summary: MeetingSummary, preset: SummaryPreset): MeetingSummary`

- [ ] **Step 1: Write failing unit tests in `tests/ai-presets.test.ts`**

Cover:
1. `DEFAULT_AI_PRESETS` has 10 presets with unique IDs, all `speakerSummaries: false`, non-empty `title`/`description`/`sections` (1–12), and `team-meeting` present.
2. `normalizeAIPresets` preserves user edits & custom presets, merges missing built-ins, clamps invalid lengths/empty sections, and falls back to defaults on corrupted input.
3. `resolveEffectivePreset` handles: valid manual ID (`mode: 'manual'`), deleted manual ID (falls back to `'auto'`), `'auto'` with 2+ enabled (returns catalog), `'auto'` with 1 enabled (returns direct preset), `'auto'` with 0 enabled (falls back to `team-meeting`).
4. `buildRoutingExcerpt` keeps output ≤ 6,500 chars on a 50,000-char document while preserving head, middle, tail, and `timedNotes`.
5. `parseRouteDecision` accepts valid catalog `presetId` and gracefully falls back to `fallback.id` with `"자동 판별 결과를 확인하지 못해 기본 템플릿을 적용했습니다."` on unknown ID or malformed payload.
6. `normalizeSummarySections` aligns order & titles to `preset.sections`, merges duplicate IDs, drops unknown IDs, and falls back to exact `title` match when `id` is missing/mismatched; `applyPresetIncludeFilters` zeroes disabled `include` blocks (keeping `terms: []` when `include.terms === false`).

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/ai-presets.test.ts`
Expected: FAIL (`Cannot find module '../src/ai-presets'`)

- [ ] **Step 3: Implement `src/ai-presets.ts`**

Implement all exported types, the 10 audited `DEFAULT_AI_PRESETS` verbatim from Spec §5.1, normalization/hashing (`createHash('sha256')`), `buildRoutingExcerpt` (meta summary + `timedNotes` up to 1,500 chars + head 2,000 / mid 1,500 / tail 1,000 chars when > 6,000 chars), Stage 1 routing instructions/schema (`enum: catalog.map(c => c.id)`), `parseRouteDecision`, `normalizeSummarySections`, and `applyPresetIncludeFilters`.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test tests/ai-presets.test.ts`
Expected: PASS (all tests in `tests/ai-presets.test.ts` pass)

- [ ] **Step 5: Commit**

```bash
git add src/ai-presets.ts tests/ai-presets.test.ts
git commit -m "feat(ai): add summary preset domain model, 10 built-in templates, and routing helpers"
```

---

### Task 2: OpenAI 2-Stage Routing, Dynamic Section Schema & Markdown Rendering

**Files:**
- Modify: `src/ai-summary.ts:1-90`
- Test: `tests/ai-presets.test.ts`

**Interfaces:**
- Consumes: `SummaryPreset`, `PresetCatalogEntry`, `PresetProfile`, `PresetSelectionMeta`, `SummarySection`, `buildRoutingExcerpt`, `routingInstructions`, `routingSchema`, `parseRouteDecision`, `normalizeSummarySections`, `applyPresetIncludeFilters`, `presetContentHash` from `src/ai-presets.ts`
- Produces (`src/ai-summary.ts`):
  - Updated `MeetingSummary` (adds optional `sections?: SummarySection[]`)
  - Updated `SummaryInput` (adds optional `presetProfile?: PresetProfile`)
  - Updated `SummaryResult` (adds optional `preset?: PresetSelectionMeta`)
  - `summaryInput(meeting: Meeting, document: string, skills?: AISkillSettings, presetProfile?: PresetProfile): SummaryInput` (omits `presetProfile` key when undefined to preserve existing `sourceHash` in legacy tests)
  - `summarySchemaForPreset(preset: SummaryPreset): Record<string, unknown>` (keeps existing `summarySchema` export untouched)
  - `buildSummaryInstructions(input: SummaryInput, preset?: SummaryPreset): string` (injects preset rules, section guidance, preset-over-skill priority rule, and empty-section rule when `preset` is provided)
  - `requestPresetRoute(input: SummaryInput, catalog: PresetCatalogEntry[], fallback: SummaryPreset, model: string, token: string, http?: OpenAITransport): Promise<RouteDecision>` (uses `store: false`, `stream: true`, `json_schema` `strict: true`)
  - `requestSummary(input: SummaryInput, model: string, token: string, http?: OpenAITransport, preset?: SummaryPreset, selectionMeta?: PresetSelectionMeta): Promise<SummaryResult>`
  - Updated `validateSummary(raw: unknown, ids: Set<string>): MeetingSummary` (validates `sections` when present: ≤ 20 sections, `id` ≤ 80, `title` ≤ 100, `items` via `points()`)
  - Updated `summaryMarkdown(result: SummaryResult, input: SummaryInput, originalNote: string, stale?: boolean): string` (legacy output unchanged when `!result.preset && !result.value.sections`; preset mode prints `템플릿: <title>`, renders non-empty dynamic `sections` with audio links, omits empty structured blocks)

- [ ] **Step 1: Add failing tests to `tests/ai-presets.test.ts`**

Cover:
1. `requestPresetRoute` sends `store: false`, catalog-only payload (`id`, `title`, `description` — asserting `rules`/`sections` are absent), and returns parsed `{ presetId, reason }`.
2. `requestSummary` with `interview` preset uses `summarySchemaForPreset(preset)` (with `sections[].id` enum), injects preset-over-skill priority rule, strips model-returned disabled `decisions`/`openQuestions` to `[]` while keeping `terms: []`, and attaches `result.preset`.
3. `summaryMarkdown` for preset result renders `템플릿: 면접 · 인터뷰`, custom `##` sections with `local-meeting://audio` links, and omits empty `결정사항`/`할 일`/`일정 후보`/`확인할 사항`/`인물별 발언 요약`; legacy result without `result.preset` still renders legacy headings unchanged.
4. `validateSummary` rejects `sections` with invented evidence IDs or > 20 sections.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx tsx --test tests/ai-presets.test.ts`
Expected: FAIL on new OpenAI routing / preset rendering assertions

- [ ] **Step 3: Update `src/ai-summary.ts`**

Implement `summarySchemaForPreset`, `requestPresetRoute`, preset-aware `buildSummaryInstructions`, `requestSummary`, `validateSummary`, and `summaryMarkdown`. Ensure `tests/ai-skills.test.ts` remains 100% green without altering `src/ai-skills.ts`.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx tsx --test tests/ai-presets.test.ts tests/ai-skills.test.ts tests/ai-summary.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/ai-summary.ts tests/ai-presets.test.ts
git commit -m "feat(ai): add OpenAI 2-stage preset routing, dynamic section schema, and preset markdown rendering"
```

---

### Task 3: Local LLM 2-Stage Routing, Graceful Fallback & Section Coercion

**Files:**
- Modify: `src/local-llm.ts:302-377`
- Test: `tests/ai-presets.test.ts`

**Interfaces:**
- Consumes: `SummaryPreset`, `PresetCatalogEntry`, `PresetSelectionMeta`, `RouteDecision`, `buildRoutingExcerpt`, `routingInstructions`, `parseRouteDecision`, `normalizeSummarySections`, `applyPresetIncludeFilters` from `src/ai-presets.ts`; `buildSummaryInstructions` from `src/ai-summary.ts`
- Produces (`src/local-llm.ts`):
  - `requestLocalPresetRoute(input: SummaryInput, catalog: PresetCatalogEntry[], fallback: SummaryPreset, baseUrl: string, model: string, http?: OpenAITransport): Promise<RouteDecision>` (localhost-only, `response_format` 400/422 fallback, catches JSON/schema parse failure and falls back via `parseRouteDecision`, propagates transport/HTTP errors)
  - `coerceLocalSummary(raw: unknown, input: SummaryInput, preset?: SummaryPreset): MeetingSummary` (cleans/normalizes `sections` via `normalizeSummarySections(..., true)` and strips disabled blocks via `applyPresetIncludeFilters`)
  - `requestLocalSummary(input: SummaryInput, baseUrl: string, model: string, http?: OpenAITransport, preset?: SummaryPreset, selectionMeta?: PresetSelectionMeta): Promise<SummaryResult>` (returns `preset: selectionMeta` and `model: localModelCacheKey(modelName)`)

- [ ] **Step 1: Add failing local HTTP integration tests to `tests/ai-presets.test.ts`**

Using a `node:http` server on `127.0.0.1:0`:
1. Happy path: Stage 1 `requestLocalPresetRoute` selects `presentation-review` (with `<think>` + code fence + `response_format` 400 fallback), verifies Stage 1 request body contains only catalog metadata, then Stage 2 `requestLocalSummary` generates dynamic `sections`, normalizes duplicate/reordered section IDs, strips disabled blocks, and renders valid audio-linked Markdown.
2. Malformed Stage 1 fallback: Stage 1 returns `{ "presetId": "hallucinated-id" }` or plain prose → `requestLocalPresetRoute` does NOT throw and returns `team-meeting` with fallback reason.

- [ ] **Step 2: Run tests to verify failure**

Run: `npx tsx --test tests/ai-presets.test.ts`
Expected: FAIL (`requestLocalPresetRoute is not a function`)

- [ ] **Step 3: Update `src/local-llm.ts`**

Implement `requestLocalPresetRoute`, extend `coerceLocalSummary` and `requestLocalSummary` with optional `preset` and `selectionMeta`, and extend `LOCAL_JSON_GUIDE` when a preset is active to include `sections`.

- [ ] **Step 4: Run tests to verify pass**

Run: `npx tsx --test tests/ai-presets.test.ts tests/local-llm.test.ts`
Expected: PASS (note: run with localhost binding allowed)

- [ ] **Step 5: Commit**

```bash
git add src/local-llm.ts tests/ai-presets.test.ts
git commit -m "feat(local-llm): add 2-stage preset routing with graceful fallback and section coercion"
```

---

### Task 4: Plugin Settings, Per-Meeting Override & 2-Stage Orchestration

**Files:**
- Modify: `src/model.ts:9`
- Modify: `src/main.ts:44-56, 80-95, 706-860`
- Test: `tests/postprocess-delivery.test.ts`

**Interfaces:**
- Consumes: Task 1–3 exports (`DEFAULT_AI_PRESETS`, `normalizeAIPresets`, `resetBuiltInPreset`, `resolveEffectivePreset`, `presetProfile`, `presetContentHash`, `requestPresetRoute`, `requestLocalPresetRoute`, `requestSummary`, `requestLocalSummary`)
- Produces (`src/model.ts`, `src/main.ts`):
  - `Meeting.aiPresetMode?: AIPresetMode`
  - `Settings.aiPresets: SummaryPreset[]`, `Settings.aiPresetMode: AIPresetMode` (default `'auto'`)
  - `LocalMeeting` methods (serialized with `aiSkillWrites` / blocked while `summaryBusy`, rollback on persistence failure):
    - `saveAIPresets(presets: SummaryPreset[]): Promise<void>`
    - `setAIPresetMode(mode: AIPresetMode): Promise<void>` (global default)
    - `setMeetingPresetMode(mode?: AIPresetMode): Promise<void>` (per-meeting override saved in `meeting.json`)
    - `resetBuiltInPreset(id: string): Promise<void>`
    - `effectivePresetMode(meeting?: Meeting): AIPresetMode`
  - Updated `currentInput()` & `summaryChanged()` passing `presetProfile(this.settings.aiPresets, this.effectivePresetMode(m))`
  - Updated `generateSummaryFor(m, automatic)` running Stage 1 (`this.state = 'AI 템플릿 판별 중'`) when `effective.mode === 'auto'` and `effective.catalog.length > 1`, then Stage 2 (`this.state = '... 회의 정리 중 (<preset.title>)'`) for both OpenAI and Local LLM, caching complete `SummaryResult` (including `preset`) by `(sourceHash, model)`.
  - `createReviewedSummary()` preserving `result.value.sections` and `result.preset`.

- [ ] **Step 1: Add failing end-to-end plugin tests to `tests/postprocess-delivery.test.ts`**

Cover:
1. Per-meeting override isolation: calling `setMeetingPresetMode('interview')` changes `summaryChanged()` for that meeting, leaves `settings.aiPresetMode === 'auto'` untouched, and generating a new summary creates a second note without overwriting the previous edited summary note.
2. Full 2-stage local LLM orchestration (`aiProvider: 'local'`, `aiPresetMode: 'auto'`): mock localhost server receives Stage 1 routing call then Stage 2 generation call, saves `result.preset`, renders preset Markdown, and second `generateSummary()` reuses cache with 0 network calls.
3. Deleted custom preset ID in `meeting.aiPresetMode` falls back cleanly to `'auto'`.
4. `createReviewedSummary()` preserves `sections` and `preset` title in the reviewed note; legacy v4 cached summary without `sections`/`preset` still loads and publishes cleanly.

- [ ] **Step 2: Run test to verify failure**

Run: `npx tsx --test tests/postprocess-delivery.test.ts`
Expected: FAIL (`setMeetingPresetMode is not a function`)

- [ ] **Step 3: Update `src/model.ts` and `src/main.ts`**

Wire `Meeting.aiPresetMode`, `Settings` defaults & `onload()` normalization, serialized preset mutations, `currentInput()`/`summaryChanged()`, 2-stage orchestration in `generateSummaryFor()`, and `preset` preservation in `createReviewedSummary()`.

- [ ] **Step 4: Run test to verify pass**

Run: `npx tsx --test tests/postprocess-delivery.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/model.ts src/main.ts tests/postprocess-delivery.test.ts
git commit -m "feat(ai): wire 2-stage preset orchestration and per-meeting template override in plugin"
```

---

### Task 5: Preset Selector & Preset/Section Editor UI

**Files:**
- Create: `src/ai-presets-ui.ts`
- Modify: `src/ai-ui.ts:10-83`
- Modify: `src/views/meeting-settings.ts:59-62`
- Modify: `styles.css:170-217`

**Interfaces:**
- Consumes: `AIPresetMode`, `SummaryPreset`, `PresetSection`, `DEFAULT_AI_PRESETS` from `src/ai-presets.ts`; `AIHost` preset methods from Task 4
- Produces:
  - `src/ai-presets-ui.ts`: `AIPresetHost`, `AIPresetManagerModal`, `AIPresetEditorModal`
  - Extended `AIHost` in `src/ai-ui.ts` (`settings.aiPresets`, `settings.aiPresetMode`, `meetingPresetMode()`, `setMeetingPresetMode()`, `setAIPresetMode()`, `saveAIPresets()`, `resetBuiltInPreset()`)
  - Updated `AIControlsModal`: primary-area `이번 회의 템플릿` dropdown (`기본 설정 사용 (<현재 기본값>)` / `자동 판별 (AI 추천)` / all presets), `템플릿 관리` button, and `적용된 템플릿: <title> (<mode> · <reason>)` hint when `result?.preset` exists.
  - Updated `MeetingSettings` (`AI 정리` group): `기본 정리 템플릿` dropdown (`settings.aiPresetMode`) + `정리 템플릿 관리` button opening `AIPresetManagerModal`.
  - Obsidian-native CSS styles in `styles.css` (`.lm-preset-list`, `.lm-preset-card`, `.lm-preset-section-row`, etc. — zero `!important`).

- [ ] **Step 1: Implement `src/ai-presets-ui.ts`**

Build `AIPresetManagerModal` (add custom, toggle `enabledForAuto`, edit, duplicate, delete custom / reset built-in to default) and `AIPresetEditorModal` (title, 1–3 line description textarea, rules textarea, dynamic section editor with `+ 섹션 추가`, title/guidance inputs, `↑`/`↓` reorder, delete keeping ≥ 1 and ≤ 12 sections, 6 `include` toggles, save/cancel with `isAIProcessing` guard) using only Obsidian native `Modal`/`Setting`/`createEl`/`createDiv`/`createSpan`.

- [ ] **Step 2: Update `src/ai-ui.ts`, `src/views/meeting-settings.ts`, and `styles.css`**

Wire `AIHost` preset methods, primary-area per-meeting template dropdown + applied template banner in `AIControlsModal`, global default dropdown + manager button in `MeetingSettings`, and clean responsive styles in `styles.css`.

- [ ] **Step 3: Run community lint and build verification**

Run: `npm run lint:community && npm run build`
Expected: `eslint .` exits 0 with 0 warnings; `tsc --noEmit && node esbuild.config.mjs` exits 0.

- [ ] **Step 4: Verify bundle constraints**

Run: `! grep -q "createElement('script')" dist/main.js && ! grep -q 'createElement("script")' dist/main.js && ! grep -q "!important" styles.css && echo OK`
Expected: `OK`

- [ ] **Step 5: Commit**

```bash
git add src/ai-presets-ui.ts src/ai-ui.ts src/views/meeting-settings.ts styles.css
git commit -m "feat(ui): add per-meeting template selector and preset/section manager modals"
```

---

### Task 6: Full Regression Verification & Distribution Packaging

**Files:**
- Verify only (no new feature code)

- [ ] **Step 1: Run full community lint**

Run: `npm run lint:community`
Expected: 0 errors / 0 warnings

- [ ] **Step 2: Run full build, TS tests, and Python worker tests**

Run: `npm run build && npm test && npm run test:worker`
Expected: 0 failures across all TS and Python suites

- [ ] **Step 3: Run distribution packaging and community checks**

Run: `npm run package:distribution`
Expected: PASS (`main.js`, `manifest.json`, `styles.css`, support archive, `modelWeightsBundled: false`)
