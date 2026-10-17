# High-value features — release-readiness status

Branch: `hardening/high-value-release-readiness`

## Production safety

Update 2026-10-16: the production Worker now accepts all three writers (`FEATURES_ON = "advancedSplits,recurringExpenses,settlementRequests"`, commits `fcc3232` and `2bacbb0`). The app still keeps them OFF by default in `src/config/features.ts`. Whether they ship on in 1.0 is decision F5 in `REVIEW_FIXES_PLAN_2026-10-16.md`. The rest of this section is the state when this branch was written:

- `worker/wrangler.toml` top-level `FEATURES_ON = ""`
- schema-changing writers are still OFF by default in `src/config/features.ts`
- no production deploy is part of this branch

Do not enable `advancedSplits` or `recurringExpenses` in production until a reader-capable mobile build has been tested and distributed to the intended cohort.

## Staging

Staging intentionally accepts:

- `advancedSplits`
- `recurringExpenses`

The staging web build enables:

- advanced splits
- multiple payers
- receipt itemization
- recurring expenses
- Splitwise import

Safe local/read-only features are on by default:

- Smart Share v2
- multi-transaction screenshot import
- expense search
- merchant memory
- group insights

## Changes in this hardening pass

### Share / OCR

- Android ML Kit now exposes line bounding rectangles.
- iOS Vision and Android ML Kit feed the same generic visual-row merger.
- Multi-transaction screenshots use row geometry when the OCR provider supplies it.
- Candidate cap is 20.
- Multi-transaction behavior is controlled by `multiTransactionScreenshot`.

### Merchant memory

Merchant memory remains device/account-local. It now learns:

- merchant → group
- merchant → accepted category

A category is prefilled only after repeated accepted choices and only when that category exists in the selected group. The `merchantMemory` kill switch disables the suggestions/writes.

### Rollout flags

- `receiptItemization` now independently gates the By item UI.
- `multiplePayers` now independently gates Several people.
- Existing saved advanced expenses remain editable even if the rollout flag is later switched off.

### Splitwise import

A pure local CSV adapter and web import UI are included behind `splitwiseImport + advancedSplits`.

Current deliberate limitations:

- one Splitwise group CSV at a time
- people must be mapped to existing MoniSplit participants
- only rows in the MoniSplit group's currency are imported
- Splitwise Payment rows are skipped
- rows with multiple positive net contributors are skipped because the CSV does not uniquely reveal each payer's original contribution
- unsupported/ambiguous rows are counted and reported, never silently altered
- stable row fingerprints make a repeated identical import collide instead of silently duplicating the same row

Mobile file-picker import is not added in this branch; the web path avoids adding another native dependency during the accounting hardening pass.

## Required staging QA before production rollout

### Advanced splits

- equal → exact → percentage → weighted edits
- rounding totals always equal expense total
- join-date warnings for every named participant
- old/basic clients fail closed on newer shapes
- offline create/edit/reconnect
- conflict/retry
- CSV export/history display

### Multiple payers

- two and several contributors
- contributions sum exactly
- largest contributor becomes canonical `payerParticipantId`
- payer join-date rule applies to every contributor
- settlement balances equal the expected totals
- edit round-trip on phone and web

### Receipt itemization

- line-item OCR on Android and iPhone
- manual line items
- shared items
- proportional/equal tax and tip
- discounts
- printed-total mismatch warning
- item names never leave the device

### Recurring

- weekly/monthly/yearly
- month-end dates (28/29/30/31)
- Add/Skip/Stop/Remove
- two members adding the same occurrence
- offline Add then reconnect
- timezone boundary around midnight

### Smart Share

- text share
- one transaction screenshot
- multi-row bank screenshot
- receipt screenshot
- duplicate tiers
- merchant/group/category memory
- app lock
- account switch/reset
- Android Samsung + Pixel physical device
- iPhone physical device

### Splitwise import

- quoted descriptions
- exact person mapping
- duplicate re-import
- foreign currency skip
- Payment row skip
- malformed CSV
- large file bound
- approval-required group behavior
- server flag off → graceful failure

## Added on feature/high-value-gaps

- Search and filters (spec 9): custom date range, amount range (group currency, or the paid amount once a currency is
  chosen), currency, and a "Needs attention" flag (change failed or conflicted, or its receipt photo failed) in
  `src/domain/expenseFilter.ts`, the phone `ExpenseList` and the web group page (web has no sync state, so no
  attention flag there). Still in memory over the already-loaded group: `compileFilters` parses once, the lowercased
  description is cached per expense, and a 1,000-expense test holds it under 150 ms. hi/te strings added. SQLite indexes
  (spec 9.2) were evaluated and deliberately not added (no migration, `DB_VERSION` unchanged): the filter path does not
  filter in SQL. `repo.listExpenses` runs one `SELECT * FROM expenses WHERE group_id = ?` (already served by the
  `(group_id, expense_id)` primary key) and then merges, per row, the account's unsynced overlay (`local_json ?? server_json`),
  the unsynced-outbox status/reason, receipt state and archived-category remapping before `compileFilters` runs. Every
  predicate (text, payer, split involvement, category, date, amount, currency, receipt, pending, attention) depends on that
  merged JSON or on derived state, and expense date/payer/category/description exist only inside the JSON blobs, so an
  index on them would need new denormalized columns kept in step with both the server copy and the overlay, plus a second
  SQL implementation of the same rules. That is not a small or safe change, and it would not beat the existing primary-key
  prefix scan at group sizes the 1,000-expense test covers. Revisit with generated/denormalized columns if groups grow
  past a few thousand expenses.
- Tests added: `reminderMessage`, `SplitwiseImportPanel` (web), and Worker idempotency/duplicate handling for `sw_` ids.
- Share profiles: Kotak, Amazon Pay, Apple Pay, Google Wallet, plus Uber/DoorDash/Amazon merchant cues. New fixtures
  are synthetic (placeholder merchants and amounts, marked in `sourceUrl`); replace with redacted real samples when
  available.
- Merchant memory: `memoryConfidence` encodes the spec tiers (1 weak, 2-3 medium, 4+ high); existing preselect
  thresholds are unchanged and the suggestion is still shown before Add. Tests cover account switch and the
  recovery wipe.
- Settlement requests (spec 11.2), flag `settlementRequests` (client default off; Worker needs `FEATURES_ON` to name it,
  production default empty). Worker migration `0011_settlement_requests.sql` (apply before enabling); commands
  `v2CreateSettlementRequest`, `v2DismissSettlementRequest`, `v2ListSettlementRequests` in `worker/src/settlementRequests.ts`.
  Informational only: rows never touch expenses, balances or the change feed, so old clients cannot see or misread them
  and the old Worker answers `Unknown command`. Authz is server-side: owner/editor only to send, and only for money owed
  to the sender's own linked person; the debtor must be a live member linked on their own phone (else `NO_RECIPIENT`, and
  the Remind share sheet remains the fallback); recipient or sender may dismiss; revoked members see nothing. Idempotent
  via the operation id (which is the request id); a newer request for the same pair supersedes the older; 30 sends/day per
  account, 50 open per group; account deletion removes a user's rows. Push reuses the existing FCM path with generic text
  ("A settlement was requested.", `data: {groupId, kind: 'settlement'}`): no names, amounts or group name. Phone: "Request in
  app" next to Remind (only on money owed to me), and an inbox notice per incoming request with "Record payment" (opens the
  existing repayment confirmation; never records on its own) and "Dismiss". Tests: `worker/test/settlement-requests.test.ts`,
  `tests/domain/settlementRequestCommands.test.ts`, `tests/data/settlementActions.test.ts`.
  Follow-ups done: web (behind the same flag) shows a "Payment requests" card (incoming with Record payment / Dismiss,
  sent with Withdraw) and a "Request payment" button on money owed to me; Record payment opens the existing "Record this
  payment?" confirmation prefilled and records nothing itself; the list refreshes when the tab becomes visible and after a
  payment. Tapping the push opens the group on the phone through the existing notification-response handler
  (`onNotificationOpen` reads `data.groupId`; `kind: 'settlement'` needs no separate route and the inbox is on that screen).
  The inbox reloads when the app returns to the foreground. A request is closed (SUPERSEDED) server-side in the same D1
  batch as `createExpense` when a settlement-category repayment for the same payer/receiver covers at least the asked
  amount, including when it is finalized after receiver approval; a smaller payment leaves it open, and deleting the payment
  does not reopen it. The phone also hides a covered request immediately after recording. Tests: `worker/test/settlement-requests.test.ts`,
  `web/test/settlement-requests.test.tsx`.
  Limitations: the phone inbox refreshes on opening a group and on foreground, not by polling or on push receipt while open;
  the amount is the sender's suggestion (Worker does not recompute balances, by design); offline repayments close the
  request only after they sync; web strings are English until translated; not exercised on a real device or against real FCM.
- Splitwise import: the confirm step now shows a summary (people and how many are unmatched, currencies with row counts, rows
  that will import, and rows left out by reason: foreign currency, unmatched person, split not representable exactly,
  payments, unreadable). `summarizeSplitwise` in `src/import/splitwise.ts` reuses the import's own rules. Fixed: an explicit
  `0.00` net (what Splitwise writes for people not in an expense) used to drop the whole row as unreadable; it is now a zero
  share. Not done: a phone import (no document-picker dependency exists in package.json and none was added; web only);
  "convert with warning" for foreign-currency rows (no exact-rate mechanism exists for imports and the spec marks it optional),
  so those rows are skipped with the reason shown and never converted; per-group multi-group CSVs and a duplicate-session id
  beyond the existing `sw_` fingerprint ids remain as before.

## Review fixes (docs/APP_WEB_REVIEW_2026-10-14.md)

All seven findings are fixed on this branch, each with a secure-behavior regression test (no defect-asserting tests). Flags stay default OFF in production.

- R01 (P1) approval policy: `setApprovalRequired` now reads the group's change seq with the policy, asserts it in its batch and writes a `group` change row (group revision bumped), so an edit, delete or retroactive participant change authorized under the old policy collides, re-runs and gets `APPROVAL_REQUIRED`. Readers get the updated group row through the feed. Tests: `worker/test/approval-policy-race.test.ts`.
- R02 secondary payers: moving a join date later checks every positive `payerContributions` entry, with approval on or off. Tests: `worker/test/secondary-payer-join.test.ts`.
- R03 zero nets: already fixed in c6f9533; added zero-decimal (JPY) and sign/spelling fixtures.
- R04 multiplicity: the n-th identical row in one export gets a stable ordinal in its fingerprint (the first keeps its old id, so earlier imports still dedupe); the preview shows "N repeat an earlier identical row and are imported as separate purchases". Caveat: ordinals follow file order, so a re-export that inserts a new identical row earlier can shift which of the identical rows counts as already imported (counts stay right, ids do not).
- R05 web gates: "Several people" needs `advancedSplits` + `multiplePayers`; "By item" needs `advancedSplits` + `receiptItemization`, matching the phone. Saved multi-payer expenses and item rows already open stay editable. `itemize.test.tsx` now enables both flags; new `feature-gates.test.tsx`.
- R06 "With" filter: `involvedIds` uses the same date-aware allocation as balances (joins/leaves), payers always count, unreadable shapes are never hidden. Phone `ExpenseList` takes `accountingStartDate`.
- R07 narrow rows: at 520px and below the identity block gets its own full-width line and the amount/actions wrap below; virtual row height is 7rem wide / 14rem narrow, so it follows width and text size. Playwright test at 320px and 150% text (`web/e2e/layout-a11y.spec.ts`).
- Also fixed: web `mutations.test.tsx` KWD test (the list's new Currency filter made the label ambiguous) and two lint findings on this branch.

Still open from the review (not code on this branch): native large-text and screen-reader QA, Firefox/WebKit e2e runs, mobile dependency advisories, deploy-order check, outdated publishing notes.

## Production enablement order

Recommended:

1. safe local features (already default on)
2. `advancedSplits`
3. `multiplePayers`
4. `receiptItemization`
5. `recurringExpenses`
6. `splitwiseImport`
7. `settlementRequests` (apply migration 0011 first, then add to Worker `FEATURES_ON`, then ship the client flag)

Enable one cohort/feature at a time and keep the Worker kill switch available.

## Help and highlights (branch `feature/help-and-highlights`)

- Help (`src/help/content.ts`, shared by phone and web) has new topics "Splitting in detail" and "Find, repeat and remind", a "What makes MoniSplit different?" entry, and a corrected multi-screenshot entry (cap 20). Each entry can list `needs` rollout flags; `helpFor` hides it unless every flag is on, so production never documents hidden features.
- `src/help/highlights.ts` holds the benefit tiles and the "What's new" items (same flag gating). Phone: dismissible card on Home (`WhatsNewCard`, remembered in AsyncStorage under `monisplit.whatsNew.seen.v1`). Web: the same card on signed-in Home (localStorage `trekcents.whatsNew.seen`) and a "Highlights" tile section on the signed-out Home. Bump `WHATS_NEW_ID` to show the card again for a new release.
- `web/index.html` now has a real title, meta description, favicon and Open Graph text tags. No `og:image` yet: it needs an absolute URL and the CSP test forbids `http(s)://` in `index.html`; add it with the production domain when decided.
- Not gated by a flag in the UI, so not gated in Help: expense search/filters and group insights (`expenseSearch`, `groupInsights` are declared but the screens do not check them).
- Hindi and Telugu strings for all of this are plain first drafts and need native-speaker review (Help text, highlights, and the new UI strings in both `resources.json` files). The existing Splitwise import panel strings still have no hi/te entries in `webResources.json`.
