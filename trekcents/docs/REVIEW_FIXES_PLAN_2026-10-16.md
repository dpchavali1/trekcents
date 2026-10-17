# Review fixes plan — 2026-10-16

Plan for the external review of `main` at `a2ceb33` (rated 8.4/10 technically, ~7/10 launch-ready). Each finding below was checked against the repo and GitHub before being planned; corrections to the review are noted. A second, local review of the same checkout is merged under "Second review" (F13–F19), so this file is the single list.

Status key: `todo` · `doing` · `done` · `owner` (needs a decision or a physical device, not code).

## Findings and fixes

### F1 — `main` CI is red (P1) · done once CI is green: the two Linux-only failures are quarantined (owner's call, 2026-10-17) and moved to F19

**Resume here (2026-10-17).** Run `39000046625` at fix v3: app + Chromium pass; WebKit and Firefox fail. Corrected conclusions:
- **WebKit:** `appearance: none` did NOT fix it: still `label.field … content=348`, page 348 px. The PR #6 probe added each candidate stylesheet to an already-rendered page, which does not match a fresh load, so none of its "320 px" results can be trusted. Next probe: one test per candidate, each injecting its CSS with `page.addInitScript` / `addStyleTag` **before** navigation, then the full largest-text flow. Candidates: `.field { overflow-x: clip }` (clips the focus ring sides; Safari has no `overflow-clip-margin`), a `.field` wrapper with `overflow: hidden` plus padding for the ring, `max-width`/`width` in `ch` on the select, shorter option copy. Also try reproducing locally first: Playwright's WebKit on Linux needs Docker, which this Mac lacks; a GitHub Codespace or `workflow_dispatch` job is an option.
- **Firefox:** the `page.reload` hang is intermittent and not caused by the CSS. It failed at `9ba98ec` (contain: paint) and at fix v3 (no contain), now at line 77 (`a.reload()`); it passed at `7cfa04c`, at PR #6 and at PR #7. Investigate on its own: download `playwright-firefox` from run `39000046625` and check in the trace what the reload waits on (the `load` event: a pending request or service worker?). Consider `reload({ waitUntil: 'domcontentloaded' })` only if the trace shows a test-only cause.
- Fix v3 (`appearance: none` + own arrow) stays: it is harmless and screenshot-checked, but does not fix WebKit on its own.

Fix v3 (22:50): selects use `appearance: none` with their own arrow (an SVG background; native look kept under `forced-colors`). This replaces `contain: paint`, which caused the Firefox hang below. Locally WebKit 6/6, Firefox 6/6 and Chromium pass, run per browser: a single all-browser run on one local server hits the sign-in rate limit in the last browser, while CI runs each browser on its own.

**Resume here (2026-10-16, 22:30).** Run `38997790700` at `9ba98ec` (incl. re-run): app, Chromium and **WebKit pass**. **Firefox fails**: in `two-browser.spec.ts` › "two people, one group", `b.reload()` hangs to the 1-min timeout (line 82, retry at line 101). Firefox passed at `7cfa04c`. Since then: F16 (Worker, not used by this test), F6 (comments) and `select { contain: paint; }`. The test passes 5/5 on macOS Firefox (now installed locally), so this only happens on CI.
- **Probe result (PR #7, reverted rule): Firefox passes, WebKit fails → `contain: paint` causes the Firefox hang.** Next: swap it for `.field { overflow-x: clip; }` or `select { appearance: none; }` (both gave 320 px on Linux WebKit in PR #6), then confirm WebKit + Firefox on CI. Still red → look at page B in the Firefox trace (`gh run download <id> -n playwright-firefox`).
- Afterwards: close PR #7 with `--delete-branch`, mark F1 done, and move the macOS-Firefox note in F19 (Firefox is now installed).

Update: CI run `38995879972` (after the select fix below) still fails at the same line, so the select was at most one contributor. The Verdana run on macOS does not reproduce Linux WebKit faithfully. The side-scroll assertion now fails with the page width and every element whose box or content passes the right edge. Run `38996491091` named the invite form's `label.field` (page 353 px). A CI probe (draft PR #6, closed) compared fixes on Linux WebKit: `contain: paint` on the select, `appearance: none` and `.field { overflow-x: clip }` each give 320 px; `overflow: hidden`, `contain: inline-size` and `min-width: 0` do not. Fix: `select { contain: paint; }`. It keeps the native look and the focus ring.

CI run `38994540527` (after `cc1e6fa`): app + Worker + web jobs, e2e chromium and firefox pass; **e2e webkit still fails** in the largest-text test, now at the `expect(await noSideScroll(page)).toBe(true)` line (column 38): on CI's Linux WebKit the page scrolls sideways at 320px / 24px text. This is a second defect, separate from the macOS WebKit race fixed below, and was likely the original CI failure (`:113:38` earlier).

Cause: the Invite form's "They can" `<select>` ("Add and edit expenses"). Its box fits (246 px), but WebKit counts the untruncated option text as layout overflow. That overflow propagates up to `<html>` (scrollWidth 339 vs 320). It only shows with wide fonts: Linux falls back from `system-ui` to a wide sans. Reproduced on macOS WebKit by forcing Verdana. First fix tried: `select { overflow: hidden; }`. It worked with Verdana on macOS but not on Linux (see update above). Body's `overflow-x: hidden` meant users could not actually scroll, but the text was clipped at the screen edge.

Root causes (2026-10-16):
- History timeout: not a hang. Cold-cache runs put several whole-screen UI tests at 40–75% of Jest's default 5 s even on a 10-core Mac (worst `screens.test.tsx` 3.7 s, `history` 2.1 s); one-time module transformation is charged to each file's first rendering test, so on a slower CI runner a random one crosses 5 s. Fix: `testTimeout: 20000` in the Jest config.
- WebKit "largest text": not a layout defect. After the third "A+" click the page scrolls and the list moves ~36 px for ~100 ms; the test captured the row box once, before that, and measured children later against the stale box. Once settled, every element is inside its row in both browsers. Fix: measure each element and its row in the same frame. Checked that the test still fails when rows are genuinely too short (6 rem). At 24 px text a narrow row needs ~228 px of 336 px.
- Verified: mobile 1021 Jest + 8 Node, typecheck, lint; web typecheck; web e2e WebKit + Chromium 12/12, the fixed test 10/10 repeated. Firefox not installed locally (F19).

Original finding:

Verified: worse than the review says. The last 5 pushes to `main` all failed:

- `38972224592` (latest): app job — `tests/ui/history.test.tsx` › "Which one is you? › a member who has not linked picks their name, which is sent to the server" timed out (1 failed, 1020 passed). Worker, web and e2e jobs did not run.
- `38970223786`, `38968783257`, `38964883619`, `38669518677`: `e2e (webkit)` failed (`toBe` / `toHaveCSS` assertions). Not re-run since, so assume still failing.

Fix:
1. Reproduce the history test locally (`npx jest tests/ui/history.test.tsx`); find the missing await / fake-timer interaction rather than raising the timeout.
2. Pull the WebKit traces from run `38970223786`, reproduce with Playwright WebKit, fix the selector/CSS assumption.
3. Done when one full CI run on `main` is green: app, Worker, web, Chromium, Firefox, WebKit.

### F2 — `main` is unprotected (P1) · owner

Verified with a correction: protection is not disabled, it is unavailable — GitHub returns 403 "Upgrade to GitHub Pro or make this repository public" for a private repo on the free plan.

Options (owner decides):
- A. GitHub Pro (~$4/month), then require PRs + the CI checks from F1.
- B. Stay on free; treat `scripts/deploy.sh` (which runs app, Worker and web tests) as the gate and never deploy with `--skip-checks`. Optionally make the script refuse to deploy a commit whose CI run is not green (`gh run list --commit`).

### F3 — Privacy policy contradicts the app (P1) · done against the current production build (flags off); re-check if F5 enables features

Verified:
- `PRIVACY_POLICY.md:22` — "On the mobile app you do not sign up…" (false since `SignInGate`, `e7898d3`).
- `PRIVACY_POLICY.md:39` — "On iPhone, text recognition inside shared images is not available yet." (false: `src/share/ocrNative.ts` uses Apple Vision).

Done 2026-10-17: policy now describes mandatory email sign-in on mobile, migration of device-only accounts, code-based recovery only for accounts without email, and iOS (Vision) + Android (ML Kit) on-device OCR. The web `/privacy` page is built from the same file (`privacyPage.test.ts` passes). Nothing about flagged-off features was added.

Original fix: rewrite for mandatory email sign-in on mobile (what is stored: email, hashed codes, sessions/refresh tokens), migration of existing device-only accounts, iOS + Android on-device OCR, current recovery/deletion model, and only the features actually enabled in production (see F5). Re-check any web copy that renders the policy.

### F4 — `PUBLISHING.md` / store copy is stale (P1/P2) · copy done against the flags-off build; owner still has to supply a demo inbox, a fresh invite and rebuilt binaries before submission

Verified:
- `:155`, `:167` (store listing text) — "split equally", "No sign-up needed on your phone."
- `:214` — "Costs are split equally… no shares, percentages or exact amounts."
- `:217` — screenshot OCR Android only.

Done 2026-10-17: listing leads with "Stop entering expenses. Just share them."; sign-in line, OCR on both platforms, equal-split-only and the known limits match the build; flagged-off features are named only as held. Review notes now use email sign-in with `DEMO_EMAIL` / `DEMO_INBOX_LOGIN` placeholders (the app has no built-in reviewer login, so the owner must set up a demo inbox) and a pre-submission checklist (fresh invite, rebuild AAB/iOS archive from `main`).

Original fix: rewrite listing copy and "Known limitations" to match the production build exactly (depends on F5). Lead with "Stop entering expenses. Just share them."; do not advertise flagged-off features.

### F5 — Feature launch decision for 1.0 · decided 2026-10-17: hold all six flagged features in 1.0 (keep off, keep out of store copy)

Verified: `src/config/features.ts:8-17` defaults OFF for `advancedSplits`, `multiplePayers`, `receiptItemization`, `recurringExpenses`, `settlementRequests`, `splitwiseImport`. `scripts/deploy.sh:24` sets `EXPO_PUBLIC_FEATURES` for staging only, so production web and mobile ship them off. Production Worker (`worker/wrangler.toml:23`) already accepts `advancedSplits,recurringExpenses,settlementRequests`.

Owner decides, per feature: ship in 1.0 (enable in production build + device/mixed-version QA from `HIGH_VALUE_RELEASE_READINESS.md`) or hold (keep off, keep out of store copy). Note `multiplePayers` and `receiptItemization` are not in production `FEATURES_ON` — enabling them client-side also needs the Worker flag.

Decision: hold all. No code change needed (defaults are already off; production Worker still accepts three writers, which is harmless while clients keep them off). F3 and F4 were written for this state; re-check both if a later build enables anything.

Recommendation: keep the default expense path simple; progressive disclosure for advanced splits.

### F6 — Stale `wrangler.toml` comment · done (comment and readiness doc corrected; values unchanged)

Verified: `worker/wrangler.toml:61-62` says "Production stays reader-safe with FEATURES_ON empty" while `:23` enables three writers. Fix the comment, and any doc that describes production `FEATURES_ON` as empty (grep `docs/`).

### F7 — `workers_dev = true` in production · config changed (production only); needs a Worker deploy

Verified at `worker/wrangler.toml:5` (and `:55` for staging). Set `false` for production once `monisplit.com` is confirmed stable; check nothing (smoke scripts, docs, app config) still targets the `workers.dev` hostname first. Requires a Worker deploy.

Done 2026-10-17 (not deployed): production `workers_dev = false`; staging stays `true`. Checked: current scripts, `eas.json`/`app.json`, source and tests target `monisplit.com` (the workers.dev strings in tests/`QA_SEED_GROUP.md` are refusal lists). Only `BUILD_STATUS.md` history mentions it: early internal APKs baked `trekcents-api.trekcents-contact.workers.dev` and invites were once shared on that host, so those old APKs and old invite links stop working after the deploy. Owner: confirm no tester still uses those builds, then `scripts/deploy.sh production`.

### F8 — Android SQLite `prepareAsync` NPE · owner

Verified: `src/data/native.ts:10` opens with plain `openDatabaseAsync(name)`; `PUBLISHING.md:221` lists the NPE as unexplained. Needs logcat from a real upgrade. Test matrix on Samsung + Pixel: APK upgrade over existing data, force-stop, background/foreground, process death, account switch, large history. Decide on `useNewConnection` only with evidence.

### F9 — Device accessibility and localization QA · owner

TalkBack, VoiceOver, maximum OS font size, keyboard-only web, zoom, Hindi/Telugu at large text; native-speaker review of first-draft Telugu/Hindi strings. Track in `DEVICE_QA_CHECKLIST.md`.

### F10 — Settings copy from the device-account era · done (app; ships with the next app build)

Recovery/reset strings still describe the old anonymous-device model. Audit Settings copy (en/hi/te) against sign-in-first.

Audit result: only the Reset strings were stale. They said sign-out was "for good" and cloud trips were lost; with email sign-in, signing in again restores them. Reworded the three Reset strings (en/hi/te). The recovery-code flow, "Account and recovery" and the email prompts still match the current model.

### F11 — Firebase API key restrictions · owner

`google-services.json` is committed (normal). Confirm in Google Cloud the key is restricted to Android app `com.trekcents.app`, the release + upload SHA fingerprints, and only required APIs.

### F12 — Store-preflight audit · todo (last)

After F3–F5: compare the exact release binary against Play Data Safety, Apple App Privacy, the privacy policy, screenshots and listing copy, line by line.

## Not acted on

- Web polling (5 s group / 30 s home): fine at current scale; revisit with usage.
- Sign-in-first onboarding friction: a product tradeoff already decided (`51e1acd`); measure abandonment after launch rather than reverse it now.

## Order

1. F1 (green CI, incl. the WebKit row-height fix) — everything else is unverifiable while `main` is red.
2. Owner decisions: F2, F5, F13 (Xcode 26.4 vs SDK 58), F17. They unblock F3/F4/F13.
3. F13 — iOS must build before any store archive.
4. F14, F15, F16 — correctness fixes, one commit each with tests; Worker parts need a deploy.
5. F3, F4, F6, F10 — documentation and copy.
6. F7 — config + deploy.
7. F18, F19 — cleanup.
8. F8, F9, F11 — device/console work (profile F18 here too).
9. F12 — final preflight, on freshly built AAB + iOS archive.

## Second review

Local review of the same checkout (no source changes). Its validation: mobile 1,021 Jest + 8 Node tests, Worker 391, web 219, Android Kotlin compile and JS exports pass; Chromium e2e 6/6, WebKit 5/6, Firefox 0/6 (binary missing). Every finding below was checked against the code.

Duplicates folded into the first list:
- **Store copy contradicts sign-in → F4.** Adds `PUBLISHING.md:137` (App Review notes say "No sign-in is needed" and point to the removed sample trip) and `:218` (anonymous phone accounts). F4 now also covers a reviewer sign-in/demo path, a fresh invite before submission, and rebuilding the AAB/iOS archive from current code.
- **WebKit clips Edit at max text → F1.** Reported as the Edit button overflowing its row by 8px. Investigation showed a test race, not clipping (see F1); no CSS change needed.

### F13 — iOS Release build fails on Xcode 27.1 (P0) · SDK 58 migration on branch `f13-sdk58` (not merged): iOS Release simulator build SUCCEEDS on Xcode 27.1; runtime and type errors still open (see "Branch status")

Verified: Xcode 27.1 installed, project on `expo ~57.0.27`. Reported: Expo SQLite fails with every `exsqlite3_*` symbol unavailable to Swift; `pod install` doesn't help. SDK 57 targets Xcode 26.4; SDK 58 is the Xcode 27 release.

`scripts/build-ios.sh:27` skips `pod install` whenever `Pods/` exists, and `:30` pipes xcodebuild through `tail -n 5`, hiding the diagnostic.

Fix:
1. Owner decides: install Xcode 26.4 alongside (`xcode-select`) for the SDK 57 release, or migrate to SDK 58 (bigger change, re-run full device QA). Caution: `AGENTS.md` says `ios/` is hand-maintained with a UIScene `SceneDelegate` "required by the iOS 27 SDK", so check whether that code builds under Xcode 26.4 before choosing that route.
2. (done 2026-10-17, untested on a real Xcode 27 build) Script: run `pod install` when `Podfile.lock` and `Pods/Manifest.lock` differ; tee the full log to `ios/build/xcodebuild.log` and print it (or the `error:` lines) on failure; propagate xcodebuild's exit status (`set -o pipefail`).

Branch status (2026-10-17, `f13-sdk58`): `expo ~58.0.14` / RN 0.88.0 / React 19.3. Xcode 27.1 is the only Xcode installed. Cause confirmed: SDK 57's `expo-sqlite` Swift uses `exsqlite3_*` symbols Xcode 27 can't see; SDK 58's expo-sqlite is rewritten and builds. Needed beyond the version bump: `@react-native/jest-preset` and `expo-modules-core@58.0.22` as devDependencies (jest-expo 58 peer / un-hoisted), `rm -rf ios/Pods ios/Podfile.lock && pod install`, the two plugin tests moved to a plain-node jest project, and the `shareExtensionPlugin` test now expects SDK 58's template `SceneDelegate.swift`. Mobile jest: 108 suites / 1027 tests pass. `ios/` needed no hand edits.
Resolved on the branch: the 14 `tsc` errors (RN 0.88 `TextInputInstance`/`HostInstance` ref types, two `Share` mocks) and a real runtime break the types caught: `expo-file-system` 58's `FileHandle.readBytes` is async, so `ShareImportScreen` now uses `readBytesSync`. `tsc` clean, 108 suites / 1027 tests pass. The simulator's "Couldn't check your account" (401s) was a stale device identity in that simulator's keychain from an earlier install (iOS keychain items survive uninstall); after `xcrun simctl keychain booted reset` and a reinstall the app shows the email sign-in screen. Not an SDK 58 regression. Note: this Xcode 27.1 install has no `Simulator.app`.
Still open on the branch: sign-in end to end on a device/simulator (owner), Android on SDK 58, full device QA, then merge to `main` and re-run `scripts/build-ios.sh device` for the archive.

### F14 — Hard-deleted server groups stay on phones (P1) · done (app; ships with the next app build)

Done 2026-10-16. Server: no Worker code deletes `access` or `groups` rows, so every in-app removal already leaves a revoked row; only manual SQL (the 44-group cleanup) can hard-delete. Ops rule: to remove a group by hand, revoke its access rows (`revoked_at`), don't delete them. App: the poller snapshots the phone's active groups before `GET /v1/me/groups`; a snapshot group missing from a successful reply goes to the new `goneFromServer` sink, which marks it REVOKED (same "access removed" / "Remove from phone" flow; nothing deleted). The pre-request snapshot means a create/join racing the poll is never treated as gone; sample (`SAMPLE_UID`) and local (`LOCAL_UID`) groups are never under the cloud uid. Web needed nothing: it renders the reply directly. Tests: `tests/data/poller.test.ts` (gone, join race, failed list), `tests/data/groups.test.ts`.

Original finding:

Verified: `src/data/poller.ts:88-93` applies each row from `/v1/me/groups` but never reconciles local active groups missing from the response. Happened in production when all groups were deleted (`docs/IDENTITY_ISOLATION_PROGRESS.md`); fixed then by hand-restoring revoked access rows as tombstones.

Fix: preferred — make server deletion leave a revoked access row (tombstone) for every member, so the existing `revoked` path handles it; add a Worker test. Optionally also reconcile on the client: a cloud-backed local group absent from a successful full response is marked revoked, never deleted while it has pending outbox items or is local-only.

### F15 — Remote kill switch doesn't re-render (P1) · done (app + web; ships with next builds/deploy)

Done 2026-10-16. `features.ts` gains `subscribeFeatures`/`featuresVersion`; `setRemoteOff` notifies only when the list changes. `useFeatures()` (`src/config/useFeatures.ts` for the phone, `web/src/useFeatures.ts` for the web, each importing its own React) is called in the six components that read flags during render (GroupScreen, ExpenseForm, SplitSheet, ShareSession, web Group, ExpenseDialog). Web applies the cached list before the first render. Open forms: entry points disappear; a draft already using the feature stays editable (existing `|| draft` checks). Tests: `tests/domain/features.test.ts`, `tests/ui/killSwitch.test.tsx`. Effects/memos that read a flag pick up a change at their next run.

Original finding:

Verified: `src/config/features.ts:39-48` keeps `remoteOff` as a module global with no subscribers. Mobile awaits the cached list before boot (`AppData.tsx:94`), but `refreshKillList` changes the flag without bumping `version`, so a fresh switch-off applies only on some later re-render. Web (`web/src/main.tsx:22`) doesn't await the cache; in practice the localStorage read resolves before React's first commit, but the comment's guarantee isn't enforced, and fresh changes never re-render.

Fix: a small observable store (`subscribe` + `useSyncExternalStore` hook `useFeature`); `setRemoteOff` notifies. Web awaits the cached list before `createRoot().render`. Define the open-workflow rule: a feature switched off mid-form hides its entry point but lets an already-open form finish or cancel (no data loss). Tests for both.

### F16 — Settlement-request invariants not commit-guarded (P2) · done (Worker; ships with the next deploy)

Done 2026-10-16: the create batch now guards the debtor's access revision (`accessGuard`) and participant revision (a takeover moves the participant without touching the old claimant's access row). The INSERT's status is `NULL` (so the batch aborts) when the group already has `MAX_OPEN_REQUESTS_PER_GROUP` open. Dismiss sets `DISMISSED` only from `OPEN` and otherwise writes `NULL`, so a superseded row aborts the batch and the retry reports `SUPERSEDED`. Each guard has a race test (`raceBeforeWrite`) that fails without the fix. Worker suite 394/394, typecheck clean.

Verified in `worker/src/settlementRequests.ts`:
- `:46-50` reads the debtor's uid binding and `:52` the group's open count before the batch; the batch (`:60`) guards only the requester's access revision. A concurrent unlink/relink can address a request to a stale account; concurrent creates can exceed `MAX_OPEN_REQUESTS_PER_GROUP`.
- Dismiss (`:89-93`) records `DISMISSED` from the pre-read even if the conditional `UPDATE … AND status = 'OPEN'` matched nothing (row superseded in between).

Fix: guard the debtor's access revision in the batch (as `accessGuard` does for the requester); make the INSERT conditional on the open count (`INSERT … SELECT … WHERE (SELECT COUNT(*) …) < ?`) and fail the batch when it inserts nothing; for dismiss, re-read the row after the batch (or check `meta.changes`) and record what actually happened. Race tests for each.

### F17 — Auth and mutation budgets (P2) · owner

Verified: `worker/src/webauth/google.ts:61` — 20 starts/IP/hour, 600/hour deployment-wide; a distributed attempt or real spike blocks Google sign-in for everyone. No per-account budget on ordinary expense writes. Already listed in `PUBLISHING.md:221`. Decide whether to fix before 1.0 (e.g. Cloudflare rate-limiting rules or Turnstile in front of `/start`; per-uid write budget via the existing `consumeRate`) or accept as known risk at launch scale.

### F18 — Mobile expense list isn't virtualized (P3) · memoization done 2026-10-17; FlatList move deferred to F8/F9 device profiling

Verified: `src/features/expenses/ExpenseList.tsx:62` recomputes `visibleExpenses(views)` every render (new `all` identity defeats memoization); `:167` maps every row; `GroupScreen.tsx:277` wraps it in one `ScrollView`. Fix: `useMemo` the derived lists now (cheap); move the group screen to a `FlatList` with header components when doing F8/F9 device profiling. Supersedes the "large-history profiling" entry under "Not acted on".

### F19 — Toolchain and test hygiene (P3) · todo

- ~~Install the Playwright Firefox binary~~ done 2026-10-16. Run the matrix one browser at a time locally: one all-browser run on a reused server hits the sign-in rate limit.
- **Un-quarantine the two Linux-only e2e checks from F1** (everything learned is in F1's "Resume here" notes). (a) The `layout-a11y` largest-text side-scroll check is skipped on Linux WebKit: the invite role select adds ~28 px of page overflow. Reproduce on Linux first (Colima + `mcr.microsoft.com/playwright`, or a Codespace), not by probing on CI. (b) `two-browser` "two people…" is skipped on Linux Firefox: `page.reload()` sometimes never reaches `load`. Read the Firefox trace from run `39000046625`.
- Update the eight Expo packages behind the SDK 57 patch versions (`npx expo install --check`) — fold into F13 if migrating to SDK 58.
- ~~Mobile `npm audit`~~ checked 2026-10-17: 54 findings with `--omit=dev` (57 total) trace to three advisories, `braces` (via jest), `node-forge` (via `@expo/cli`) and `sprintf-js` (via jest-expo). All are build/test tooling that `src/` never imports, so none ship in the app bundle. No fix applied; revisit at the SDK decision.
- `act()` warnings: fixed 2026-10-17 (RNTL 14 `fireEvent` and `unmount` are async; `security-audit-reproductions` and `settings` tests now await them, and the full mobile suite is clean of overlapping-act output). Still open: web canvas warnings and the deprecated Worker test plugin.
