# Group report (in-app) — plan and progress

Branch: `tester-fixes-and-report`. Started 2026-11-02.

Goal: an interactive per-group expense report in the app, modelled on a hand-made HTML trip report
(Bapatla weekend, 24 Oct – 1 Nov 2026) the user liked. App is not public yet (3 testers), so this ships
in the app directly, not only on the guest page.

## Reference report (what to match)
- KPIs: total spent (+ category split).
- **Summary**: per-person table Name / Spent / Share / Final ("Pay ₹X" red, "Get ₹X" green, "Settled"),
  sorted most-owing first; "Who pays whom" (minimal transfers).
- **Good to know**: each expense split among only some members — amount, payer, who shared it
  (₹ each), who was *not* charged; "everything else (N expenses) split equally among all"; highest
  spender with % of total; members who paid nothing.
- **By person**: chip per member (sorted by paid); list of expenses that person paid + total.
- **Charts** (all tappable → bottom sheet listing the matching expenses): category doughnut with %,
  paid-vs-share grouped bar per person, daily spend bar.
- **Expenses**: list with category filter chips; "N people" chip on partial splits.
- **Sheets**: expense → split per person (and who was not charged); person → "share − spent = final"
  explainer, expenses they paid, their share of each expense.

## Decisions
- No cash tile / payment-method field (no data in schema; add later if wanted).
- No WhatsApp "ask a question" box.
- Charts hand-drawn with `react-native-svg` (already a dependency); no chart library. Each chart has a
  text equivalent (master spec §12 requires it).
- Shares come from the real split engine (`src/domain/allocate.ts`: equal/exact/percent/weighted),
  not equal-split math like the HTML.

## Existing code to build on (paths relative to `trekcents/`)
- `src/domain/settle.ts` — `summarize()` (per-person paid/share/balance, by category, by date),
  `suggestTransfers()`.
- `src/domain/insights.ts` — `buildInsights` (top merchants, largest, per day/person, priciest day).
- `src/features/dashboard/dashboardModel.ts` + `Dashboard.tsx` (custom `Bars` ~line 223) — phone
  group dashboard; `src/features/groups/GroupScreen.tsx` hosts it.
- `src/domain/categories.ts` (`categoryId` on expenses), `src/domain/expenseFilter.ts`.
- Web: `web/src/routes/Group.tsx`, `Highlights.tsx`, `Spending.tsx`, `ExpenseDetail.tsx`.
- Guest page: `worker/src/guestLinks.ts` (`renderGuestPage`), CSP `default-src 'none'` blocks scripts.
- Docs: `docs/MoniSplit_High_Value_Features_Claude_Master_Spec.md` §12 (line ~738), Phase 9.
  `docs/HIGH_VALUE_FEATURES_PHASE0.md`: do not build on V1 `src/charts.js` / `InsightsTab.js`.
- Architecture rule AT-045: no `console.*` outside `src/data/diagnostics.ts`.

## Steps
1. [x] `src/domain/report.ts` — `buildGroupReport(expenses, participants, accountingStartDate)`, built
   on `summarize`/`allocate`; tests in `tests/domain/report.test.ts`. Model notes for the UI:
   - `final` is `'pay' | 'get' | 'settled'` from `balanceMinor`; labels/names/"(left)" are the UI's job.
   - An expense is a callout (`special`) when someone in the group that day was not charged
     (`notCharged`) or shares differ by more than 1 minor unit (`unequal`). Late joiners left out by
     AUTO_ELIGIBLE are *not* callouts. `equalCount` = the "everything else split equally" number.
   - Buckets (`byCategory`, `byDay`) carry `expenseIds` for the tap → list sheet; per-person `paid` and
     `shares` lists feed `PersonSheet`. Repayments only affect balances (`settledMinor`).
2. [x] Phone: `src/features/report/ReportSheet.tsx` + `charts.tsx` (SVG `Doughnut`, `GroupedBars`,
   `DayBars`, each with tappable text rows as its text equivalent). Tests: `tests/ui/report.test.tsx`.
   Changed from the first plan:
   - A **sheet**, not a route: T09 (`tests/architecture.test.ts`) fixes the route list and bans `Tabs`.
     Sections are chips (Summary / By person / Charts / Expenses).
   - Person / expense / list "sheets" are **detail views inside the report sheet** with a Back stack:
     a second native Modal can land behind the first on Android (`Sheet` `takeover` comment).
   - Entry: "Open group report" button on the dashboard (`onOpenReport`, shown when total > 0).
   - Not yet checked on a device (layout at 320 dp, SVG tap on segments, dark mode).
3. [x] Web: `web/src/routes/GroupReport.tsx` (props-only), shown at the top of the group's Insights tab
   when total > 0; styles under "Group report" at the end of `web/src/styles.css`; tests
   `web/test/report.test.tsx` (incl. axe). `Highlights.tsx` is the public marketing tiles and
   `Spending.tsx` is cross-group personal spending, so neither was reused. Sub-views are `aria-pressed`
   toggle buttons (not a nested tablist); details open in place with Back, like the phone. Strings come
   from the shared mobile table (web `t()` falls back to it), so no `webResources.json` changes.
   Not yet checked in a real browser (narrow widths, dark mode).
4. [x] Guest page: `worker/src/guestReport.ts` (`renderGuestPage`) renders the full report server-side; tests in
   `worker/test/guest-links.test.ts`. Decided 2026-11-02:
   - **Full report on the public link**, including expense descriptions, payers and splits (it was balances
     only before; the old "never show the expense" test was rewritten). Repayment notes still never appear.
   - **No JavaScript**: CSP stays `default-src 'none'; style-src 'unsafe-inline'` (no nonce). Sections are
     anchor links in a sticky nav; person, expense and chart-row details are `<details>`; the Expenses
     category filter is radio inputs + one generated CSS rule per category; a linked (`:target`) row stays
     visible under any filter. SVG colours come from CSS classes, not attributes.
   - Category labels: the group's `categories` rows, then built-in labels, then the id. Strings are English
     (the worker has no i18n table).
   Not yet checked in a real browser (narrow widths, dark mode, `<details>` opening on fragment links in Safari).
5. [x] `docs/PROGRESS.md` section "Group report and tester fixes". All build steps are done; the only open
   items are the device/browser checks, tracked there (one combined session with the PhonePe share fix).

## Separate fix on this branch (done)
- 2f3ae22 Share: PhonePe detail-screen amount/payee (tester bug). Confirm on device with a debug
  build: logcat shows `[trekcents] share_ocr_text` with the recognized text.
