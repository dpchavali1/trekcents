# Help rehaul + store-update fallback — progress (2026-11-06)

Two independent changes, both UNCOMMITTED on `main`. Nothing pushed. All checks green at time of writing:
app jest 182 suites pass, web vitest 385 pass, app + web typecheck clean, `expo lint` clean.

## 1. Help rehaul (branch to create: `help-rehaul`)
- `src/help/content.ts`: every answer rewritten in plain, kid-friendly language (en/hi/te). Entry ids and
  feature-flag `needs` unchanged (web deep links `/help#help-<id>` rely on them). New: `example` entry in
  `start`, new `words` topic (`glossary`). `why` is now web-only (app shows highlights in About).
  Topic titles renamed (Start here, People in your group, Splitting it your way, Handy tools, Paying back, ...).
- Videos removed: `assets/tutorials/*.mp4`, `HelpVideoPlayer.tsx`, `helpVideoSources.ts`, `HELP_VIDEOS`,
  `tests/setupVideo.js` (+ jest `setupFiles` in package.json), `expo-video` package + app.json plugin,
  `pod install` dropped ExpoVideo from `ios/Podfile.lock` and `project.pbxproj`. Web Help video section removed.
- Settings: `help` section = HelpList + "Still stuck?" Contact us; new `about` section = description,
  highlights, Share / QR / Contact / Privacy, version. QR back goes to About. testIDs `about-*`.
- i18n: new keys in `src/i18n/resources.json` and `web/src/i18n/webResources.json`; removed
  "Help and about", "Watch how", "Back to help", "Read the written steps for this video".
- Tests updated: tests/ui/help, settings; web/test/help, highlights, phase7.

## 2. Store update flexible fallback (branch to create: `store-update-flexible-fallback`)
- Review P2 on PR #101: `startUpdate(true)` in expo-in-app-updates 0.13 requests IMMEDIATE only and fails when
  Play disallows it. `startStoreUpdate` now re-checks and passes `undefined` when `immediateAllowed === false`.
- Files: `src/features/app/storeUpdate.ts`, `tests/ui/storeUpdate.test.tsx` only.

## Left
1. Done: #102 + #103 squash-merged 2026-11-07 (57906fd). Web Help live in prod 2026-11-07 (worker
   `02a38157`, from 57906fd; web-only change, no migrations).
2. Done 2026-11-07: fresh release builds from 57906fd installed on both phones (Android APK on
   R3GL70JYLRW, sha256 cb89ef09…; iOS device build on HV via devicectl). Not yet opened/checked.
3. Native-speaker review of new hi/te Help text.
4. Device check: Android update banner with a flexible-only Play update.
