# Comprehensive app review — 11 October 2026

Reviewed commit `2b06239d0b9596c25b4598bbe61e2c4243797aea`: Expo mobile app, React web app, shared calculations and exports, SQLite/outbox sync, Cloudflare Worker, authentication/recovery, membership/approvals, receipts, accessibility, build configuration and tests. No application fixes, dependency changes, deployments or production data changes were made. This report is the only repository change.

**Assessment:** address the P1 findings before releasing the membership/approval/recovery features. The ordinary expense flow has substantial passing coverage, but targeted tests reproduced cases that change balances or bypass consent and account restrictions.

## Findings

### 1. P1 — Leaving recalculates already-settled expenses from the departure day

[Departure write](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:131), [eligibility boundary](/Users/dchavali/GitHub/trekcents/trekcents/src/domain/allocate.ts:44).

Departure writes `left_date = today`; automatic splitting excludes the person from **every** expense dated today, including those saved before departure. The zero-balance check runs against the old sharing state. Reproduction: A pays INR 300.00 today split automatically among four people; B repays INR 75.00 and has balance zero; B leaves successfully. Recalculating the same ledger now gives B **+INR 75.00** because their original share disappears while the repayment remains. This also affects removals and account deletion through the shared departure helper.

Preserve allocations of existing expenses during departure. Define an explicit boundary for future participation and validate the post-departure ledger before committing; simply changing today's date or filtering on an active flag is insufficient to preserve all history and future-dated expenses.

**Evidence:** targeted Worker test reproduced a zero balance becoming +7,500 minor units after successful leave.

### 2. P1 — Removing a named person does not stop new automatic shares

[Participant update](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/groups.ts:148), [automatic allocation](/Users/dchavali/GitHub/trekcents/trekcents/src/domain/allocate.ts:61), [mobile confirmation](/Users/dchavali/GitHub/trekcents/trekcents/src/features/groups/PeopleSheet.tsx:204).

The new “Remove person” action sets `isActive: false`. Allocation consults join dates and `leftDate`, but ignores `isActive`; neither the server nor local overlay writes a departure boundary for this action. The UI promises the person stays in past costs and is left out of new ones, while new automatic expenses continue charging them.

Reproduction: remove unclaimed participant D, then save INR 300.00 automatically among the original four people. D still receives a INR 75.00 share. Implement a dated participation change consistently in SQLite, server validation, shared allocation and both UIs, while preserving earlier costs. Do not globally exclude inactive people from historical calculations.

**Evidence:** targeted Worker test confirmed the inactive participant still receives 7,500 minor units of a new expense.

### 3. P1 — Unlinking bypasses the balance requirement for leaving/removal

[Balance lookup](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:52), [departure check](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:194), [self-unlink path](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/groups.ts:232).

Departure checks only the access row's current `linked_participant_id`; null is treated as zero. A member who owes INR 100.00 is correctly blocked from leaving, but can call `v2LinkSelf(participantId: null)` and then leave successfully. Their debt remains on an unclaimed participant, whose `leftDate` stays null. The resolution/approval process is skipped and future automatic splits can still include that person. Owner unlinking exposes the same path before removal.

Keep the accounting obligations independent of a freely editable display/identity link, or require the appropriate resolution before unlinking or reassigning someone with an unresolved balance. Preserve the ability to correct a mistaken identity through an explicit process.

**Evidence:** targeted Worker test reproduced `BALANCE_NOT_ZERO → unlink → successful leave`, with the original -10,000 minor-unit balance retained on an unclaimed person.

### 4. P1 — Join-date changes bypass expense approval

[Participant mutation](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/groups.ts:139).

When expense approval is enabled, an editor can change a participant's prospective join date or joining policy directly. These changes recalculate existing automatic shares without calling the approval machinery. Reproduction: B shares INR 75.00 of a February expense; B changes their join date to March while approval is on. Their share becomes zero and the other participants' shares increase, with no request or vote. The payer-date guard does not stop this when B did not pay the original expense. Retroactive additions are another balance-changing path to consider.

Apply the consent policy to all changes that alter existing allocations, not just expense document edits/deletes. Allow metadata-only renames independently.

**Evidence:** targeted Worker test confirmed the mutation succeeds, B's share drops to zero and `v2ListRequests` remains empty.

### 5. P1 — Pending approvals do not revalidate who is affected

[Voter capture](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:605), [approved application](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:295).

Expense requests capture voters once. Finalization checks the expense revision but does not check participant revisions, account claims or the current required voter set; it applies the edit with `approved = true`. Reproduction: propose doubling an automatic expense while D is a placeholder represented by the owner; D then joins and claims their name. The original voters approve, and D's share doubles without D's consent. A newly added retroactive participant or changed joining policy can similarly change the affected set while leaving the expense revision unchanged.

Bind approval to the allocation and identity state that was reviewed. Mark the request stale or obtain new consent when the affected parties or allocation change, with the validation guarded in the write transaction.

**Evidence:** targeted Worker test confirmed the newly linked account is absent from the votes and the edit still reaches `approved`, charging D 15,000 minor units.

### 6. P1 — Approval screens omit the proposed expense changes

[Web request description](/Users/dchavali/GitHub/trekcents/trekcents/web/src/routes/Requests.tsx:21), [mobile details](/Users/dchavali/GitHub/trekcents/trekcents/src/features/groups/RequestsSheet.tsx:53), [server summary](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:610).

The server's `summary` contains the **current** expense. Both clients render that summary for an update and do not show `payload.expense`, a before/after comparison, or balance effects. A request changing INR 10.00 to INR 1,000.00 and changing the payer is presented as “Change expense: Lunch (INR 10.00)” with Approve/Reject. The voter cannot inspect the proposed values through this UI.

Show before/after amount, currency/rate, payer, date, split, description and receipt changes, plus each affected person's share/balance delta. Owner-transfer requests should also identify the successor clearly on mobile.

**Evidence:** targeted web component test rendered the real Requests component; the old amount appeared in the approval button's name, while the proposed description and new amount were absent. Mobile omission is confirmed by code inspection.

### 7. P1 — Account recovery leaves the old phone's bearer token usable

[Secret rotation](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/recovery.ts:61), [bearer authentication](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/auth.ts:36).

Recovery rotates the device secret, stopping future refreshes, but bearer authentication validates only JWT signature and expiry. An old phone's existing token remains valid for up to the one-hour token lifetime and can read/write the recovered account's groups. Reproduction: mint a token for the old phone, recover the account on another identity, then use the original token to create an expense: the server returns 200. Deleting a device row also does not invalidate its already-issued JWT.

Include a revocable device/session generation in native authentication and advance it during recovery/deletion. A check that the device row merely exists does not invalidate the old account token after secret rotation.

**Evidence:** targeted Worker test successfully created an expense with the old bearer after recovery.

### 8. P1 — Active web owners can be treated as absent and bypassed

[Inactivity calculation](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/membership.ts:550), [web-session activity](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/session.ts:46).

Ownership takeover uses only `devices.last_seen_at`. Web activity is recorded in `web_sessions`, so a web-only owner has no device activity and is treated as last seen at zero; a linked owner active only on the web is also considered absent once the phone timestamp ages. Other members can gain owner privileges without the stated 14 days of actual owner absence. The takeover finalizer also does not recheck owner activity before applying a pending request.

Track principal activity across both authentication methods, account for group creation when no prior activity exists, and recheck takeover eligibility when applying the request.

**Evidence:** targeted Worker test created a current valid web session for an owner with an old device timestamp, then successfully approved another member's takeover.

### 9. P2 — Account merging strands pending votes on the retired identity

[Recovery merge](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/recovery.ts:55), [phone-to-web merge](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/link.ts:62).

Recovery moves participant claims and access to the destination UID but does not migrate or invalidate `change_request_votes` and UID-bearing request fields. A recovered member can still list a group's pending request, yet answering it returns `NOT_ELIGIBLE` because the vote remains assigned to the retired UID. Requesters, removal subjects and ownership successors also require reconciliation. The corresponding account-link merge has the same omission. Claim changes during these merges also do not emit participant revision/feed changes, so other clients can retain stale identity mappings.

Reconcile pending requests atomically with the identity merge: either safely remap and revalidate parties or close the affected requests with a clear explanation. Emit appropriate feed updates for claim changes.

**Evidence:** targeted Worker test merged a member with a pending vote and confirmed the new identity is refused while the old UID retains its null vote. The link-path and missing-feed observations are from code inspection.

### 10. P2 — Sending a photo edit for approval loses the photo bytes

[Approval fallback](/Users/dchavali/GitHub/trekcents/trekcents/web/src/routes/ExpenseDialog.tsx:97).

The ordinary save path invokes `after`, which starts receipt upload and retains the processed photo in the receipt map. The approval fallback submits the expense fields, calls `onDone` and closes the dialog without retaining or uploading the photo. The request contains the new receipt ID, but its only photo bytes lived in the unmounted component. Once approved, the expense references a photo the client can no longer upload or retry, even without reloading the page.

Retain the processed bytes in a pending-approval queue and start uploading only after the approved expense names the receipt. Handle rejection/cancellation/sign-out cleanup explicitly.

**Evidence:** targeted web component test confirmed the request contains a receipt ID, the dialog closes, no upload-capability call occurs and the local receipt map remains empty.

### 11. P2 — Text-size buttons fail the browser accessibility gate

[Preferences controls](/Users/dchavali/GitHub/trekcents/trekcents/web/src/components/Preferences.tsx:32).

The visible `A−` / `A+` labels and accessible names “Smaller text” / “Larger text” do not agree. The existing browser axe gate reports `label-content-name-mismatch` as serious on sign-in, in light and dark themes on Chromium, Firefox and WebKit. Voice-control users can have difficulty activating a control by its visible label.

Use visible descriptive labels or make the accessible names include the visible text, with localized explanatory wording. Keep the accessibility test active.

**Evidence:** all six existing layout/accessibility scenarios failed at their first sign-in axe assertion on this defect. A temporary diagnostic excluding only that known rule passed all six scenarios through group creation, receipt upload and expense editing; the original tests were not altered.

## Verification

| Check | Result |
| --- | --- |
| Mobile typecheck and Expo lint | Passed; no lint warnings/errors |
| Mobile Jest | 339 tests across 49 suites passed |
| Node tests | 9 passed |
| Web typecheck and production build | Passed |
| Web unit/component tests | 137 tests across 13 files passed |
| Worker typecheck | Passed |
| Worker tests | 204 tests across 17 files passed |
| Additional review reproductions | 8 Worker tests and 2 web component tests reproduced the defects above |
| Original browser suite | 6 passed, 6 failed on the text-size naming defect |
| Diagnostic browser layout suite | 6 passed after excluding only the known naming rule in a temporary copy |
| Mobile two-client integration suite | Failed before executing tests: Jest cannot load `expo-secure-store`'s import syntax |
| npm audit, installed production trees | Mobile: 62 affected entries (46 high, 16 moderate); web and Worker: zero |

There are **689 passing existing unit/component/Node tests**, plus the browser results above. The 10 review tests assert the observed defective behavior; they are reproduction evidence, not regression tests that demonstrate a fix. Temporary tests were removed from the repository after execution. Copies are available at [Worker reproductions](/private/tmp/trekcents-review-evidence/worker-reproductions.test.ts), [web reproductions](/private/tmp/trekcents-review-evidence/web-reproductions.test.tsx) and [layout diagnostic](/private/tmp/trekcents-review-evidence/layout-diagnostic.spec.ts). They use imports relative to their original `worker/test`, `web/test` and `web/e2e` locations. Logs remain under `/private/tmp/trekcents-review-*.log`.

The mobile integration configuration is [jest.e2e.config.js](/Users/dchavali/GitHub/trekcents/trekcents/jest.e2e.config.js:1). It uses a plain Node environment and transforms the tests, but the imported native SecureStore module is not mocked/transformed for that environment. Repair the test harness and rerun before claiming the mobile client integration scenario passes.

## Dependency, performance and release follow-up

- The 62 audit entries are propagated affected packages, not 62 independent vulnerabilities. Advisory roots are `braces`, `decode-uri-component`, `node-forge`, `sprintf-js` and `uuid`. Yesterday's report traced only `decode-uri-component` into the Android bundle; that bundle tracing was **not repeated** today. Reassess compatible parent upgrades and reachability; do not accept npm's forced major downgrades without validation. The audit was run after explicit user approval to send dependency metadata to npm.
- The web build emits a 639.58 kB JavaScript chunk (175.08 kB gzip) and a >500 kB warning. Route-level loading and startup profiling are reasonable next work; no timing or device-performance failure was measured in this review.
- [Staging configuration](/Users/dchavali/GitHub/trekcents/trekcents/worker/wrangler.toml:71) still contains `REPLACE_WITH_STAGING_D1_ID`, while the preview app targets staging. Verify and provision that environment before relying on preview builds for shared-group device QA.
- Production email-code delivery is not implemented: [senderFor](/Users/dchavali/GitHub/trekcents/trekcents/worker/src/webauth/email.ts:23) returns a sender only in mock mode. The web UI offers email sign-in and reports unavailability after submission. Configure delivery or make availability clear before users enter their email.
- The web Requests component fetches on mount/explicit refresh rather than polling for requests from another client. Include request delivery and live role changes in the next collaboration QA pass.
- Release builds on physical iOS/Android devices, biometric/PIN prompts, app-switcher privacy, push delivery, reinstall recovery, interrupted photo upload, large text, VoiceOver/TalkBack and native-speaker localization review remain unverified. Automated platform mocks do not establish those results.
- Production Google sign-in, deployment secrets, live D1/R2 settings, scheduled cleanup execution, backups/restores and monitoring were not exercised. All integration/browser mutations in this review used disposable local data.

## Recommended repair order

1. Preserve historical allocations and make every balance-changing membership operation enforce consent (findings 1–5).
2. Make approval decisions reviewable and retain photos across the approval lifecycle (6, 10).
3. Revoke native credentials on recovery, reconcile merged identities and use complete owner activity for takeover (7–9).
4. Restore the original accessibility and mobile integration gates, then perform signed-device/staging QA (11 and verification limits).
