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
| 13 | P2 | Mobile expense list isn't virtualized | #63 merged (50-row pages), then replaced by true virtualization in #80. |
| 17 | P2 | Dependency security advisories | #68 merged. App audit down from 18 to 6; the remaining 6 are in dev tooling. |
| 4 | P2 | iOS APNs tokens sent through FCM | #65 merged (plan only: `docs/IOS_PUSH_PLAN.md`). Five decisions for the user are listed in the PR. |
| 14 | P3 | Kill switches refresh only at startup | #67 merged. A lowered minimum version still needs a restart to clear the update gate. |
| 15 | P3 | Sync diagnostics report success despite failures | #69 merged. Unsent edits in the local sample group make diagnostics read "pending"; that's accurate, but sample rows might be worth leaving out. |
| 16 | P3 | Web eagerly loads all translations | #70 merged. Startup JS 872 kB → 455 kB (235 → 151 kB gzip); chunk-size warning gone. A returning hi/te user waits one extra request before first render (preloading would need an inline script, which the CSP blocks). The new "Couldn't load that language…" string needs a hi/te wording check. Playwright e2e not run. |

## Re-check on 2026-11-05 and follow-up PRs

Each finding was checked against the code on main (aa2f734): 13 fixed, 3 partial (13, 15, 17), 4 plan-only. Worker prod deploy (2026-11-05 03:19 UTC) includes everything up to then. Gaps and their PRs, all squash-merged on 2026-11-05:

| # | Gap | PR |
|---|---|---|
| 15 | A photo that gave up (FAILED) or a change needing attention read "ok" on later passes; sample rows kept it "pending" | #75 merged (1e9c5d8) |
| 8 | A session expiry (not a sign-out) wiped the IndexedDB vault, losing photos held for approval | #76 merged (4418479) |
| 11 | Web: a lost edit answer then a changed save got CONFLICT forever | #77 merged (af6364f) |
| 14 | App refreshed kill switches on foreground only, not on reconnect | #78 merged (7e6189e). Uses the sync pass as the reconnect signal (no NetInfo); after review, only a pass that got a server answer counts, so a pass that sent nothing (backoff) keeps the offline state. |
| 13 | History was paged 50 rows at a time, not virtualized | #80 merged (a4cd5f9). The group screen is one FlatList: overview and search as header, windowed memoized rows, the other sections as footer. Replaces #63's "Show more". Carries over the earlier PR #31 (closed). |

None of #73–#80 had CI: GitHub Actions refused to start jobs (account billing/spending limit). Each passed locally before merge: app jest, node tests, lint and typecheck for #75, #78, #80; web vitest (384) and typecheck for #76 + #77.

Not fixed, by decision:
- 17: remaining 6 app advisories are build tooling. zod 3.25.76 (via `@expo/cli`) has no fix without zod 4, and no newer Expo SDK is out; deepmerge has no patched version; glob/minimatch also come through Jest and `@expo/fingerprint`, so overriding glob 13→14 (tried) cleared only two paths. Revisit on the next Expo SDK.
- 8 (minor): a held receipt whose request has dropped out of the 50 most recent closed requests is never settled and sits until the vault's retention ends.

## Still to do after merging

- Fix GitHub billing, then re-run CI on main (including browser e2e), since #73–#80 merged without it.
- Deploy, by what each PR changed (`src/` is shared, so it counts for both app and web): Worker for findings 3, 5, 6, 17; web for 1, 5, 7, 8, 9, 11, 12, 14, 15, 16, 17 (incl. #75, #76, #77); app build for 2, 5, 7, 9, 10, 11, 12, 13, 14, 15, 16, 17 (incl. #75, #78, #80). The vc7 AAB predates #75–#80.
- Manual checks: #62 receipt survives a reload (IndexedDB); #55 Sign out on a device; run the browser end-to-end tests on main; #80 on an Android phone with a large group (older rows mount on scroll, search/date fields clear the keyboard, spacing, footer collapsibles).
- hi/te wording check: "Couldn't sign out…" (#55), "Couldn't load that language…" (#70).
- Finding 4 (iOS push) is only planned (#65); its five decisions are open.
