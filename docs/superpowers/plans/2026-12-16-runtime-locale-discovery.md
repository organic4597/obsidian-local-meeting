# Runtime Locale Discovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a `locales/<code>.json` source of truth that the plugin, worker, and installer discover at runtime so a new translation file enables a new language without code changes.

**Architecture:** One locale file per language carries metadata plus `messages`, `worker`, `installer`, and `native` maps. The plugin validates and loads files from its own `locales/` folder first and the compatible support tree second, while bundled `ko`/`en` remain available for three-file installs. Workers and installers read the same file format from their locale directories; native helpers use optional runtime message maps while permission strings stay build-time `lproj` resources.

**Tech Stack:** TypeScript, Node `fs`/`path`, Obsidian API, Python 3.11, Swift 5, shell installer, esbuild.

**Spec:** `docs/superpowers/specs/2026-12-16-runtime-locale-discovery-design.md`

## Global Constraints

- Default locale remains `ko`; a missing or invalid saved locale falls back to `ko`.
- Built-in `ko` and `en` must work without any external locale file.
- Locale file names are `<code>.json`; `locale` must match the file name and `^[A-Za-z0-9-]{2,35}$`.
- `label` is required and non-empty; `messages`, `worker`, `installer`, and `native` are optional objects.
- Missing translations fall back in this order: selected locale, bundled English, Korean source.
- User notes, transcripts, custom/edited presets, and existing meeting data are never translated or overwritten.
- New locale files must not require TypeScript, Python, Swift, or installer source edits.
- `npm run lint:community`, `npm run check`, `npm run package:distribution`, `scripts/build_native.sh`, and `git diff --check` must pass.

## Review Focus

- A locale file whose name and `locale` field differ must be rejected without breaking other locales.
- A locale file with valid metadata but missing `messages` must be selectable only if another section supplies strings; empty translations must not replace Korean source with blanks.
- Two locale files with the same `locale` must resolve deterministically with the plugin folder winning.
- A saved locale whose file was removed must fall back to `ko` and persist that fallback.
- Placeholder names/counts in a translation must match the source key; mismatches must fail tests.
- Existing three-file/BRAT installs must still show Korean and English without a `locales/` folder.

---

### Task 1: Locale source files and build/validation tooling

**Files:**
- Create: `locales/ko.json`
- Create: `locales/en.json`
- Create: `scripts/build_locales.mjs`
- Create: `scripts/locales.mjs`
- Modify: `package.json`
- Test: `tests/locales-build.test.ts`

**Interfaces:**
- Produces: `loadLocaleFile(path): {locale,label,asr?,messages,worker,installer,native}`
- Produces: `mergeLocaleFiles(paths): Record<string,LocaleFile>`
- Produces: `npm run build:locales`
- Produces: `dist/locales/*.json` and `dist/support/locales/*.json`

- [ ] Write failing tests that load `locales/en.json`, assert `locale==='en'`, `label==='English'`, `messages['회의가 없습니다.']==='No meeting is loaded.'`, and `worker['회의가 없습니다.']==='No meeting is loaded.'`; assert invalid file/locale mismatch throws.
- [ ] Run `npx tsx --test tests/locales-build.test.ts`; expected FAIL because files/script do not exist.
- [ ] Create `locales/ko.json` with `{locale:'ko',label:'한국어',asr:{code:'ko',name:'Korean'},messages:{},worker:{},installer:{},native:{}}`.
- [ ] Create `locales/en.json` by merging current `src/i18n/en.ts` into `messages`, `worker/locales/en.json` into `worker`, `installer/locales/en.json` into `installer`, `native:{}`, `asr:{code:'en',name:'English'}`.
- [ ] Implement `scripts/locales.mjs` with `loadLocaleFile`, `mergeLocaleFiles`, placeholder validation, and locale-code validation.
- [ ] Implement `scripts/build_locales.mjs`: validate all `locales/*.json`, write `dist/locales` and `dist/support/locales`, and verify `src/i18n/en.ts` matches `locales/en.json.messages`.
- [ ] Add `build:locales` script and run it before `build`/`package:distribution`.
- [ ] Run `npx tsx --test tests/locales-build.test.ts`; expected PASS.
- [ ] Commit.

### Task 2: Plugin locale registry and dynamic selectors

**Files:**
- Modify: `src/i18n.ts`
- Modify: `src/views/meeting-settings.ts`
- Modify: `src/main.ts`
- Test: `tests/i18n.test.ts`

**Interfaces:**
- Consumes: `loadLocaleFile` semantics from Task 1.
- Produces: `Locale=string`, `LocaleInfo`, `configureLocales(dirs:string[]):void`, `availableLocales():LocaleInfo[]`, `hasLocale(value):boolean`, `intlLocale(locale):string`.
- Existing: `t`, `tf`, `tLocale`, `getLocale`, `setLocale`, `localeLabel`.

- [ ] Write failing tests using a temp locale directory containing `xx.json` (`label:'Test'`, `messages:{'회의가 없습니다.':'No meetings (test)'}`) and assert `configureLocales([dir])` makes `hasLocale('xx')`, `availableLocales()` includes it, `tLocale('xx','회의가 없습니다.')` returns the test text, and `setLocale('xx')` works.
- [ ] Add tests for invalid file/locale mismatch ignored, duplicate locale plugin-dir precedence, missing-file fallback to `ko` at `main` level, and placeholder parity for loaded catalogs.
- [ ] Run `npx tsx --test tests/i18n.test.ts`; expected FAIL.
- [ ] Implement `Locale=string`, `LocaleInfo`, dynamic catalogs, `configureLocales`, `availableLocales`, `hasLocale`, `intlLocale`, and fallback order selected locale → bundled English → Korean source.
- [ ] Keep bundled `EN` as fallback and `DEFAULT_LOCALE='ko'`; preserve `isLocale` behavior for builtins and loaded locales.
- [ ] Replace `SUPPORTED_LOCALES` usage in settings with `availableLocales()`; render `label` and select `settings.locale`.
- [ ] Add `Main.localeDirectories()` returning plugin `locales/` and compatible support `locales/`; call `configureLocales()` before reading `settings.locale` in `onload` and before `setLocale`.
- [ ] Update `src/main.ts` locale validation to accept loaded locales and fallback to `ko`.
- [ ] Run `npx tsc --noEmit && npx tsx --test tests/i18n.test.ts`; expected PASS.
- [ ] Commit.

### Task 3: Locale-aware AI presets, skills, notes, and formatting

**Files:**
- Modify: `src/ai-presets.ts`
- Modify: `src/ai-skills.ts`
- Modify: `src/meeting-dates.ts`
- Modify: `src/calendar.ts`
- Modify: `src/calendar-model.ts`
- Modify: `src/meeting-files.ts`
- Modify: `src/ai-summary.ts`
- Test: `tests/ai-presets.test.ts`, `tests/ai-skills.test.ts`, `tests/ai-summary.test.ts`, `tests/meeting-files.test.ts`, `tests/i18n.test.ts`

**Interfaces:**
- Consumes: `availableLocales()`, `hasLocale()`, `tLocale()`, `intlLocale()`.
- Produces: locale-aware `defaultAIPresets(locale)`, `localizeBuiltInPresets`, `aiSkills(locale)`, `meetingNoteHeader(...,locale)`, `eventDateLabel(...,locale)`.

- [ ] Write a temp locale `xx.json` whose `messages` translate all built-in preset/skill strings (test can copy `en` messages and prepend `XX ` to a few keys), then assert `defaultAIPresets('xx')` and `aiSkills('xx')` use it and contain no Hangul for fully translated fields.
- [ ] Assert `localizeBuiltInPresets([...], 'xx')` replaces only unmodified built-ins and preserves user edits/custom presets.
- [ ] Assert `summaryInput(...,'xx').sourceHash` differs from `en` and `summaryMarkdown` uses `xx` headings.
- [ ] Run tests; expected FAIL.
- [ ] Update `localizeBuiltInPresets` known-hash locale list from `availableLocales()` instead of `['ko','en']`.
- [ ] Update `aiSkills(locale)` for non-`en` locales to translate names/descriptions/instructions via `tLocale`; keep explicit `EN_SKILL_TEXT` for `en`.
- [ ] Replace `locale==='ko'?'ko-KR':'en-US'` formatting with `intlLocale(locale)` in calendar and meeting date formatting.
- [ ] Run `npx tsc --noEmit && npx tsx --test tests/ai-presets.test.ts tests/ai-skills.test.ts tests/ai-summary.test.ts tests/meeting-files.test.ts tests/i18n.test.ts`; expected PASS.
- [ ] Commit.

### Task 4: Worker dynamic locale files and ASR metadata

**Files:**
- Modify: `worker/i18n.py`
- Modify: `worker/main.py`
- Modify: `worker/text_worker.py`
- Modify: `worker/streaming_phrase.py`
- Modify: `worker/retranscribe.py`
- Modify: `worker/post_alignment.py`
- Modify: `worker/community_pipeline.py`
- Modify: `worker/community_diarize.py`
- Modify: `worker/live_speakers.py`
- Modify: `worker/dictionary.py`
- Test: `tests/test_i18n.py`, `tests/test_streaming_phrase.py`, `tests/test_text_pipeline.py`, `tests/test_retranscribe.py`, `tests/test_system_capture.py`

**Interfaces:**
- Consumes: locale file schema from Task 1.
- Produces: `configure(directories)`, `available_languages()`, `language_name(locale)`, `language_code(locale)`, `t(source, **vars)`.

- [ ] Write failing tests with a temp locale dir `xx.json` (`asr:{code:'xx',name:'Xx'}`, `worker:{'회의가 없습니다.':'No meetings (worker)'}`) and assert `configure([dir])`, `set_language('xx')`, `t(...)`, `language_name('xx')=='Xx'`, `language_code('xx')=='xx'`, and unknown locale fallback `ko`.
- [ ] Add tests that `StreamingPhrase(..., language='xx')` passes `Xx` to `init_streaming`, `GrowingPhrase(..., language='xx')` passes `xx` to `transcribe`, and `text_worker` reads `pipeline.json.language`/`asr` metadata.
- [ ] Run `.venv/bin/python -m unittest tests.test_i18n tests.test_streaming_phrase -v`; expected FAIL.
- [ ] Implement locale discovery in `worker/i18n.py` with default dirs `worker/locales`, `support/locales`, and configured dirs; load `worker`/`messages` maps with English fallback; expose `language_name`/`language_code`.
- [ ] Add `--locale-dir` to worker entry points and pass it through `main.py`, `text_worker`, `retranscribe`, `dictionary`, `community_pipeline`, `community_diarize`, `live_speakers`, and `SystemCapture` helper args.
- [ ] Keep `pipeline.json.language` authoritative for sessions and legacy missing-language fallback `ko`.
- [ ] Run Python worker tests; expected PASS.
- [ ] Commit.

### Task 5: Installer locale discovery

**Files:**
- Modify: `installer/i18n.py`
- Modify: `installer/Install Local Meeting Support.command`
- Modify: `installer/setup_runtime.py`
- Modify: `installer/verify_models.py`
- Test: `tests/test_runtime_installer.py`

**Interfaces:**
- Consumes: locale file schema from Task 1.
- Produces: `available_languages()`, `locale_label(locale)`, `detect_language()` using `LOCAL_MEETING_LANG`/system locale and available files.

- [ ] Write failing tests that create a temp locale file `xx.json` with `installer:{'설치 경로':'Install path'}` and assert `configure([dir])`, `set_language('xx')`, `t('설치 경로')`, and `detect_language()` with `LOCAL_MEETING_LANG=xx`.
- [ ] Run `.venv/bin/python -m unittest tests.test_runtime_installer -v`; expected FAIL.
- [ ] Implement locale-file discovery in `installer/i18n.py` (`installer`/`messages` maps, English fallback, legacy `installer/locales` fallback).
- [ ] Update `detect_language` to map system locale (`ja_JP` → `ja`) only when a file exists; unknown values fall back `ko`.
- [ ] Update `.command` to pass arbitrary `LOCAL_MEETING_LANG` through and use `locales/<code>.json` existence for shell fallback; keep early bootstrap messages Korean/English.
- [ ] Run installer tests; expected PASS.
- [ ] Commit.

### Task 6: Native runtime message catalogs

**Files:**
- Modify: `native/SystemAudioBridge.swift`
- Modify: `native/CalendarBridge.swift`
- Modify: `worker/system_capture.py`
- Modify: `src/calendar.ts`
- Modify: `src/main.ts`
- Test: `tests/test_native_localization.py`, `tests/test_system_capture.py`, `tests/i18n.test.ts`

**Interfaces:**
- Consumes: locale file `native` map and `localeDir`.
- Produces: `--locale-dir` for SystemAudioBridge, `localeDir` request field for CalendarBridge.

- [ ] Add tests that native helpers accept `--locale-dir`/`localeDir` and load `native`/`messages` maps, while `en` still uses bundled dictionary and permission `lproj` files remain unchanged.
- [ ] Add a test that `src/calendar.ts` includes `localeDir` in calendar requests and passes it to `calendar-bridge-en`.
- [ ] Run tests; expected FAIL.
- [ ] Implement Swift locale-file loading (JSONSerialization) with safe fallback to existing English dictionary and Korean source.
- [ ] Pass locale directory from worker/plugin to helper processes.
- [ ] Run `scripts/build_native.sh` and native/Python tests; expected PASS.
- [ ] Commit.

### Task 7: Packaging, docs, and release

**Files:**
- Modify: `package_distribution.py` (actual path `scripts/package_distribution.py`)
- Modify: `esbuild.config.mjs`
- Modify: `docs/DEVELOPMENT.md`
- Modify: `docs/releases/README.md`
- Create: `docs/releases/v0.21.0.md`
- Modify: `docs/STATUS.ko.md`, `docs/STREAMING-NOTES.ko.md`, `road_map.md`
- Modify: `package.json`, `package-lock.json`, `manifest.json`, `versions.json`

**Interfaces:**
- Consumes: `npm run build:locales`, `dist/locales`, `dist/support/locales`.

- [ ] Ensure `npm run build` copies `dist/locales` and `dist/support/locales`; package support zip includes `support/locales`, and installer can read `support/locales`.
- [ ] Add `locales/en.json` to support compatibility markers so old support trees are not mixed with new locale code.
- [ ] Document adding a language: copy `locales/en.json` to `locales/<code>.json`, translate values, set `label`/`asr`, place in plugin `locales/` for immediate use or repo `locales/` for release.
- [ ] Run `npm run lint:community`, `npm run check`, `npm run package:distribution`, `scripts/build_native.sh`, `git diff --check`.
- [ ] Bump version to `0.21.0`, update `versions.json`, release notes with manual E2E caveats.
- [ ] Commit, merge to `develop`, verify, create `release/0.21.0`, PR to `main`, tag `0.21.0`, verify release assets, merge back to `develop`.

## Self-Review

- Spec coverage: locale source/build (Task 1), plugin loader/settings (Task 2), AI/presets/notes/formatting (Task 3), worker/ASR (Task 4), installer (Task 5), native runtime messages (Task 6), packaging/release (Task 7).
- Review focus tests are assigned to Tasks 1–4 and 7.
- No placeholders: exact files, interfaces, and commands are listed.
- Type consistency: `Locale` is string, `LocaleInfo`, `configureLocales`, `availableLocales`, `hasLocale`, `intlLocale`, `language_name`, `language_code` are defined before use.