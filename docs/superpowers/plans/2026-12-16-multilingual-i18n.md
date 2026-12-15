# Multilingual UI, ASR, AI, and Notes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a settings-selectable Korean/English runtime that localizes UI, ASR, AI prompts/presets, notes, worker messages, native helpers, and the installer while preserving user content and supporting future locales.

**Architecture:** A small locale core (`src/i18n.ts`, `worker/i18n.py`) holds the active locale and source-string catalogs. UI and worker code call `t(source, vars)`; AI presets and skills have structured locale-specific definitions. The selected locale is stored in settings and `pipeline.json`, passed to worker/native processes, and included in AI summary inputs so caches and output language stay consistent.

**Tech Stack:** TypeScript, Obsidian API, Node test runner, Python 3.11 unittest, Swift 5, shell installer, esbuild.

**Spec:** `docs/superpowers/specs/2026-12-16-multilingual-i18n-design.md`

## Global Constraints

- Default locale is `ko`; existing settings without `locale` migrate to `ko`.
- Supported locales are exactly `ko` and `en` in this release; the catalog structure must allow adding more.
- User notes, transcripts, custom presets, and existing meeting data are never translated or overwritten.
- New notes and new AI summaries use the selected locale; existing notes are not rewritten.
- `Asia/Seoul` date arithmetic and existing folder formats remain unchanged.
- OpenAI and local LLM paths must use the same localized instructions and input.
- `npm run lint:community`, `npm run check`, `npm run package:distribution`, and `scripts/build_native.sh` must pass.
- Real GUI/permission/app/30–60-minute E2E remains manual and must be called out in release notes.

## Review Focus

- A locale switch while a meeting is open must not rewrite existing note text or user presets.
- A missing English catalog entry must fail a test rather than silently shipping Korean UI.
- Resuming an old session with no `pipeline.json.language` must use Korean and preserve its transcript.
- English ASR must pass `en` through streaming, batch, retranscribe, and alignment paths.
- AI summary cache keys must differ by locale so Korean and English summaries do not overwrite each other.

---

### Task 1: Locale core and settings

**Files:**
- Create: `src/i18n.ts`
- Create: `src/i18n/en.ts`
- Modify: `src/main.ts:56-99`
- Modify: `src/views/meeting-settings.ts:11-74`
- Test: `tests/i18n.test.ts`

**Interfaces:**
- Produces: `Locale`, `DEFAULT_LOCALE`, `SUPPORTED_LOCALES`, `isLocale(value)`, `setLocale(locale)`, `getLocale()`, `t(source, vars?)`, `localeLabel(locale)`.
- Produces: `EN` catalog object consumed by `t()`.
- Consumes: `settings.locale` and `saveSettings()` in later tasks.

- [ ] **Step 1: Write failing locale tests**

```ts
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_LOCALE,SUPPORTED_LOCALES,getLocale,isLocale,setLocale,t} from '../src/i18n';

test('locale defaults to Korean and switches to English',()=>{
  setLocale('ko');
  assert.equal(DEFAULT_LOCALE,'ko');
  assert.equal(getLocale(),'ko');
  assert.equal(t('회의가 없습니다.'),'회의가 없습니다.');
  setLocale('en');
  assert.equal(getLocale(),'en');
  assert.equal(t('회의가 없습니다.'),'No meeting is loaded.');
  setLocale('ko');
});

test('locale validation and interpolation are deterministic',()=>{
  assert.equal(isLocale('ko'),true);
  assert.equal(isLocale('en'),true);
  assert.equal(isLocale('ja'),false);
  assert.deepEqual(SUPPORTED_LOCALES.map(x=>x.id),['ko','en']);
  setLocale('en');
  assert.equal(t('필요한 항목: {items}',{items:'Python'}),'Required: Python');
  setLocale('ko');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/i18n.test.ts`
Expected: FAIL because `src/i18n.ts` does not exist.

- [ ] **Step 3: Implement locale core**

Create `src/i18n.ts` with `Locale='ko'|'en'`, `DEFAULT_LOCALE='ko'`, `SUPPORTED_LOCALES=[{id:'ko',label:'한국어'},{id:'en',label:'English'}]`, `isLocale`, `setLocale`, `getLocale`, `localeLabel`, and `t(source, vars)`. `t` uses the active locale's catalog and replaces `{name}` placeholders. Create `src/i18n/en.ts` exporting `EN: Record<string,string>` with the initial entries used by tests.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx tsx --test tests/i18n.test.ts`
Expected: PASS.

- [ ] **Step 5: Add settings locale and language selector**

Add `locale:Locale` to `Settings` and `DEFAULT` with value `DEFAULT_LOCALE`. In `onload`, validate `saved?.locale` with `isLocale`, assign it, call `setLocale`, and persist. Add `locale` to `MeetingSettingsHost['settings']`. Add a first settings group named `t('언어 / Language')` with a dropdown `ko:'한국어'`, `en:'English'`; on change call `p.setLocale(locale)` and `this.update()`.

Add to `MeetingSettingsHost`:

```ts
setLocale(locale:Locale):Promise<void>;
```

Implement in `LocalMeeting`:

```ts
async setLocale(locale:Locale){
  this.settings.locale=locale;
  setLocale(locale);
  this.settings.aiPresets=localizeBuiltInPresets(this.settings.aiPresets,locale);
  await this.saveData(this.settings);
  this.refresh(true);
}
```

- [ ] **Step 6: Run build and locale tests**

Run: `npx tsc --noEmit && npx tsx --test tests/i18n.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/i18n.ts src/i18n/en.ts src/main.ts src/views/meeting-settings.ts tests/i18n.test.ts
git commit -m "feat(i18n): add locale core and language setting"
```

### Task 2: Localized built-in AI presets and skills

**Files:**
- Create: `src/ai-presets.en.ts`
- Modify: `src/ai-presets.ts`
- Modify: `src/ai-skills.ts`
- Modify: `src/main.ts`
- Test: `tests/ai-presets.test.ts`
- Test: `tests/ai-skills.test.ts`

**Interfaces:**
- Consumes: `Locale`, `getLocale()`, `t()` from Task 1.
- Produces: `defaultAIPresets(locale)`, `localizeBuiltInPresets(presets, locale)`, `normalizeAIPresets(raw, locale?)`, `resetBuiltInPreset(presets, id, locale?)`, `resetAllBuiltInPresets(presets, locale?)`.
- Produces: `aiSkills(locale)`, `aiSkillProfile(raw, locale?)`, `aiSkillInstructions(profile, locale?)`.

- [ ] **Step 1: Write failing localization tests**

Add tests asserting:

```ts
const en=defaultAIPresets('en');
assert.equal(en.length,DEFAULT_AI_PRESETS.length);
assert.ok(en.every(p=>p.builtIn));
assert.ok(en.every(p=>!/[가-힣]/.test(p.title+p.description+p.rules+p.sections.map(s=>s.title+s.guidance+(s.columns??[]).join('')).join(''))));
assert.deepEqual(en.map(p=>p.id),DEFAULT_AI_PRESETS.map(p=>p.id));
```

Add a test that `localizeBuiltInPresets` replaces an unmodified Korean built-in with English while preserving `enabledForAuto`, and preserves a user-edited built-in and a custom preset.

Add a test that `aiSkills('en')` has no Hangul in names/descriptions/instructions and that `aiSkillProfile(settings,'en').hash!==aiSkillProfile(settings,'ko').hash`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx tsx --test tests/ai-presets.test.ts tests/ai-skills.test.ts`
Expected: FAIL because `defaultAIPresets`, `localizeBuiltInPresets`, and `aiSkills` are not defined.

- [ ] **Step 3: Implement English preset definitions**

Create `src/ai-presets.en.ts` exporting `DEFAULT_AI_PRESETS_EN: readonly SummaryPreset[]` with the same IDs, section IDs, formats, include flags, and `enabledForAuto` values as the Korean built-ins, but English titles, descriptions, rules, section titles/guidance, and table columns.

In `src/ai-presets.ts`:

```ts
export function defaultAIPresets(locale:Locale=getLocale()):SummaryPreset[] {
  return (locale==='en'?DEFAULT_AI_PRESETS_EN:DEFAULT_AI_PRESETS).map(clonePreset);
}
```

Keep `DEFAULT_AI_PRESETS` as the Korean compatibility alias. Add `builtInMap(locale)`. Update `normalizeAIPresets(raw, locale=getLocale())`, `resetBuiltInPreset(presets,id,locale=getLocale())`, and `resetAllBuiltInPresets(presets,locale=getLocale())` to use locale defaults. Add `localizeBuiltInPresets(presets,locale)` that replaces only presets whose content matches any locale's built-in definition (ignoring `enabledForAuto`) and preserves `enabledForAuto`; user-modified built-ins and custom presets are unchanged.

Localize `normalizeColumns` fallback (`['Item','Content','Notes']` for English), `normalizeSections` fallback, `SECTION_FORMAT_LABELS` via `sectionFormatLabels(locale)`, `CALLOUT_STYLE_LABELS` via `calloutStyleLabels(locale)`, `DEFAULT_ROUTE_FALLBACK_REASON` via `t()`, `routingInstructions(locale)`, `buildRoutingExcerpt` labels via `input.locale`, and `parseRouteDecision` fallback reason via `t()`.

- [ ] **Step 4: Implement English AI skills**

In `src/ai-skills.ts`, keep `AI_SKILLS` as the Korean compatibility alias. Add `AI_SKILLS_EN` with English names/descriptions/instructions and `aiSkills(locale=getLocale())`. Update `aiSkillProfile(raw=DEFAULT_AI_SKILLS, locale=getLocale())` to hash localized definitions and include `locale` in the hash input. Update `aiSkillInstructions(profile, locale=getLocale())` to verify against the localized profile and use a localized `CONTRACT` (`aiSkillContract(locale)`).

- [ ] **Step 5: Wire locale into main preset/skill calls**

Update `main.ts` calls to `normalizeAIPresets(saved?.aiPresets, this.settings.locale)`, `aiSkillProfile(this.settings.aiSkills, this.settings.locale)`, `resetBuiltInPresetList(..., this.settings.locale)`, and any `AI_SKILLS` UI usage to `aiSkills(this.settings.locale)`.

- [ ] **Step 6: Run tests**

Run: `npx tsx --test tests/ai-presets.test.ts tests/ai-skills.test.ts`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/ai-presets.ts src/ai-presets.en.ts src/ai-skills.ts src/main.ts tests/ai-presets.test.ts tests/ai-skills.test.ts
git commit -m "feat(i18n): localize built-in AI presets and skills"
```

### Task 3: Localized AI prompts, summary input, and notes

**Files:**
- Modify: `src/ai-summary.ts`
- Modify: `src/local-llm.ts`
- Modify: `src/meeting-files.ts`
- Modify: `src/model.ts`
- Modify: `src/meeting-presentation.ts`
- Modify: `src/main.ts`
- Test: `tests/ai-summary.test.ts`
- Test: `tests/local-llm.test.ts`
- Test: `tests/meeting-files.test.ts`
- Test: `tests/model.test.ts`

**Interfaces:**
- Consumes: `Locale`, `getLocale()`, `t()`, `aiSkillProfile(raw, locale)`, `aiSkillInstructions(profile, locale)`.
- Produces: `SummaryInput.locale`, `summaryInput(..., locale?)`, `standaloneSummaryInput(..., locale?)`, `buildSummaryInstructions(input, preset?)`, `summaryMarkdown(...)` localized by `input.locale`.
- Produces: `meetingNoteHeader(intent, locale?)`, `speakerName(segment, speakers, locale?)`, `segmentText(..., locale?)`.

- [ ] **Step 1: Write failing English AI/note tests**

Add tests asserting:

```ts
const input=summaryInput(meeting,'Meeting notes',undefined,undefined,'en');
assert.equal(input.locale,'en');
assert.match(buildSummaryInstructions(input),/English/i);
assert.doesNotMatch(buildSummaryInstructions(input),/[가-힣]/);
assert.notEqual(input.sourceHash,summaryInput(meeting,'Meeting notes',undefined,undefined,'ko').sourceHash);
```

Add a test that `summaryMarkdown(result,input,'note.md')` contains `# Meeting Summary`, `## Summary`, `## Decisions`, `## Tasks`, `## Events`, `## Open Questions`, and no Hangul for an English input.

Add a test that `meetingNoteHeader({started:'2026-12-16T01:02:03Z',folder:'Meetings',metadata:{speakerCount:2,speakerCountMode:'maximum',audio:'microphone'}},'en')` contains `# 12-16 Meeting Notes`, `Start:`, `Participants:`, `Recording:`, `## Notes`, and no Hangul.

Add a test that `speakerName({id:'s',start:0,end:1,text:'',speaker:'local_1'}, {}, 'en')==='Local 1'` and `speakerName(...,'unknown','en')==='Unconfirmed speaker'`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx tsx --test tests/ai-summary.test.ts tests/local-llm.test.ts tests/meeting-files.test.ts tests/model.test.ts`
Expected: FAIL on missing locale parameters/English strings.

- [ ] **Step 3: Implement localized summary instructions**

In `src/ai-summary.ts`, add `locale:Locale` to `SummaryInput` (optional for backward compatibility, default `getLocale()`). Include `locale` in the hashed `value` in `summaryInput` and `standaloneSummaryInput`. Add English versions of the base, term, speaker, and preset instructions. `buildSummaryInstructions(input,preset)` selects `input.locale??getLocale()`. Localize `PRESET_BLOCK_LABELS`, `buildPresetInstructions`, `summaryMarkdown`, `formatTasks`, `formatSummarySection`, `formatSpeakers`, `wrapExistingRecordingRanges`, and all user-facing errors via `t()`.

- [ ] **Step 4: Implement localized local LLM guides**

In `src/local-llm.ts`, add `LOCAL_JSON_GUIDE_EN`, `LOCAL_JSON_PRESET_GUIDE_EN`, `LOCAL_ROUTE_JSON_GUIDE_EN`, and select by `input.locale`. Use `routingInstructions(input.locale)` and `buildRoutingExcerpt(input)` (which uses `input.locale`). Localize user-facing errors via `t()`.

- [ ] **Step 5: Implement localized note headers and speaker names**

In `src/meeting-files.ts`, add `locale:Locale=getLocale()` to `meetingNoteHeader` and localize all labels (`Meeting Notes`, `Start`, `Participants`, `Mic participants`, `Online participants`, `Recording`, `Mic`, `Mic + system audio`, `Mic + selected app`, `Auto`, `fixed`, `max`, `Notes`). Keep date/time formatting and `Asia/Seoul`.

In `src/model.ts`, add `locale:Locale=getLocale()` to `speakerName` and `segmentText`; localize `Pending speaker`, `Unconfirmed speaker`, `Overlapping speech`, `Local N`, `Online N`, `Speaker N`. Keep legacy Korean regexes in `cleanLegacyNote` unchanged so old notes still migrate.

In `src/meeting-presentation.ts`, localize user-facing labels via `t()` and use `speakerName` for generated `Speaker N` labels. Keep regexes that recognize existing Korean generated names and also accept English names.

- [ ] **Step 6: Wire locale through main AI/note calls**

Update `summaryInput`, `standaloneSummaryInput`, `aiSkillProfile`, `meetingNoteHeader`, `patchSegment`/`renderSegments` calls, `testAIConnection` sample documents, and summary generation to pass `this.settings.locale`. Ensure `summaryInput` includes `locale` in `sourceHash`.

- [ ] **Step 7: Run tests**

Run: `npx tsx --test tests/ai-summary.test.ts tests/local-llm.test.ts tests/meeting-files.test.ts tests/model.test.ts tests/meeting-presentation.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/ai-summary.ts src/local-llm.ts src/meeting-files.ts src/model.ts src/meeting-presentation.ts src/main.ts tests/ai-summary.test.ts tests/local-llm.test.ts tests/meeting-files.test.ts tests/model.test.ts
git commit -m "feat(i18n): localize AI prompts, summaries, and notes"
```

### Task 4: Localize plugin UI and errors

**Files:**
- Modify: `src/main.ts`
- Modify: `src/views/meeting-view.ts`
- Modify: `src/views/meeting-settings.ts`
- Modify: `src/meeting-setup.ts`
- Modify: `src/ai-ui.ts`
- Modify: `src/ai-presets-ui.ts`
- Modify: `src/quality-ui.ts`
- Modify: `src/calendar.ts`
- Modify: `src/voice-profile-ui.ts`
- Modify: `src/summary-audio-ui.ts`
- Modify: `src/audio-app-picker.ts`
- Modify: `src/editor-preview.ts`
- Modify: `src/folder-suggest.ts`
- Modify: `src/postprocess.ts`
- Modify: `src/orchestrator/postprocess-queue.ts`
- Modify: `src/bridge.ts`
- Modify: `src/dictionary.ts`
- Modify: `src/audio-health.ts`
- Modify: `src/local-runtime.ts`
- Modify: `src/summary-review.ts`
- Modify: `src/summary-publish.ts`
- Modify: `src/support-files.ts`
- Modify: `src/json-value.ts`
- Modify: `src/ipc/process-supervisor.ts`
- Modify: `src/quality-model.ts`
- Modify: `src/voice-profiles.ts`
- Modify: `src/audio-review.ts`
- Modify: `src/summary-playback.ts`
- Modify: `src/summary-content.ts`
- Modify: `src/calendar-model.ts`
- Modify: `src/correction-candidates.ts`
- Modify: `src/speaker-refinement.ts`
- Modify: `src/aligned-speakers.ts`
- Modify: `src/note-timing.ts`
- Modify: `src/meeting-dates.ts`
- Test: `tests/i18n.test.ts`

**Interfaces:**
- Consumes: `t(source, vars?)`, `getLocale()`.
- Produces: English UI strings for every `t()` key used in `src/`.

- [ ] **Step 1: Add a catalog coverage test**

Extend `tests/i18n.test.ts` to parse all `src/**/*.ts` files with the TypeScript compiler API, collect every call to `t()` whose first argument is a string literal, and assert each key exists in `EN`. Also assert `EN` has no empty values.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx tsx --test tests/i18n.test.ts`
Expected: FAIL listing missing English keys.

- [ ] **Step 3: Wrap UI strings and add English catalog entries**

For each file listed above, replace user-facing Korean string literals with `t('...')`. For interpolated strings use `t('...', {name:value})`. Do not wrap strings used as regexes, IDs, storage keys, or legacy Korean note markers. Add every new key to `src/i18n/en.ts` with natural English. Keep Korean as the source key so existing behavior and tests remain unchanged when locale is `ko`.

- [ ] **Step 4: Run catalog coverage and full TypeScript tests**

Run: `npx tsx --test tests/i18n.test.ts && npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src tests/i18n.test.ts
git commit -m "feat(i18n): localize plugin UI and errors"
```

### Task 5: Worker locale, ASR language, and worker messages

**Files:**
- Create: `worker/i18n.py`
- Create: `worker/locales/en.json`
- Modify: `worker/main.py`
- Modify: `worker/text_worker.py`
- Modify: `worker/streaming_phrase.py`
- Modify: `worker/retranscribe.py`
- Modify: `worker/post_alignment.py`
- Modify: `worker/community_pipeline.py`
- Modify: `worker/community_diarize.py`
- Modify: `worker/capture.py`
- Modify: `worker/system_capture.py`
- Modify: `worker/quality.py`
- Modify: `worker/stage_artifacts.py`
- Modify: `worker/source_audio.py`
- Modify: `worker/legacy_recovery.py`
- Modify: `worker/postprocess_rescan.py`
- Modify: `worker/voice_features.py`
- Modify: `worker/dictionary.py`
- Modify: `worker/live_speakers.py`
- Modify: `src/bridge.ts`
- Modify: `src/main.ts`
- Modify: `src/dictionary.ts`
- Test: `tests/test_i18n.py`
- Test: `tests/test_streaming_phrase.py`
- Test: `tests/test_text_pipeline.py`
- Test: `tests/test_retranscribe.py`
- Test: `tests/test_system_capture.py`

**Interfaces:**
- Consumes: `pipeline.json.language`, `--language` CLI.
- Produces: `worker.i18n.set_language(locale)`, `worker.i18n.get_language()`, `worker.i18n.t(source, **vars)`.
- Produces: `StreamingPhrase(session,start,context,language='ko')`, `GrowingPhrase(backend,start,transcript_mode='clean',language='ko')`.

- [ ] **Step 1: Write failing worker i18n tests**

Create `tests/test_i18n.py`:

```python
import unittest
from worker.i18n import set_language,t
class I18nTests(unittest.TestCase):
    def tearDown(self): set_language('ko')
    def test_english_and_interpolation(self):
        set_language('en')
        self.assertEqual(t('회의가 없습니다.'), 'No meeting is loaded.')
        self.assertEqual(t('필요한 항목: {items}',items='Python'), 'Required: Python')
    def test_unknown_locale_falls_back_to_korean(self):
        set_language('ja')
        self.assertEqual(t('회의가 없습니다.'),'회의가 없습니다.')
```

Add tests that `StreamingPhrase(..., language='en')` passes `English` to `init_streaming`, `GrowingPhrase(..., language='en')` passes `en` to `transcribe`, and `text_worker` uses `pipeline.json.language` for `session.transcribe`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `.venv/bin/python -m unittest tests.test_i18n tests.test_streaming_phrase -v`
Expected: FAIL because `worker/i18n.py` and language parameters are missing.

- [ ] **Step 3: Implement worker locale core**

Create `worker/i18n.py` with `SUPPORTED_LANGUAGES=('ko','en')`, `set_language`, `get_language`, `is_supported`, and `t(source, **vars)`. Load `worker/locales/en.json` as a source-string map. `t` returns the source for `ko`, the English entry for `en`, and falls back to the source for unknown locales. Create `worker/locales/en.json` with initial entries.

In `worker/main.py`, add `--language` (default `ko`) and call `set_language(args.language)` before `main(args)`. In `text_worker.run`, read `config.get('language','ko')`, call `set_language`, and use it for all ASR calls.

- [ ] **Step 4: Propagate ASR language**

Update `StreamingPhrase.__init__(..., language='ko')` to map `ko`→`Korean`, `en`→`English`; update `GrowingPhrase.__init__(..., language='ko')` to pass `language` to `transcribe`. Update `text_worker` to construct both with `language` and use `language=language` in batch `session.transcribe`.

Update `retranscribe.py` to accept `--language`, call `set_language`, and use `language` in `session.transcribe`. Update `post_alignment.py` to accept a language name and use it in `aligner.align` (default `Korean`), and update `community_pipeline.py` to read `pipeline.json.language` and pass `Korean`/`English`.

- [ ] **Step 5: Localize worker messages**

Replace user-facing Korean strings in all worker modules listed above with `t('...')`. Add every key to `worker/locales/en.json`. Keep protocol values, IDs, file names, and regexes unchanged. Add a parity test that scans `worker/*.py` for `t('...')` literals and asserts each exists in `en.json`.

- [ ] **Step 6: Pass language from TypeScript**

Add `language` to `WorkerBridge.start(...)` and append `--language`. In `main.ts`, pass `this.settings.locale` to every `bridge.start(...)` call and write `language:this.settings.locale` into `pipeline.json`. Add `--language` to `retranscribe.py` and `dictionary.py` invocations. Update `LocalDictionary` to accept and pass `language`.

- [ ] **Step 7: Run worker and TypeScript tests**

Run: `.venv/bin/python -m unittest discover -s tests -p 'test_*.py' -v && npx tsx --test tests/ipc-contract.test.ts tests/continuous-recording.test.ts`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add worker src/bridge.ts src/main.ts src/dictionary.ts tests/test_i18n.py tests/test_streaming_phrase.py tests/test_text_pipeline.py tests/test_retranscribe.py tests/test_system_capture.py
git commit -m "feat(i18n): localize worker and propagate ASR language"
```

### Task 6: Native helper and installer localization

**Files:**
- Modify: `native/SystemAudioBridge.swift`
- Modify: `native/CalendarBridge.swift`
- Modify: `native/AudioInfo.plist`
- Modify: `native/Info.plist`
- Create: `native/Info-en.plist`
- Create: `native/en.lproj/InfoPlist.strings`
- Create: `native/ko.lproj/InfoPlist.strings`
- Modify: `scripts/build_native.sh`
- Modify: `src/calendar.ts`
- Create: `installer/i18n.py`
- Create: `installer/locales/en.json`
- Modify: `installer/setup_runtime.py`
- Modify: `installer/verify_models.py`
- Modify: `installer/Install Local Meeting Support.command`
- Test: `tests/test_runtime_installer.py`
- Test: `tests/test_distribution.py`

**Interfaces:**
- Consumes: `getLocale()` in `calendar.ts`, `--language` in native helpers, `LOCAL_MEETING_LANG` in installer.
- Produces: `calendar-bridge-en` alongside `calendar-bridge`; localized helper app resources.

- [ ] **Step 1: Add native language selection**

In `SystemAudioBridge.swift`, parse `--language <code>` from `CommandLine.arguments` (default `ko`) and add a `tr(source)` function backed by an English dictionary. Replace all user-facing Korean strings with `tr('...')`. In `system_capture.py`, pass `--language` to the helper from the `language` constructor argument.

In `CalendarBridge.swift`, read `language` from the JSON request (default `ko`) and add `tr(source)`. Replace all user-facing Korean strings. In `calendar.ts`, include `language:getLocale()` in every `calendarCall` request and select `helper+'-en'` when locale is `en`.

- [ ] **Step 2: Localize permission strings and build resources**

Keep `AudioInfo.plist` Korean defaults and add `native/en.lproj/InfoPlist.strings` with English `NSAudioCaptureUsageDescription` and `NSMicrophoneUsageDescription`; add `native/ko.lproj/InfoPlist.strings` with the existing Korean values. Update `scripts/build_native.sh` to copy `*.lproj` into `Local Meeting Audio.app/Contents/Resources/`.

Keep `Info.plist` Korean for `calendar-bridge` compatibility. Create `native/Info-en.plist` with English `NSCalendarsFullAccessUsageDescription`. Update `scripts/build_native.sh` to build `dist/native/calendar-bridge-en` using `Info-en.plist`.

- [ ] **Step 3: Localize installer**

Create `installer/i18n.py` with `set_language`, `get_language`, `t(source, **vars)`, and `detect_language()` reading `LOCAL_MEETING_LANG` (default `ko`). Load `installer/locales/en.json`. Update `setup_runtime.py` and `verify_models.py` to call `set_language(detect_language())` and wrap user-facing strings with `t()`.

Update `Install Local Meeting Support.command` to set `LOCAL_MEETING_LANG=en` when `LANG`/`LC_ALL` starts with `en`, export it, and print English messages; otherwise keep Korean. Ensure `setup_runtime.py` receives the variable.

- [ ] **Step 4: Run installer/distribution tests and native build**

Run: `.venv/bin/python -m unittest tests.test_runtime_installer tests.test_distribution -v && scripts/build_native.sh && test -x dist/native/calendar-bridge-en && test -f 'dist/native/Local Meeting Audio.app/Contents/Resources/en.lproj/InfoPlist.strings'`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add native installer scripts/build_native.sh src/calendar.ts tests/test_runtime_installer.py tests/test_distribution.py
git commit -m "feat(i18n): localize native helpers and installer"
```

### Task 7: Documentation, full verification, and release

**Files:**
- Modify: `docs/STATUS.ko.md`
- Modify: `docs/STREAMING-NOTES.ko.md`
- Modify: `docs/DEVELOPMENT.md`
- Modify: `docs/releases/README.md`
- Create: `docs/releases/v0.20.0.md`
- Modify: `package.json`, `package-lock.json`, `manifest.json`, `versions.json`
- Modify: `road_map.md`

- [ ] **Step 1: Update docs**

Document the locale setting, English ASR/AI behavior, note timing verification, and the remaining manual E2E matrix. Add `0.20.0` to `versions.json` with the current `minAppVersion` from `manifest.json`.

- [ ] **Step 2: Run full verification**

Run:

```bash
npm run lint:community
npm run check
npm run package:distribution
scripts/build_native.sh
git diff --check
```

Expected: all pass; TypeScript and Python test counts reflect the new tests.

- [ ] **Step 3: Commit docs and version bump**

```bash
git add docs road_map.md package.json package-lock.json manifest.json versions.json
git commit -m "chore(release): bump version to 0.20.0"
```

- [ ] **Step 4: Merge to develop and release**

Merge `feature/i18n-multilingual` into `develop`, run full verification on `develop`, create `release/0.20.0`, open/merge PR to `main`, tag `0.20.0`, watch `.github/workflows/release.yml`, replace release notes with `docs/releases/v0.20.0.md`, verify assets, merge release back into `develop`, and push all branches.

## Self-Review

- Spec coverage: locale core (Task 1), AI presets/skills (Task 2), AI/notes (Task 3), UI (Task 4), worker/ASR (Task 5), native/installer (Task 6), docs/release (Task 7).
- Type consistency: `Locale`, `t`, `defaultAIPresets`, `localizeBuiltInPresets`, `aiSkills`, `SummaryInput.locale`, `set_language`, and `StreamingPhrase`/`GrowingPhrase` language parameters are defined before use.
- Review focus coverage: locale switch preservation (Tasks 1–2), missing catalog keys (Task 4), legacy session fallback (Task 5), English ASR propagation (Task 5), locale-specific summary hashes (Task 3).
- No placeholders remain; each task has exact files, interfaces, tests, commands, and commit steps.