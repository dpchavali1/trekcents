# PR 02b — iOS Share Extension → Inbox
**Depends on:** PR 02a merged. **iOS only.** `ios/` is committed and hand-maintained: do NOT run `expo prebuild` for iOS. Update the extension Swift files AND the matching templates in `plugins/share-extension/*` together to avoid drift. Build with `scripts/build-ios.sh`.

## Goal
In the iOS share sheet: `Save to MoniSplit` with no required group; the app imports it into the Inbox safely on next open.

## Owner binding (concrete design)
- On sign-in and on every foreground, the main app writes `ownerBinding.json` into the App Group: `{ uidHash, boundAt }` where `uidHash = SHA-256(uid + per-install random salt)`. No uid, email, name or group names in the App Group. File protection `completeUntilFirstUserAuthentication` (the extension must read it while the device is locked).
- On sign-out, delete it.
- The extension may stage an envelope only if the binding exists and `boundAt` is within 14 days. Otherwise it shows "Open MoniSplit once to enable sharing" and stages nothing (no anonymous/unbound captures).
- The envelope carries `uidHash`. On import, the app compares against the current user; mismatch means leave the envelope untouched, never display it, let TTL expire it.
- App lock on: the extension shows no group list, no recent items, nothing derived from app data. It only offers `Save to MoniSplit`.

## Inspect first
`ios/MoniSplitShareExtension/*`, `plugins/share-extension/*`, `modules/monisplit-share/ios/MoniSplitShareModule.swift`, `src/data/shareInbox.ts`, `src/features/sharing/{ShareInboxGate,useInboxShare}.tsx`, `src/share/envelope.ts`, app-group entitlements.

## Tasks
1. Extension UI: `Save to MoniSplit` primary; optional group picker only when app lock is off and the group snapshot is valid and recent. Confirm "Saved for review", never "expense added". Do not try to open the containing app.
2. Durable handoff in the app: envelope → copy + verify (exists, plausible bytes, expected path) → commit Inbox record via the PR 02a repo → write import ledger → delete envelope. Any failure before the commit leaves the envelope retryable. Replaying the same envelope must not create a duplicate draft (key on envelope id → `captureId`).
3. Keep the 24h envelope TTL. The durable Inbox follows PR 02a retention. Never reuse the envelope TTL for drafts.
4. Migrate: read existing pending `PendingShareEnvelope` v1 entries without destroying them on upgrade. `ShareInboxGate` becomes a non-intrusive Inbox badge, with no forced navigation.
5. Pending cap in the extension (keep the existing cap) with a clear message when hit.

## Tests / acceptance
Swift compiles for app + extension (state the build command and result). Crash/kill injection after each handoff step; replay; expired envelope; no binding; stale binding (>14 days); uid mismatch; locked device; app lock on; disk full; corrupted file; upgrade with pending v1 envelopes. Anything needing a real device or the Photos/Safari/Files share sheets is "not verified" unless run.

## Exclusions
Web, cloud sync, Paste, telemetry, group-name exposure while locked, any change to expense/accounting code.

## Claude report
Changed files (incl. template parity), build result, tests run, device-unverified items, residual data-loss windows. Stop.
