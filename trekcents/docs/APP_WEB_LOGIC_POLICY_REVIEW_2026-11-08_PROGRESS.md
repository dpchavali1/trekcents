# 11-08 logic/policy review: fix progress

Report: `docs/APP_WEB_LOGIC_POLICY_REVIEW_2026-11-08.md`. #1 merged as #117 (469a28e), #2 as #118 (26fd516) on 11-08; GitHub Actions did not run (billing), verified locally only. Worker + web deployed to prod 11-08 (version fd96af89, smoke ok).

| # | Finding | Status |
|---|---------|--------|
| 1 | Requests bypass departed-receiver payment rule | Fixed locally. `paymentChangeConfirmers` (worker/src/approvals.ts) is the one payment rule; used by direct update/delete, `requestExpenseChange`, and the approved (finalize) path of create/update/delete/restore. Tests: `worker/test/review-2026-11-08.test.ts` (red before fix). |
| 2 | Web CSV import continues under another account | Fixed locally. `SplitwiseImportPanel` snapshots the account at start, aborts the in-flight request on unmount, stops on account change / `STALE_ACCOUNT` / `ACCOUNT_CHANGED` / 401, reports "Import stopped: N added…" (re-import skips saved rows as duplicates). `call`/`createExpense` take an optional `AbortSignal`. Tests: `web/test/splitwise-import-account.test.tsx` (red before fix). |
| 3 | Deleted account's name kept in approval snapshots | Merged as #119 (6f46fbb) on 11-08; worker prod deploy pending. `deleteAccount` rewrites `names` / `review.names`, payment `senderName`/`receiverName`, `successorName` and a participant change's subject name to "Former member" by participant/account id, in the same batch, in every group the account ever held a participant (pending and closed requests); descriptions, amounts, effects, bindings, statuses and votes untouched. Commit guard retries if a request was filed after the read. Tests: `worker/test/review-2026-11-08.test.ts` #3 (red before fix). |
| 4 | Native deletion ignores local cleanup failure | Fixed on `fix/native-delete-cleanup-gate`. After server deletion the handler always calls `dropUid`; if the journaled reset (`resetPhoneIdentity`, src/features/app/switchDeps.ts) throws it sets `AppData.eraseFailed`, and `ErasePendingGate` (wraps `SignInGate` in `_layout`) shows only "Your account was deleted" + "Erase now" until the erase succeeds. Never re-asks for the server deletion; the journal still retries at launch. Tests: `tests/ui/deleteAccountCleanup.test.tsx` (red before fix). hi/te strings are drafts, need wording review. |
| 5 | Privacy policy vs guest links / Capture Inbox / Sentry | Not started |

Verified 11-08 (#3): worker 49 files / 561 tests, app lint + tsc, worker tsc. Earlier (#1/#2): worker 49 files / 558 tests, web 56 files / 417 tests, web build, app lint + tsc, worker + web tsc.

Known, out of scope for #1: a departed *sender's* payment, or an ordinary expense involving a departed person, can still be changed (same on direct and request paths now); see the device checklist's backdated-expense limitation.

Pending: hi/te not needed (import strings are English-only on web).
