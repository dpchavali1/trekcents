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

| # | Pri | Finding | Status |
|---|---|---|---|
| 5 | P2 | Wrong email-enrollment code signs the web user out | PR open (fix/web-email-enroll-wrong-code) |
| 6 | P2 | Request listing truncates pending consent requests | |
| 8 | P2 | Web receipt queues exist only in memory | |
| 7 | P2 | Splitwise refunds become positive expenses | |
| 9 | P2 | Production CSP blocks print-report styles | |
| 10 | P2 | Mobile timeout ends before response-body parsing | |
| 11 | P2 | Recurring form reuses operation IDs after edits | |
| 12 | P2 | Web compression shrinks tall receipts too far | |
| 13 | P2 | Mobile expense list isn't virtualized | |
| 17 | P2 | Dependency security advisories | |
| 4 | P2 | iOS APNs tokens sent through FCM | needs an APNs sender, credentials and a real device; plan first |
| 14 | P3 | Kill switches refresh only at startup | |
| 15 | P3 | Sync diagnostics report success despite failures | |
| 16 | P3 | Web eagerly loads all translations | |
