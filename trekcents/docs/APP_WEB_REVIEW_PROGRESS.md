# App/web review fixes — progress

Source: `docs/APP_WEB_REVIEW_2026-11-04.md`. One branch and PR per finding, worked in the report's recommended order. All 17 findings are merged; what is left is manual checks, deploys and the follow-ups below.

## Done

| # | Finding | PR | Notes |
|---|---|---|---|
| 1 | Web payment handles survive account switching | #54 (merged) | Old v1 key dropped, so users re-enter handles once. Needs a web deploy. |
| 2 | Mobile Sign out doesn't revoke the server session | #55 (merged) | Not device-tested. hi/te wording of "Couldn't sign out…" needs a check. Needs an app build. |
| 3 | Scheduled deletion races cancellation | #56 (merged) | Claim happens inside the delete batch; no migration. Needs a Worker deploy. |

## Follow-ups found along the way

- Worker `/v1/auth/session/logout` returns `signedOut: true` even when the bearer token fails verification. A client with a badly skewed clock would believe it revoked a live session. Fixing it changes the API contract.

## Merged 2026-11-04 (findings 4–17)

All squash-merged in this order on 2026-11-04, each with green CI. Checked on the merged main (15a1049): app typecheck clean, all app and web unit tests pass, web build clean with no chunk-size warning. Browser end-to-end tests were not run on the combined main.

| # | Pri | Finding | Status |
|---|---|---|---|
| 5 | P2 | Wrong email-enrollment code signs the web user out | #57 merged |
| 6 | P2 | Request listing truncates pending consent requests | #58 merged |
| 8 | P2 | Web receipt queues exist only in memory | #62 merged. IndexedDB persistence untested; needs a manual reload check. |
| 7 | P2 | Splitwise refunds become positive expenses | #61 merged. Refund rows are refused, not imported. |
| 9 | P2 | Production CSP blocks print-report styles | #60 merged. Checked by hand in Chromium; no permanent e2e spec against the deployed headers yet. |
| 10 | P2 | Mobile timeout ends before response-body parsing | #59 merged |
| 11 | P2 | Recurring form reuses operation IDs after edits | #66 merged |
| 12 | P2 | Web compression shrinks tall receipts too far | #64 merged. Tall images over 5 MB are now refused, not shrunk. |
| 13 | P2 | Mobile expense list isn't virtualized | #63 merged. Pages 50 rows at a time; not true virtualization. |
| 17 | P2 | Dependency security advisories | #68 merged. App audit down from 18 to 6; the remaining 6 are in dev tooling. |
| 4 | P2 | iOS APNs tokens sent through FCM | #65 merged (plan only: `docs/IOS_PUSH_PLAN.md`). Five decisions for the user are listed in the PR. |
| 14 | P3 | Kill switches refresh only at startup | #67 merged. A lowered minimum version still needs a restart to clear the update gate. |
| 15 | P3 | Sync diagnostics report success despite failures | #69 merged. Unsent edits in the local sample group make diagnostics read "pending"; that's accurate, but sample rows might be worth leaving out. |
| 16 | P3 | Web eagerly loads all translations | #70 merged. Startup JS 872 kB → 455 kB (235 → 151 kB gzip); chunk-size warning gone. A returning hi/te user waits one extra request before first render (preloading would need an inline script, which the CSP blocks). The new "Couldn't load that language…" string needs a hi/te wording check. Playwright e2e not run. |

## Still to do after merging

- Deploy, by what each PR changed (`src/` is shared, so it counts for both app and web): Worker for findings 3, 5, 6, 17; web for 1, 5, 7, 8, 9, 11, 12, 14, 16, 17; app build for 2, 5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17.
- Manual checks: #62 receipt survives a reload (IndexedDB); #55 Sign out on a device; run the browser end-to-end tests on main.
- hi/te wording check: "Couldn't sign out…" (#55), "Couldn't load that language…" (#70).
- Finding 4 (iOS push) is only planned (#65); its five decisions are open.
