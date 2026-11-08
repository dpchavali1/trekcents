# App/web review 2026-11-07 — progress

Source: `docs/APP_WEB_REVIEW_2026-11-07.md` (reproductions in `docs/review-2026-11-07/`). Owner chose (11-07): fix all 8 findings and do all the UX recommendations, as six PRs in the report's order. Each fix PR branches from `main`, except D, which builds on C because both touch `web/src/routes/Spending.tsx` and `web/src/groups/store.ts`. This file lives on the `review-11-07-docs` branch/PR and is updated after each PR.

| PR | Findings | Branch | Status |
|---|---|---|---|
| A | #1 P1 late web save puts A's photo under B; #2 P2 A's stale 401 signs out B | `review-1107-account-generation` | #110 open (web 390 tests pass; needs web deploy after merge) |
| B | #4 P2 native switch ignores private-storage cleanup failures | `review-1107-native-switch-cleanup` | #111 open (fail-closed via journal; Jest 2257 pass; needs app build + device check, hi/te wording) |
| C | #3 P2 duplicate names in payer/split; #5 P2 stale My spending totals + Retry | `review-1107-labels-stale-spending` | #112 open (Jest 2254, web 389 pass; device check + hi/te web wording) |
| D | #6 P2 empty polls recompute summaries; #7 P3 unbounded fan-out + retained stores | `review-1107-poll-perf` (on C) | #113 open, base #112 (retarget to main after #112 merges; web 399 pass) |
| E | #8 P3 legacy JS cluster + `visibleRange` | `review-1107-legacy-removal` | #114 open (10 files + old calc test removed; Android export bundles; Jest 2253, web 385 pass) |
| F | UX recommendations (Get the app in hero, personal balance primary, compact Home actions, progressive expense review, vector icons, freshness labels) | `review-1107-ux` | #115 open (hero Get the app, expense More options, camera icon; Home items already done in #95; Jest 2255, web 386 pass) |

## Review-comment fixes (11-07)

Each fix was checked as a real problem first, then fixed with a regression test and pushed to its branch:
- #110 (`3f98f7c`): `/v1/config` is exempt from the stale-account rejection, so restoring a session can't drop the kill list.
- #111 (`5d885da`): after a cleanup failure, "Try again" on email sign-in and code recovery only finishes the switch and doesn't verify again (a reused code would be refused).
- #112 (`22ee8b4`): web and app CSV export get the raw names, so Name keeps the original. The screens still show labels.
- #113 (merge `697cd8e` + `aeeb0aa`): `useToday` advances the expense date filters at midnight in the group's time zone and on focus.

## Merged 2026-11-07

#110–#115 squash-merged in order. Main is now cd4770f. GitHub Actions didn't run because the billing limit blocked it. Checked locally on the merged main instead:
- App: tsc and lint clean, Jest 2263 passed (1 skipped), node tests 1 passed.
- Web: tsc clean, vitest 412 passed, build OK.
- Browser end-to-end tests were not run.

#113's conflicts after #112's squash were resolved in favor of #113's versions. Main's copies of those four files were identical to #112's.

## Next

1. ~~Merge~~ done.
2. Deploy web (#110, #112, #113, #115). The worker deploy ships `web/dist`, so rebuild it first. Then make app builds (#111, #112, #115).
3. Device checks: switch cleanup failure (#111); duplicate names (#112); expense entry with keyboard open and large text, More options with VoiceOver/TalkBack, and the row camera icon (#115).
4. Review the hi/te wording in #111, #112 (web) and #115.

## Decisions

- #4: the report's short-term fix (fail the switch closed on private-storage cleanup errors, keep the journal for retry) unless scoping keys by account is small. Storage keys are not renamed for cosmetic reasons.
- UX: no rebrand; keep blue/cyan. No direct placeholder App Store link (use `/get`).

## Follow-ups

- From A: web item details are still keyed by expense id with no uid. They're protected only by the account check and the clear on switch.
- From A: if a switch drops a save's response, the expense may already be saved for account A while A's photo upload is dropped.
- From B: native stores are still not scoped by account. Adding an owner check on read needs a key migration.
- From B: the launch error screen says "Nothing was deleted" when a launch retry fails after a partial wipe. That isn't quite true.
- From B: the same-account data-only wipe still ignores cleanup failures.
- From D: the Worker does not return group summaries with `/v1/me/groups`. That changes a response shape the native app and `feed.test.ts` expect, so it needs a versioned change.
- From F: Home and Group show no "last synced" time or offline hint (only Settings shows sync state). Needs a design decision.
- From F: no Playwright spec covers the web hero.
