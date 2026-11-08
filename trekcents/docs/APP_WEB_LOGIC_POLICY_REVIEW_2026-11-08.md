# App and web: logic, functionality, processes and policies review

Reviewed November 8, 2026. Baseline: commit `c933810` plus the working tree present at review start, including the in-progress owner payment-confirmation changes. Existing edits were preserved. This is a source and local-test review; no production data or services were accessed and no application behavior was changed.

Scope: shared money and allocation rules; expense creation, edit, deletion and restoration; payment confirmation; membership departure and ownership; account deletion and switching; web CSV import; capture retention and guest access; published privacy/support text; release scripts and CI. Earlier November 6/7 reports were checked to avoid reporting resolved issues again. Admin UI usability, legal compliance, fresh device testing and a full browser E2E run are outside this pass.

## Findings

### 1. P1 — Approval requests bypass the departed-receiver payment protection

Locations: `worker/src/membership.ts:783`, `worker/src/approvals.ts:27`, `worker/src/expenses.ts:264`.

A settled member can leave with a zero balance. Direct deletion of a payment received by that member correctly refuses with `RECEIVER_LEFT`. However, an editor can submit the same deletion through `v2RequestExpenseChange`. That path derives voters from `expenseVoters`, whose consent helper skips departed people. If the only remaining affected account is the requester, the request auto-approves. Finalization calls `deleteExpense` with `approved=true`, skipping the direct receiver check.

**Reproduced:** Bob pays INR 200 for a two-person dinner; Alice repays Bob INR 100; Bob leaves at zero. Alice's direct deletion of that repayment is refused. Alice's deletion request is approved immediately, removes the repayment, and changes departed Bob's balance from zero to **INR 100 receivable**. Bob has no access with which to review it. The server API is shared by app and web; this reproduction calls the real command handlers, not the UI.

**Fix:** apply receiver eligibility and payment consent rules when filing requests and recheck them at finalization. Derive payment voters through the same payment policy used by direct writes. Do not let an empty voter set implicitly authorize changing a departed person's settled position. Cover delete and update requests, including conversion between a payment and an ordinary expense.

This is an alternate-path bypass of the November 6 receiver protection. Separately, the device checklist already documents that later backdated ordinary expenses can include departed people; that known limitation is not counted as a new finding here.

### 2. P1 — An interrupted web import continues posting the old CSV under a new account

Locations: `web/src/routes/SplitwiseImportPanel.tsx:61`, `web/src/routes/SplitwiseImportPanel.tsx:73`, `web/src/auth/api.ts:35`.

The import loop retains the original CSV, participant mapping and group ID. Each row starts a new request using the current global account. After an account change the API wrapper rejects an old response with `STALE_ACCOUNT`, but the loop counts that as one failed row and continues. Unmounting the import component does not cancel it.

**Reproduced:** start a two-row import under account A; pause the first response; unmount the panel, change to B, then deliver the response. The actual panel and API wrapper send the second row, including A's private description, with `X-Expected-Account: account-B`. This reproduction intercepts HTTP and proves the outgoing request; it does not assert a server write. If B is an editor in that same group, ordinary server access checks permit it. Otherwise the upload is still attempted and refused. The existing account-generation fix protects individual responses, but not this multi-request workflow.

**Fix:** capture an immutable account generation at import start and verify it before every row and follow-up callback. Stop on `STALE_ACCOUNT`, `ACCOUNT_CHANGED`, sign-out and route unmount. Abort the in-flight request where possible, and preserve a truthful partial-import result for the originating account. Already committed rows need not be undone.

### 3. P2 — Account deletion leaves real names readable in approval snapshots

Locations: `worker/src/membership.ts:790`, `worker/src/membership.ts:923`, `worker/src/membership.ts:622`; `worker/src/approvals.ts` (`expenseReview`, `newExpenseReview`, `participantImpact`).

Account deletion anonymizes participant rows and clears participant-rename audit snapshots, but does not redact `change_requests.payload_json`. Reviews embed a full participant name map; some request payloads also embed payment sender/receiver names or ownership successor names. `listRequests` returns those saved payloads to remaining members. Recent closed requests remain readable for 30 days, and their rows are not erased by account deletion.

**Reproduced:** file and cancel a dinner-deletion request, then delete Bob's zero-balance account. His roster name becomes `Former member`, while another member's `listRequests` response still contains **Bobby Private** in the saved review. This contradicts the policy promise that the retained internal identifier is no longer connected to a name.

**Fix:** inventory structured identity snapshots across all request kinds and redact the deleted person's name by participant/account ID in the same deletion transaction. Preserve amounts and the audit of decisions. Avoid blanket text replacement in expense descriptions. Add deletion regressions covering requests made by other members, closed requests, payment reviews and ownership requests.

### 4. P2 — Native account deletion silently accepts failed local cleanup

Locations: `src/features/settings/SettingsSheet.tsx:319`, `src/features/app/switchDeps.ts:25`, `src/data/wipe.ts` (`finishSwitch`).

After server deletion succeeds, the app runs the journaled local reset. Cleanup can throw, including when account-unscoped drafts, item details or payment handles cannot be erased. The handler catches the error without showing anything, closes the deletion UI, and skips `app.dropUid()` because that statement follows the failed reset inside the same callback. It can leave the current process presenting the deleted account as signed in while private auxiliary records survive. A database-wipe failure can also leave cached group records.

This is established by the explicit error path, not a physical-device storage-failure reproduction. The persistent switch journal provides a retry on the next launch, but does not complete or communicate cleanup during the current session.

**Fix:** once server deletion succeeds, immediately gate private UI behind a cleanup state. Report that server deletion completed and local erasure needs retry; keep the journal and a retry action. Do not resume normal account UI after failure or ask the user to repeat the already-completed server deletion.

### 5. P2 — Published privacy promises no longer describe guest access and the Capture Inbox

Locations: `PRIVACY_POLICY.md:38`, `PRIVACY_POLICY.md:42`, `src/data/captureDrafts.ts:11`, `worker/src/guestLinks.ts` (`guestPage`), `worker/wrangler.toml:35`.

Two current feature contracts conflict with the published text:

- **Guest reports:** the policy says only members can see group data. Guest links are enabled in checked-in server configuration and client defaults; an unauthenticated token holder can read balances and expense descriptions, payers and splits. The creation UI correctly warns about this. The public policy needs the same exception, including forwarding, expiry, revocation and what is excluded. This is an intended sharing feature, not a demonstrated authorization bypass.
- **Saved captures:** the policy says Android shared text is memory-only and recognized share text is not saved. Save for later persists capture candidate fields such as merchant, description, amount and date in SQLite, and can retain an image for 30 days. That should be disclosed separately from the iOS extension's 24-hour handoff lifetime, with local-only storage, account ownership and deletion behavior explained.

**Fix:** update the source privacy document and verify the generated `/privacy` page before shipping the affected features. Keep help text, both clients and store disclosures aligned with the same retention/access inventory.

A related release condition: optional Sentry reporting exists in all three runtimes, while `PRIVACY_POLICY.md:46` says there is no crash-reporting service and omits Sentry from providers. Reporting is disabled without a DSN; this review did not inspect deployed secrets or establish that reporting is enabled. Require an accurate disclosure before enabling any DSN. Likewise, review the Android-only notification wording before releasing iOS push.

## Process and business-policy assessment

Several useful controls are present: shared request parsers and money calculations, integer minor units and decimal-string exchange rates, revision conflicts, atomic writes with operation IDs, transaction guards for live access, explicit approval reviews, a journal for native account switches, and browser expected-account headers. The deploy script checks Node, a clean tracked tree, production branch and CI success, then backs up D1 before migration and runs smoke checks. The CI workflow includes lint, typechecks, unit tests and browser E2E jobs. These controls reduce risk, but the three passing defect reproductions show the existing suites do not establish workflow-level invariants.

Recommended process changes:

1. **Define policy invariants across every mutation entry point.** A payment's receiver and departed-member rules should hold for direct commands, requests, finalization, restore and owner-assisted confirmation. Centralize these checks and test a small role/state/action matrix.
2. **Bind whole workflows to an account.** Extend generation checks beyond individual requests to imports, retries, photo processing and post-save callbacks. Include account changes and unmounts between network steps in integration tests.
3. **Make privacy promises testable.** Maintain a data inventory with storage location, owner, readers, retention and deletion behavior. Test every structured copy of a person's identity, including snapshots made by someone else.
4. **Finish the release evidence.** The device checklist still has unchecked release scenarios and stale notes such as an SDK 58 upgrade being pending, although `package.json` already uses SDK 58. Record build/version/date and results for payment consent, account-switch/erasure failures, capture restart/expiry, receipt interruption and large-text/accessibility checks. Passing mocked tests should not be recorded as device validation.
5. **Treat owner-confirmation wording as part of the feature.** The current uncommitted implementation allows an owner to confirm another person's payment after two days under restrictions. Before release, explain this exception wherever users are told the receiver must confirm; review the waiting period, notice and audit trail as one policy. The feature was included in this baseline, not changed by this review.

## Validation

Checks used pnpm 10.34.8. The initial lint/typechecks and three focused reproductions ran on the shell's Node 22.22.2. Full application/web tests and the final lint/typecheck/build checks were repeated with the installed, supported Node **24.21.0**.

- App lint passed; app, web and worker TypeScript checks passed.
- App: 1 Node test passed; 188 Jest suites, 2,265 tests passed and 1 skipped.
- Web: 54 files / 412 tests passed; production build passed.
- Worker: 48 files / 554 tests passed; the two additional focused real-handler reproductions passed.
- Three focused defect reproductions passed: departed-payment request bypass, saved-name retention after deletion, and cross-account import continuation. Their passing assertions describe defects, not desired behavior. Sources are preserved in `review-2026-11-08/worker-reproductions.ts.txt` and `review-2026-11-08/web-reproductions.tsx.txt`, outside normal test discovery.

No dependencies, native projects or application source files were changed. No deployment, live-account access, physical-device test or browser E2E run was performed. The report assesses implementation consistency with the repository's policies; it does not certify legal or app-store compliance.
