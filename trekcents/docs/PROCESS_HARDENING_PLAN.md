# Process hardening plan (from the 11-08 logic/policy review)

Source: "Recommended process changes" 1–4 in `docs/APP_WEB_LOGIC_POLICY_REVIEW_2026-11-08.md`. Aim: a feature that works
on its own must not break when combined with approvals, account switching, offline work, or deletion.

## Where things stand (11-08, main a784287)

All five steps are merged. Not yet "addressed" in practice until the open items below are done.

| # | Recommendation | Done | Left |
|---|----------------|------|------|
| 1 | Centralize business-policy checks | Payments: `worker/src/policy.ts` (allowed? / who consents? / apply now? / approval still valid?) used by direct create/update/delete/restore, `requestExpenseChange` and finalize incl. owner-assisted confirm; departed-receiver request bypass closed; matrix test `worker/test/policy-matrix.test.ts` (#134). | Non-payment rules (participant changes, departed people in ordinary expenses) not yet in the module. Payer-left payment stays receiver-changeable (owner decision 11-08). |
| 2 | Interruption tests between workflow steps | CSV import vs account change (#118); photo upload vs switch, stale 401 after a switch (#136, fix in `cloud.ts`); server delete ok + local cleanup fails (#120, #137 fault switch); killed mid-deletion resumes (#136, journal bound to its account + fail closed in #138); retried operation no duplicate (existing `tests/data/store.test.ts` AT-020 + worker replay tests). | Launch-time erase failure fixed on `fix/launch-erase-gate` (boot gates instead of failing; open item 4); needs merge + app builds + device check. |
| 3 | Data inventory | `docs/DATA_INVENTORY.md` (#132): per category storage, readers, deletion mechanism, test; updated by #136/#138. | Keep it updated per data-storing PR (AGENTS.md rule). |
| 4 | Recorded device checks before release | Record format + section 7 scenarios in `docs/DEVICE_QA_CHECKLIST.md` (#127); dev-only fault switch for the erase-failure item (#137, debug builds only). | **No device run recorded yet.** Installed builds (9dc3d84) predate #136–#138. Launch-time erase failure can be forced once `fix/launch-erase-gate` is merged (switch count persisted; new section 7 item). |

### Open items (in order)

1. ~~Worker + web prod deploy (G1–G3, step 3); rebuild `web/dist` first (worker deploy ships it).~~
   Done 11-08 from main 02f79f0 (version 7c8d18f2, smoke ok).
2. ~~App builds from main 02f79f0 or later (Android `scripts/build-android.sh`, iOS `scripts/build-ios.sh`), install on SM-S948U1 + HV.~~
   Done 11-08: release builds from dc78888 (= main 4b425f4, #141) installed: SM-S948U1 vc10, HV build 3.
3. Run section 7 on both phones (release vc10 / build 3 for everything except the erase-failure items) and record it under "Release runs"; erase-failure item on a debug build with the fault switch.
4. ~~Fix the launch-time erase failure (show ErasePendingGate, not the boot error); then a persisted fault to device-check it.~~
   Done on `fix/launch-erase-gate`; its device check is the new section 7 item, run with item 3.
5. Native-speaker review of the hi/te strings from #120, #121 and #136 (6 strings).
6. Optional: extend the policy module to non-payment expense rules.

## Order (one PR each, fresh session per PR)

1. **#4 device record** (docs only): add the release record format + the scenarios above to the checklist; fill it in
   during the pending device check of the 9dc3d84 builds.
2. **#3 data inventory** (docs only): write `DATA_INVENTORY.md` from the code; each row links the deletion code and its
   test, or says "no test" — gaps found become follow-up items here.
3. **#1 policy module** (worker): extract the four policy questions for payments first, route every entry point
   through it, add the matrix test incl. owner-assisted confirm. Extend to other expense rules after.
4. **#2 interruption tests** (app + web): one test per scenario; fix whatever goes red in the same PR or file it here.
5. Dev-only fault switch for storage failures (app), then the device scenarios that need it.

## Status

- 11-08: plan written.
- 11-08: step 1 (device record) done on branch `docs/device-release-record`: `docs/DEVICE_QA_CHECKLIST.md` gained
  "How results are recorded", section 7 (11-08 interruption/deletion/cross-device scenarios) and "Release runs" with
  the 9dc3d84 run opened (no items run yet; device OS versions to fill in); PUBLISHING.md "Updating the app later"
  now requires a recorded run before upload. Next: run section 7 on the 9dc3d84 builds; then step 2 (data inventory).
- 11-08: step 1 merged (#127, 66340ec). Step 2 done on branch `docs/data-inventory`: `docs/DATA_INVENTORY.md` (server,
  phone, web, third parties) with 10 gaps G1–G10; AGENTS.md rule to keep it current. Policy breaches to fix first:
  G1 (`operations.result_json` names survive account deletion), G2 (push 90d prune), G4 (phone cleanup misses guest
  links, CSV exports, caches). G3 is a wording-or-cron choice. Next: fix PRs for G1/G2/G4, then step 3.
- 11-08: step 2 merged (#128, 9605d74). G1 fixed on `fix/g1-operations-redaction`: `deleteAccount` rewrites participant
  `displayName` in `operations.result_json` (worker/src/membership.ts `redactedOperations`); test red before fix;
  worker 49 files / 563 tests + tsc green. Needs worker prod deploy. Next: G2 (push 90d prune), then G4.
- 11-08: G1 merged (#129, fa68ccf). G2 fixed on `fix/g2-push-token-prune`: daily cron `cleanupExpiredAuth` deletes
  `push_tokens` with `updated_at` > 90d (worker/src/cleanup.ts); PRIVACY_POLICY.md wording matches; test red before fix;
  worker 49 files / 564 tests + tsc green. Needs worker + web prod deploy (/privacy is built from the .md). Next: G4.
- 11-08: G2 merged (#130, 82cfdb4). G4 fixed on `fix/g4-phone-cleanup`: `nativeSwitchDeps.cleanup`
  (src/features/app/switchDeps.ts) erases guest link URLs (fail closed) and sweeps OCR, share and CSV export caches;
  tests/data/switchCleanup red before fix; app lint + tsc + jest 189 suites green. Needs app builds + device check.
  Next: G3 decision (policy wording vs cron), then step 3 (policy module; fold in G7).
- 11-08: G4 merged (#131, b796611). G3: owner chose wording (option a). PRIVACY_POLICY.md retention timings now match
  the daily cron (rate limits and sign-in rows "within 2 days", receipt grace +1 day); branch
  `docs/g3-retention-wording`; web privacyPage test green. Needs web (+worker, which ships web/dist) prod deploy.
  Pending deploys: G1 + G2 + G3 (worker + web), G4 (app builds). Next: step 3 (policy module; fold in G7) in a fresh
  session.
- 11-08: step 3 (payments) done on branch `fix/policy-module`, with G7. `worker/src/policy.ts` answers the four questions
  for a proposed expense change (`assertAllowed`, `requiredConsent`, `decide`, `assertStillApproved`); direct
  create/update/delete/restore, `requestExpenseChange` and finalize (incl. owner-assisted confirm) all go through it, and
  the old `paymentConfirmers`/`paymentChangeConfirmers`/`assertPayment*`/`assertNoApprovalNeeded` are gone. Eligibility is
  checked before consent, so an empty voter list never approves a refused change. Gaps closed: a direct edit of a payment
  to a departed receiver in an approval-on group said APPROVAL_REQUIRED (pointing at a request that then failed) instead
  of RECEIVER_LEFT; finalize now also checks that everyone the policy names *now* has approved (a request without a
  binding, or with votes missing a required person, goes stale instead of applying). Matrix test
  `worker/test/policy-matrix.test.ts` (owner/sender/receiver/viewer/departed × receiver active/left, payer left ×
  approval on/off × direct update/delete/restore, request update/delete, finalize, owner confirm, demoted requester).
  G7: leave/remove dismisses the member's open settlement requests. Worker 50 files / 577 tests + tsc green. Needs
  worker prod deploy. Left for step 3: extend the module to non-payment rules (participant changes via
  `participantImpact`, ordinary expenses that name departed people: known limitation, unchanged); payer-left payments
  stay changeable by the receiver alone (their own record) — confirm that is the intended policy. Next: step 4.
- 11-08: step 3 merged (#134, 0474971); #133 (review fix on G4: `clearGuestLinks` fails closed, keeps undeleted keys
  in the index) merged 89bac56. Owner decision 11-08: keep current behavior — a payment whose sender left stays
  changeable/deletable by the receiver alone (locked by worker/test/policy-matrix.test.ts); don't re-propose.
  Pending deploys: worker + web prod (G1, G2, G3, step 3); app builds (G4 + #133). Next: step 4 (interruption tests)
  in a fresh session.
- 11-08: step 4 (interruption tests) on branch `test/interruption-tests`, from main aef6716 (#135 merged).
  1. Photo upload vs account switch: `tests/data/interruptionReceipt.test.ts` (real client + photo worker + SQLite).
  2. Stale 401 after a switch: `tests/data/interruptionClient.test.ts`. Red before the fix: `authed()` handed A's late
     answer to the caller, and A's late 401 forced a refresh of B's session (rotating B's secret, using its rate limit).
     Fixed in `src/data/cloud.ts` (generation re-checked after the answer and before the forced refresh). Photo upload
     grants now send `X-Expected-Account` like outbox sends.
  3. Killed mid-deletion: Delete account asked the server before journaling anything, so a kill or lost answer after
     the server deleted left the phone running as the deleted account, with Delete failing AUTH_REQUIRED forever. Owner
     chose marker + retry: `src/data/accountDeletion.ts` journals 'deleting' first; AUTH_REQUIRED counts as deleted
     (accepted: a session refused for another reason also erases the phone); no answer → `DeletionPendingGate` (asks
     once on open, Try again / Keep my account); refusal/ownerless → journal dropped, nothing erased. Tests:
     `tests/data/accountDeletion.test.ts`, `tests/ui/deleteAccountCleanup.test.tsx`. 6 new hi/te strings need review.
  4. Retried completed operation: already covered (`tests/data/store.test.ts` AT-020 lost response + retry, worker
     replay tests); account deletion's retry is covered by 3.
  App lint + tsc + jest 192 suites green. Left: secondary finding — a cleanup failure inside `reconcileProfile` at
  launch fails boot (`Boot` error screen) instead of showing ErasePendingGate; needs app builds + device check (section 7
  "interrupt deletion and reopen"). Next: step 5 (dev-only storage fault switch).
- 11-08: step 4 merged (#136, 7115f6e; CI blocked by Actions billing, verified locally: lint + tsc + jest 192 suites).
- 11-08: step 5 (fault switch) on branch `feat/storage-fault-switch`: `src/data/faultSwitch.ts` — debug builds only
  (`__DEV__`; release builds can't arm it, tested), in memory (a restart clears it). Settings > Data and sync shows
  "Developer: fault switch" (untranslated on purpose); tapping cycles "fail next 0/1/2 erases". `nativeSwitchDeps.cleanup`
  throws `SwitchCleanupError` before erasing anything outside SQLite while armed, so delete/sign out/reset/switch all
  hit it. Test: `tests/ui/deleteAccountCleanup.test.tsx` (armed from Settings, delete, gate holds for one retry, then
  opens; deletion asked once) + `tests/data/faultSwitch.test.ts`. Checklist section 7 erase-failure item unblocked
  (debug build). Left: forcing the launch-time erase retry to fail (needs a persisted switch), which is also how the
  step 4 secondary finding (cleanup failure in `reconcileProfile` fails boot) would be device-checked. Next: run the
  section 7 device scenarios on a debug build; then that secondary finding.
- 11-08: review of #136 (branch `fix/deletion-journal-binding`). P1: the 'deleting' journal survived an email sign-in
  switch and held only group IDs, so the gate could replay it as the new account and delete it unconfirmed. The journal
  now records the requesting uid; `pendingDeletion(db, uid)` drops any journal for another (or no) account, at boot and
  in the gate. P2: a storage failure after the server confirmed deletion made `requestDeletion` throw (Settings stuck
  busy, uid kept); it now still returns 'deleted' so the erase runs/gates, and Settings catches a pre-call journal failure.
- 11-08: #137 merged f6d7dfd, #138 merged a784287 (local verify: lint + tsc + jest 193 suites; CI blocked by billing). "Where things stand" rewritten with the open items.
- 11-08: open item 4 on branch `fix/launch-erase-gate`. Boot calls `launchProfile` (src/data/wipe.ts): a
  `SwitchCleanupError` from `reconcileProfile` now starts the app as no account with ErasePendingGate up (journal or
  owner mismatch left in place; the pending deletion is not read, so it isn't dropped as uid null) instead of the Boot
  error screen; other boot errors still fail boot. The gate's retry is `app.retryErase`: a reset after an in-app
  deletion (as before), or the launch step again after a launch failure (keeps a staged recovery/sign-in account rather
  than resetting it). The fault switch count is saved in AsyncStorage (`dev.faultSwitch`, debug only) and loaded at boot
  before the erase. Red before fix: tests/data/launchErase (4), faultSwitch persistence (2), deleteAccountCleanup launch
  gate (1). App lint + tsc + jest 194 suites green. New section 7 item (erase fails again at launch). Needs merge, app
  builds, device run.
- 11-08: #140 merged 02f79f0. Worker + web prod deployed from 02f79f0 (version 7c8d18f2-ecf4-4e80-9229-bc0803d84c7b,
  20:34 UTC, smoke ok): open item 1 done. Next: app builds from 02f79f0 (item 2), then the section 7 run.
- 11-08: #141 merged 4b425f4: Help + What's new (en/hi/te) for #116, #117/#134, #123, G7 and #120/#140; What's new id
  `2026-11-highlights`; Android versionCode 10, iOS build 3 (marketing 1.0.0 kept while the 1.0 review is open). App lint
  + tsc + jest 194 suites, web tsc + help tests green (CI blocked by billing). Release builds from dc78888 installed:
  SM-S948U1 vc10, HV build 3 (open item 2 done). Worker + web prod deployed again 21:07 UTC (acba3bda), help bundle
  verified live. Next: section 7 run on these builds; debug build with the fault switch for the erase-failure items;
  hi/te review now also covers #141's new help text; Play AAB vc10 and iOS build 3 upload when ready.
- 11-08: Play AAB vc10 (1.0.0) built from main 7aa450c (includes #143–#154, newer than the dc78888 phone build),
  signed with the upload key (cert SHA-256 54:6A:CF:…:D0:B9), file SHA-256 1ab1b189…56d92; uploaded to Play by the
  owner with en/hi/te release notes (hi/te notes need the native-speaker review). iOS build 3 upload still pending.
