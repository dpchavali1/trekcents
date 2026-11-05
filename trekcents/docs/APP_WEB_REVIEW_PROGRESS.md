# App/web review fixes — progress

Source: `docs/APP_WEB_REVIEW_2026-11-04.md`. One branch and PR per finding, worked in the report's recommended order. Update this file in each fix PR.

## Done

| # | Finding | PR | Notes |
|---|---|---|---|
| 1 | Web payment handles survive account switching | #54 (merged) | Old v1 key dropped, so users re-enter handles once. Needs a web deploy. |
| 2 | Mobile Sign out doesn't revoke the server session | #55 (merged) | Not device-tested. hi/te wording of "Couldn't sign out…" needs a check. Needs an app build. |
| 3 | Scheduled deletion races cancellation | #56 (merged) | Claim happens inside the delete batch; no migration. Needs a Worker deploy. |

## Follow-ups found along the way

- Worker `/v1/auth/session/logout` returns `signedOut: true` even when the bearer token fails verification. A client with a badly skewed clock would believe it revoked a live session. Fixing it changes the API contract.

## Remaining, in order

Status as of 2026-11-04. Every open PR below is mergeable; CI is green on #57–#62, and #63–#69 were still running at this check.

| # | Pri | Finding | Status |
|---|---|---|---|
| 5 | P2 | Wrong email-enrollment code signs the web user out | PR #57 open |
| 6 | P2 | Request listing truncates pending consent requests | PR #58 open |
| 8 | P2 | Web receipt queues exist only in memory | PR #62 open. IndexedDB persistence untested; needs a manual reload check. |
| 7 | P2 | Splitwise refunds become positive expenses | PR #61 open. Refund rows are refused, not imported. |
| 9 | P2 | Production CSP blocks print-report styles | PR #60 open. Checked by hand in Chromium; no permanent e2e spec against the deployed headers yet. |
| 10 | P2 | Mobile timeout ends before response-body parsing | PR #59 open |
| 11 | P2 | Recurring form reuses operation IDs after edits | PR #66 open |
| 12 | P2 | Web compression shrinks tall receipts too far | PR #64 open. Tall images over 5 MB are now refused, not shrunk. |
| 13 | P2 | Mobile expense list isn't virtualized | PR #63 open. Pages 50 rows at a time; not true virtualization. |
| 17 | P2 | Dependency security advisories | PR #68 open. App audit down from 18 to 6; the remaining 6 are in dev tooling. |
| 4 | P2 | iOS APNs tokens sent through FCM | PR #65 open (plan only: `docs/IOS_PUSH_PLAN.md`). Five decisions for the user are listed in the PR. |
| 14 | P3 | Kill switches refresh only at startup | PR #67 open. A lowered minimum version still needs a restart to clear the update gate. |
| 15 | P3 | Sync diagnostics report success despite failures | PR #69 open |
| 16 | P3 | Web eagerly loads all translations | Not done. Branch `fix/web-lazy-translations` exists with no commits and was never pushed. |
