# TrekCents fresh-launch QA guide

Read `QA_REPORT.md` for completed evidence and open gates. Legacy migration/upgrade checks are not applicable. Device checks below are pending, not claimed results.

## Automated regression

From `trekcents/`, use the Node version in `.nvmrc` (24). Install both app and function dependencies if absent, then run:

```sh
npm ci
npm ci --prefix functions
npm run typecheck
npm run lint
npm test
npm run test:emulator
```

Emulators need JDK 21 (`JAVA_HOME` set to its installation), free localhost ports from `firebase.json`, and permission to listen on localhost. Tests target `demo-trekcents`; do not point them at production. `npm run test:emulator` builds Functions and starts/stops the required emulators.

For the new targeted T13 cases:

```sh
npm run test:jest -- --runInBand tests/data/scale.test.ts tests/data/diagnostics.test.ts tests/architecture.test.ts
```

Native-platform JavaScript/Hermes compilation smoke, without a native build or deployment:

```sh
EXPO_PUBLIC_FIREBASE_ENV=emulator ./node_modules/.bin/expo export --platform ios --platform android --max-workers 2 --output-dir /private/tmp/trekcents-qa-export
```

Emulator network hosts differ by phone/simulator. Use the environment and reachable emulator host documented in `src/data/cloud.ts`; a physical phone cannot reach the computer through its own `127.0.0.1`. Release staging builds need a real staging configuration; currently `STAGING_CONFIG` is null.

## Phone smoke test (Maestro, iOS Simulator)

`tests/maestro/smoke.yaml` taps through Home, the sample trip, invite links (cold and warm start), creating a cloud group, adding an expense with its balances, and Settings > Privacy policy. It creates a group in the cloud, so build against staging. `scripts/maestro-smoke.sh` refuses a non-staging build and resets the simulator Keychain first, so each run starts as a new phone.

```sh
brew install mobile-dev-inc/tap/maestro   # once (the plain `maestro` cask is a different app)
scripts/build-ios.sh simulator --api-url https://staging.monisplit.com --install
scripts/maestro-smoke.sh
```

It does not cover the Share Extension, app lock, or two-account flows (approvals, repayments). Check those on devices.

## Evidence to record

For each run, record commit SHA, platform, device model/OS, build identifier/profile, backend environment, language/theme/font scale, steps, expected/actual result, screenshots or screen recording, and a pass/fail/blocked result. Use synthetic participants and expenses. Keep invite tokens, signed URLs and credentials out of shared logs and screenshots.

## Signed-app and two-device checklist

| Run | Procedure | Expected result / acceptance IDs |
|---|---|---|
| Fresh offline launch | Install fresh, disconnect network, open sample. Try create/join. | Sample works without auth/cloud; create/join report offline/auth requirements without false success. AT-031/037 |
| Offline durability | In a joined staging group, disconnect; add expense with receipt, participant and category changes. Force-stop, reopen offline, then reconnect. | Draft bytes, expense and queue survive; totals include pending changes; exactly one server expense after retry. AT-019/020/033/040/044 |
| Concurrent edits | Android creates group; iOS joins. Both edit the same expense from the same revision, including an offline edit. | Conflict appears; Use latest/Review mine behave explicitly; no silent overwrite. AT-021 |
| Receipts | Android attaches a photo; iOS views it. Interrupt upload, retry, replace/remove photo, delete expense. Repeat with iOS as uploader. | Expense retained on upload failure; accurate state; matching authorized bytes; cleanup works. AT-022/026/041 |
| Bill zoom and total check | Real device and browser. Attach a restaurant, a grocery and an INR bill, plus one with no printed total. Type a wrong total, a swapped-digit total (48.20 for 84.20) and the right total. Tap Use / Keep mine; change currency afterwards; replace and remove the photo while "Checking the bill…" shows. View the saved photo: pinch, drag, double-tap, Zoom in/out/Fit buttons, Android back (mobile) or Esc (web). Attach the same photo to a second expense, then a different photo of the same bill, then the same photo after deleting the first expense. Web: first photo on a clean profile (engine downloads once, about 6 MB), then offline. | Banner only when the bill total is found and differs; "digits look swapped" for transposed digits; Use fills the amount, Keep mine stays dismissed for that photo; never blocks Save; nothing shown for the no-total bill. "This photo is already on “X”" only for the identical photo on a live expense (not after delete, not for a different shot). Zoom is 1x–5x, pan stays on the image, controls work without gestures. App lock hides the zoomed photo. Web: no CSP violations in the console, no requests outside the site's own origin, tab stays responsive during OCR. No recognized text appears in logs or storage. |
| Revocation | Cache group/receipt on editor phone, queue an offline edit, revoke on owner phone, reconnect editor. Try server read/write; export refused change before explicit removal. | Server access denied, pending work explained/exportable, managed cache/files purged after resolution/removal. Existing external exports are not retractable. AT-023/024/025/034/042 |
| Money/join dates | Run USD 60 two-person split, 100-minor-unit three-person split, sample INR 8,500 fixture, prospective joiner, share earlier and explicit subset. Test USD 25 ×83.2 into INR, JPY and KWD. | Exact totals/remainders, frozen rate, correct eligible people, explicit splits unchanged, pre-join payer rejected. AT-001–013 |
| Categories | Use quick picks; create unmatched category; remember choice; rename/archive with existing expenses; cancel/back first, then confirm. | Four defaults, correct saved categories, stable IDs, trip-local future memory, archive changes category only. AT-014–018/036 |
| Export | Preview/copy/share summary and CSV containing comma, quote, newline, Hindi/Telugu and formula prefixes. Open CSV in a spreadsheet. | Partial coverage warning visible, valid UTF-8/escaping/exact decimals, formulas inert, no auto-included receipt URLs/invites. AT-027 |
| Languages/accessibility | Keep an unsaved amount/description/payer; switch EN/HI/TE. Exercise Home, Group and every sheet at 320 dp/200% fonts, landscape, keyboard open, light/dark, TalkBack/VoiceOver. | Draft preserved, user text unchanged, reachable primary actions, no horizontal clipping, field labels/traversal complete. Native speakers approve translated copy. AT-028/032/036 |
| Scale/performance | Populate staging with synthetic 20-person/1,000-expense fixture. Restart and scroll; instrument production-mode timings on a representative mid-range Android. | Warm interactive Home ≤2 s, durable local save/status ≤500 ms, balance calculation ≤250 ms; totals unchanged after restart. Record rendering/scroll/memory separately. AT-035 |
| Identity | Record uid, restart normally, verify same session. After recovery is implemented, link identity, reinstall and sign in again. | Same uid on ordinary restart; documented recoverable access after reinstall. Anonymous-only reinstall remains a known gap. AT-038/039 |
| Diagnostics | Exercise failed sync, cleanup and listeners; inspect app/platform/backend logs and any monitoring pipeline using synthetic secret sentinels. | No names, descriptions, amounts/full payloads, auth/invite tokens or receipt URLs in telemetry. AT-045 |

A passing host benchmark, component test or JS export cannot replace these device/staging results. Android signed installation is required before asserting Android readiness; a signed iOS internal/TestFlight build must be tested before asserting iOS readiness. T14 production release work is deferred by the owner. Internal test builds and device QA can proceed independently when requested; final public-release approval still requires applicable QA.
