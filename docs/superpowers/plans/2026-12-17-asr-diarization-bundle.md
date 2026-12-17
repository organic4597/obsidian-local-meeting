# ASR + Speaker-Diarization Bundle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Publish a versioned ASR + speaker-diarization bundle manifest with each GitHub Release and let the plugin detect missing/outdated installs and show an install/update popup or link.

**Architecture:** Keep the existing verified support/installer archive (multi-GB models cannot be GitHub assets). Add `installer/recipe.json` `bundleVersion`, generate `asr-diarization-bundle.json` in `scripts/package_distribution.py`, upload it in `.github/workflows/release.yml`, and add a pure `src/asr-bundle.ts` detector consumed by `src/main.ts` and `src/views/meeting-settings.ts`.

**Tech Stack:** TypeScript (ES2022, node:test via tsx), Obsidian API, Python 3.11 stdlib, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-17-asr-diarization-bundle-design.md`

## Global Constraints

- Plugin must never download or execute Python/packages/models/installers.
- Do not modify user meetings, recordings, `data.json`, `local-runtime.json`, or model caches.
- Manifest asset name is exactly `asr-diarization-bundle.json`; install location is exactly `~/Library/Application Support/obsidian-local-meeting/runtime`.
- `bundleVersion` is independent of the plugin version and only changes when the ASR/diarization recipe changes.
- Every new Korean source string passed to `t()`/`i18nT()`/`tf()` must have an English entry in `locales/en.json`.
- Code/test on 168; macOS-only packaging is verified by CI.

## Review Focus

- A missing/corrupt `installation.json` must not crash startup or be mistaken for a healthy install.
- A slow/unreachable GitHub manifest must not block startup, recording, or show a false update warning.
- A manifest with a non-HTTPS or foreign download host must be rejected.
- Existing 0.21.x installs without `bundleVersion` must still be treated as installed when support and runtime are complete.
- Dismissing the popup must not suppress a later, different required version.

---

### Task 1: Bundle manifest in distribution package

**Files:**
- Modify: `installer/recipe.json` (add `bundleVersion`)
- Modify: `scripts/package_distribution.py`
- Test: `tests/test_distribution.py`

**Interfaces:**
- Produces: `bundle_manifest(version, archive, recipe, repository)` returning a dict; `package()` writes `asr-diarization-bundle.json` and returns `bundleManifest` in its result.

- [ ] Write a failing test in `tests/test_distribution.py`: after `module.package(tmp)`, read `asr-diarization-bundle.json`; assert `id == 'asr-diarization'`, `version == recipe['bundleVersion']`, `pluginVersion == manifest version`, `asset.name == result['supportArchive']`, `asset.size == archive.stat().st_size`, `asset.sha256 == hashlib.sha256(archive.read_bytes()).hexdigest()`, `asset.url` starts with `https://github.com/organic4597/obsidian-local-meeting/releases/download/`, `installLocation == '~/Library/Application Support/obsidian-local-meeting/runtime'`, `models.asr.revision == recipe['models']['asr']['revision']`, `models.diarization.revision == recipe['models']['community']['revision']`.
- [ ] Run `python3 -m unittest tests/test_distribution.py` on 168; expected: skipped on Linux (`sys.platform != 'darwin'`). The test is verified in macOS CI.
- [ ] Implement `bundle_manifest` and call it from `package()`. Use `repository='organic4597/obsidian-local-meeting'` default. Write JSON with trailing newline.
- [ ] Add `bundleVersion: "1.0.0"` to `installer/recipe.json`.
- [ ] Commit: `feat(release): publish ASR/diarization bundle manifest`.

### Task 2: Installer records bundle version

**Files:**
- Modify: `installer/setup_runtime.py`
- Test: `tests/test_runtime_installer.py`

**Interfaces:**
- Consumes: recipe dict with optional `bundleVersion`.
- Produces: `installation.json` receipt with `bundleVersion` top-level when present.

- [ ] Write failing test: `finish(root, runtime, {'version':'0.22.0','bundleVersion':'1.0.0','recipe':{...}})` writes `installation.json` preserving `bundleVersion`. Also test `main` receipt construction indirectly through a small helper `bundle_receipt(version, recipe, runtime)` if needed; the minimal assertion is that `finish` does not strip fields it is given.
- [ ] Since `finish` already writes the receipt verbatim, add a helper `build_receipt(version, recipe, runtime)` in `setup_runtime.py` used by `main`, returning `{'schemaVersion':1,'version':version,'bundleVersion':recipe.get('bundleVersion',''),'recipe':recipe,'runtime':runtime}`. Test that helper.
- [ ] Implement `build_receipt` and use it in `finish(...)` call in `main`.
- [ ] Run `python3 -m unittest tests/test_runtime_installer.py`; expected PASS.
- [ ] Commit: `feat(installer): record bundle version in installation receipt`.

### Task 3: Pure bundle detection module

**Files:**
- Create: `src/asr-bundle.ts`
- Test: `tests/asr-bundle.test.ts`

**Interfaces:**
- Consumes: `SupportStatus` from `./support-files`; `t` from `./i18n`.
- Produces:
  - `export const BUNDLE_MANIFEST_URL`, `BUNDLE_RELEASES_URL`
  - `export interface BundleManifest`, `InstalledBundle`, `BundleStatus`
  - `export type BundleState='missing'|'outdated'|'incompatible'|'installed'|'unknown'`
  - `export function parseBundleManifest(value:unknown):BundleManifest|null`
  - `export function readInstalledBundle(home:string):InstalledBundle|null`
  - `export function resolveBundleStatus(input:{pluginVersion:string;support:SupportStatus;runtimeMissing:readonly string[];installed:InstalledBundle|null;latest:BundleManifest|null}):BundleStatus`
  - `export function bundleMessage(status:BundleStatus):string`
  - `export async function fetchBundleManifest(transport:(url:string)=>Promise<{status:number;text:string}>,url?:string,timeoutMs?:number):Promise<BundleManifest|null>`

- [ ] Write failing tests covering: valid manifest parse; rejects wrong schema/id, non-HTTPS, foreign host, bad sha256/size/name; missing/corrupt installation receipt returns null; missing support or runtime -> `missing`; support `outdated` -> `outdated`; support `incompatible` -> `incompatible`; healthy legacy install with no bundleVersion -> `installed` even if `latest` version differs; healthy install with older `bundleVersion` than `latest` -> `outdated`; healthy install with matching version -> `installed`; `latest=null` (unreachable) with healthy local -> `installed`; `bundleMessage` returns non-empty Korean for each non-installed state; `fetchBundleManifest` returns parsed manifest for 200, null for non-200, invalid JSON, transport rejection, and timeout (inject a transport that never resolves and `timeoutMs:5`).
- [ ] Run `npx tsx --test tests/asr-bundle.test.ts`; expected FAIL (module missing).
- [ ] Implement `src/asr-bundle.ts`. URL allowlist: `github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`. Manifest validation: exact `id`, `schemaVersion===1`, non-empty `version`/`pluginVersion`, asset name ending `.zip`, safe integer size > 0, 64-char lowercase hex sha256, `installLocation` non-empty, model revision strings.
- [ ] Run test; expected PASS.
- [ ] Commit: `feat(plugin): detect ASR/diarization bundle state`.

### Task 4: Plugin popup, settings link, and manifest transport

**Files:**
- Modify: `src/main.ts`
- Modify: `src/views/meeting-settings.ts`
- Modify: `locales/en.json`

**Interfaces:**
- Consumes: all exports from `src/asr-bundle.ts`; `requestUrl` from `obsidian`.
- Produces: `LocalMeeting.localBundleStatus`, `LocalMeeting.localBundleMessage`, `LocalMeeting.openBundleInstall()`, `LocalMeeting.checkBundleNotice()`.

- [ ] Store dismissal with `App.loadLocalStorage`/`saveLocalStorage` under `local-meeting.bundleNoticeDismissed` (never in synced `data.json`).
- [ ] Implement `localBundleStatus` combining `supportStatus`, `localRuntimeMissing`, `readInstalledBundle(homedir())`, and a cached `latestBundleManifest` fetched once per load. `localBundleMessage` uses `bundleMessage`. `openBundleInstall()` opens `BUNDLE_RELEASES_URL` (or validated `latest.asset.url`).
- [ ] Implement `checkBundleNotice()`: if state is `installed`/`unknown`, return. Key = `${state}:${requiredVersion}`; if `settings.bundlePromptDismissed === key`, return. Show a `Modal` with title, message, asset name/size when known, and buttons `설치 안내`/`업데이트 안내` (opens link) and `나중에` (stores key in local storage). No automatic download.
- [ ] Call `checkBundleNotice()` from `onLayoutReady` after existing writes, catch errors so startup never fails.
- [ ] Update `MeetingSettingsHost` with `localBundleMessage`, `localBundleNeedsInstall`, `openBundleInstall()`. In the `음성 처리 엔진` row use the unified message and show the install/update button when needed; keep reconnect.
- [ ] Add all new Korean source strings to `locales/en.json` with matching placeholders.
- [ ] Run `npx tsx --test tests/i18n.test.ts tests/locales-build.test.ts`; expected PASS.
- [ ] Commit: `feat(plugin): show ASR/diarization bundle install/update notice`.

### Task 5: Release workflow, version, and docs

**Files:**
- Modify: `.github/workflows/release.yml`
- Modify: `manifest.json`, `package.json`, `package-lock.json`, `versions.json`
- Create: `docs/releases/v0.22.0.md`
- Modify: `docs/releases/README.md`, `docs/STATUS.ko.md`, `docs/DEVELOPMENT.md`, `docs/INSTALL.ko.md`, `road_map.md` (version references only)

- [ ] Add `dist/distribution/asr-diarization-bundle.json` to `gh release create` assets and to `SHA256SUMS.txt` inputs in `package_distribution.py`.
- [ ] Update release notes template to mention the ASR + speaker-diarization bundle manifest and that the plugin detects it.
- [ ] Bump version to `0.22.0` in manifest/package/package-lock/versions; keep `minAppVersion` `1.13.0`.
- [ ] Document the detection states, popup, and manual install link in `docs/INSTALL.ko.md` and `docs/DEVELOPMENT.md`; add release notes and index entry.
- [ ] Run `npm run build:locales && npx tsc --noEmit && npm test` on 168; expected PASS.
- [ ] Commit: `chore(release): 0.22.0 ASR/diarization bundle detection`.

### Task 6: Verify and publish

- [ ] Push branch, open PR to `develop`, wait for macOS CI (`Build, Lint, Test & Package`) including distribution test and installer dry-run.
- [ ] Merge to `develop`, create `release/0.22.0`, run CI, merge to `main`, tag `0.22.0`, push tag. Confirm release assets include `asr-diarization-bundle.json` and the support zip.
- [ ] Verify `https://github.com/organic4597/obsidian-local-meeting/releases/latest/download/asr-diarization-bundle.json` returns the manifest and that plugin tests pass against it.