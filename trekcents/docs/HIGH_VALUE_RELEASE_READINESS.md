# High-value features — release-readiness status

Branch: `hardening/high-value-release-readiness`

## Production safety

Production remains reader-safe:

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
  description is cached per expense, and a 1,000-expense test holds it under 150 ms. hi/te strings added. Not done:
  an SQLite-indexed query path (spec 9.2 prefers it; revisit if groups grow past a few thousand expenses).
- Tests added: `reminderMessage`, `SplitwiseImportPanel` (web), and Worker idempotency/duplicate handling for `sw_` ids.
- Share profiles: Kotak, Amazon Pay, Apple Pay, Google Wallet, plus Uber/DoorDash/Amazon merchant cues. New fixtures
  are synthetic (placeholder merchants and amounts, marked in `sourceUrl`); replace with redacted real samples when
  available.
- Merchant memory: `memoryConfidence` encodes the spec tiers (1 weak, 2-3 medium, 4+ high); existing preselect
  thresholds are unchanged and the suggestion is still shown before Add. Tests cover account switch and the
  recovery wipe.

## Production enablement order

Recommended:

1. safe local features (already default on)
2. `advancedSplits`
3. `multiplePayers`
4. `receiptItemization`
5. `recurringExpenses`
6. `splitwiseImport`

Enable one cohort/feature at a time and keep the Worker kill switch available.
