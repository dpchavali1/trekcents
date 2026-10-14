> **Superseded (2026-10-14).** This Phase 0 audit predates the work on `main` and `feature/high-value-gaps`. Use `HIGH_VALUE_RELEASE_READINESS.md` for current status; the gap list below is historical.

# High-value features: Phase 0 audit

Date: 2026-10-13. Baseline: `main` at `902dbfd`. Roadmap: `../MoniSplit_High_Value_Features_Claude_Master_Spec.md`.
This is an audit only. No feature code was written. Waiting for owner approval before Phase 1.

Checked with: a read of the files cited below, plus `jest tests/share` (18 suites, 310 tests passing). The
3 parser failures listed in `SHARE_SMARTER_PLAN.md` are fixed: `KNOWN_FAILURES` in
`tests/share/bankFixtures.test.ts:24` is empty, and the fixture file holds 116 public samples.

## 1. Main finding

Most of spec Phase 1 (Smart Share V2), much of Phase 2 (multi-transaction) and part of Phase 3 (merchant memory)
**already shipped** in commits `55f10ef`, `81c5909` and `048bfff` (plan: `docs/SHARE_SMARTER_PLAN.md`). The rest of
the roadmap is missing. Its hardest part is a single blocker: **the accounting model allows one payer and equal
splits only, and old clients would read any new split shape silently and wrongly** (see 4.1).

## 2. Status of the 10 features

| # | Feature | Status | Already there | Main gaps |
|---|---|---|---|---|
| 1 | Smarter Share | **Mostly done** | profiles, amount scoring with alternatives, `kind`, rejections, merchant normalization, numeric dates, tiered duplicates, one-tap card | missing profiles (Kotak, Amazon Pay, Apple Pay, Google Wallet, Uber, DoorDash, Amazon); separate REFUND and INCOMING states; one-tap never verified on a device |
| 2 | Multi-transaction screenshot | **Partial** | `segment.ts` splits text into up to 15 candidates; list UI; one group; each saved through the normal EntryCard | no geometry: rows are found from text order only; Android throws away the ML Kit frames; the cap is 15, the spec says 20; iOS OCR not verified on a device |
| 3 | Receipt itemization | **Missing** (total only) | `receipt.ts` detects receipts and reads Total, Subtotal, Tax and Tip labels | line-item parser, item assignment UI, allocation model |
| 4 | Split modes + multiple payers | **Missing** | `AUTO_ELIGIBLE`, `EXPLICIT_EQUAL` | exact, percentage, weights, multiple payers: schema, API, settlement, web, export, history |
| 5 | Recurring | **Missing** | parser tags `SUBSCRIPTION` (`ShareImportScreen.tsx:554`) | templates, recurrence, prompts |
| 6 | Search + filters | **Partial** | text, category and payer filters on phone and web (`expenseFilter.ts`, `ExpenseList.tsx:47`, `web/src/groups/dashboard.ts:3`) | filters for participant, date, amount, currency, receipt, pending and needs-attention |
| 7 | Merchant memory | **Partial** | merchant to group memory: local, per uid, capped at 50, cleared on reset (`src/share/state.ts:60-89`) | merchant to category memory on this phone only. Today the category comes from `classify()` plus the trip's *shared* overrides |
| 8 | Settlement reminders | **Partial** | suggested transfers, Record repayment and Undo (`GroupScreen.tsx:148-167`), Share summary (`ExportSheet.tsx:33`) | a reminder message for one person and one transfer; an optional in-app request |
| 9 | Insights | **Partial** | `summarize()` gives totals by category, by date and per person; the Dashboard shows category and day bars (`dashboardModel.ts:38,75-80`, `Dashboard.tsx:106`) | top merchants, largest expenses, average per day, average per person, weekly view |
| 10 | Splitwise import | **Missing** | CSV *export* exists (`src/features/sharing/exportModel.ts:7`) | file picker, adapter, preview, fingerprints; depends on Exact splits |

**Do not build on the legacy V1 JS.** `src/tabs/InsightsTab.js`, `src/tabs/ListTab.js`, `src/charts.js`, `src/calc.js`,
`src/ui.js`, `src/bills.js`, `src/BillPicker.js`, `src/store.js` and `src/categories.js` are not reachable from
`src/app` or `src/features`. Only `tests/calc.test.mjs` and `tests/branding.test.mjs` touch them. Insights belong in
`dashboardModel.ts` and `Dashboard.tsx`.

## 3. Detail per feature

### F1 Smarter Share (spec section 4)
- Code: `src/share/parser.ts` (kinds at :9, candidate at :11-34, `PARSER_VERSION` at :36, rejections at :50-60,
  `kindOf` at :66, `parseSharedText` at :222); `amounts.ts` (scoring and alternatives); `merchants.ts` (ALIASES at :5,
  PREFIX at :33); `profiles.ts:13-26` (11 profiles); `duplicate.ts`; the one-tap rule is `ShareImportScreen.tsx:560-563`.
- How the spec's states map to the code: COMPLETED is a plain candidate. PENDING, TRANSFER, FEE and ATM
  (`CASH_WITHDRAWAL`) are `kind`. FAILED and REVERSED are `rejectedReason`. A card bill payment and INCOMING both
  become `NON_EXPENSE`. REFUND is folded into REVERSAL. UNKNOWN means no fields were found.
- Gaps:
  - 7 more profiles.
  - REFUND and INCOMING as separate kinds, so the copy can be specific.
  - "Record as refund" is still an open product decision (no negative or refund expense model; see section 8).
  - A few more merchant aliases. The table already covers Amazon, Uber, DoorDash, Swiggy, Zomato, Netflix,
    Costco and Starbucks.
  - A device check of the one-tap card.
  - Hindi and Telugu strings still need a native-speaker review.
- Changes needed: none to the domain, SQLite, Worker, web, native code or permissions. Pure TS plus fixtures.
- Risk: low. It is all local and deterministic. A wrong profile regex can pick the wrong amount, but alternatives
  and the review screen guard against that.

### F2 Multi-transaction OCR (spec section 5)
- Is the OCR API usable for row clustering? **Yes on both platforms, but only iOS passes geometry through today.**
  - iOS: `modules/monisplit-share/ios/MoniSplitShareModule.swift:87-130` returns
    `{text,left,top,width,height}`, normalized with a top-left origin. It already clusters into rows using half a
    line height. It is exposed as `recognizeLayout` (`src/share/ocrNative.ts:22-26`, `ocr.ts:11-27`). It has never
    run on a device.
  - Android: ML Kit returns `blocks[].lines[].frame: Rect` in pixels
    (`node_modules/@infinitered/react-native-mlkit-text-recognition/build/RNMLKitTextRecognitionModule.d.ts:9-20`),
    but `ocrNative.ts:39-40` keeps only the text. Fix: add `recognizeLayout` on Android and normalize by the image
    size. The sanitized image's width and height are known from expo-image-manipulator. **No native change and no
    new dependency.**
  - Nothing reads `recognizeLayout` yet. `segment.ts` is text-only.
- Approach:
  - Add a pure `src/share/rows.ts` that takes `RecognizedLine[]` and returns row text. Cluster by vertical overlap,
    order left to right, and keep the amount column on the right.
  - Feed the rows into the existing `segmentTransactions`. When there is no layout, fall back to text.
  - Raise `MAX_SEGMENTS` from 15 to 20.
  - The save path stays as it is (one EntryCard and one outbox op per expense).
- Size: about 4 files (`ocrNative.ts`, a new `rows.ts`, `segment.ts`, `ShareImportScreen.tsx:286`) plus tests.
- Risk: medium. The quality of geometry heuristics varies by bank app. This needs real redacted screenshots
  turned into `RecognizedLine` fixtures.

### F3 Receipt itemization (spec section 6)
- Domain changes:
  - It needs F4's Exact split first.
  - Recommended: a **client-side calculator whose output is an `EXACT` split** (per-person shares in group-currency
    minor units), plus an optional `allocationSource: 'RECEIPT'` tag.
  - Storing item lines on the server is optional. It is a privacy and data-model decision (section 8). It would
    add `items[]` to `ExpenseDoc` and D1 `doc_json`, the history diff (`src/domain/history.ts`) and the export.
  - Tax and tip proportional allocation reuses the F4 weight allocator: item subtotals become the weights.
- Parser: a new `src/share/receiptItems.ts` that reads lines (name, quantity, price) from OCR rows. It needs F2
  geometry. Validate that the items, tax, service charge and tip add up to the total.
- Risk: high. OCR line-item accuracy is poor without geometry, and the UI is large (assign items to people).

### F4 Split modes + multiple payers (spec section 7)
- Current model:
  - `SplitMode = 'AUTO_ELIGIBLE' | 'EXPLICIT_EQUAL'` (`src/domain/allocate.ts:5`).
  - One `payerParticipantId` (:19).
  - Equal allocation with the remainder going to the lowest IDs (:125-135).
  - `summarize()` assumes one payer (`src/domain/settle.ts:49,59`). Repayments are encoded as an
    `EXPLICIT_EQUAL` split to one person (:51-56).
  - Validation: `SPLIT_MODES` (`expenseCommands.ts:68`) and a strict key whitelist (`groupCommands.ts:36-40`).
    An old Worker rejects new fields, which is good.
  - D1 `expenses` has a `payer_participant_id` column and an index (`worker/migrations/0001_init.sql:20-26`); the
    rest is `doc_json`.
- **Blocker: old clients fail open.**
  - `splitParticipantIds` treats any splitMode other than `EXPLICIT_EQUAL` as `AUTO_ELIGIBLE`
    (`allocate.ts:55-64`).
  - The poller casts server docs without checking them (`src/data/poller.ts:56`).
  - So an old app reading an `EXACT` or multi-payer expense would show **wrong balances with no error**.
  - There is also no client-version header and no minimum-version check anywhere (searched `src/data`,
    `src/domain` and `worker/src`).
- Proposed shape. Everything is optional, so existing docs stay valid:
  - `splitMode` gains `'EXACT' | 'PERCENT' | 'WEIGHTED'`.
  - New field `splitShares: {participantId, value}[]`:
    - `EXACT`: minor units in the original currency.
    - `PERCENT`: exact decimal string, summing to 100.
    - `WEIGHTED`: positive integers.
  - Resolving to group-currency shares is deterministic. Use largest remainder over
    `convertedGroupAmountMinor`, with ties going to the lowest ID. This keeps the existing remainder rule.
  - Percentages use a BigInt or decimal path only (`src/domain/money.ts` already parses decimals exactly).
- Multiple payers:
  - New field `payerContributions?: {participantId, amountMinor}[]`, in original-currency minor units, summing to
    `originalAmountMinor`.
  - Convert them to the group currency with the same largest-remainder rule, so they sum exactly to
    `convertedGroupAmountMinor`.
  - Keep `payerParticipantId` set to the largest contributor. The D1 column, its index, push targeting
    (`worker/src/expenses.ts:89-95`) and the payer filter keep working.
  - Apply the payer join-date rule (`payerError`) to every contributor.
  - Repayments stay single-payer: the Worker rejects contributions on a settlement.
- Places that must change:
  - `allocate.ts`, `settle.ts`, `expenseCommands.ts` (parse and check).
  - `entryForm.ts` and `SplitSheet.tsx` (UI).
  - `history.ts` (diff copy).
  - `exportModel.ts` (CSV columns, an additive change).
  - Web `ExpenseDialog.tsx` and `Group.tsx`.
  - Worker `expenses.ts` and `approvals.ts` (request review of expense changes).
  - `participationBoundary` and `changedAllocations` (they must count contributors and shares).
  - `requestReview.ts`.
- SQLite: no migration (JSON columns). D1: no migration for split modes. An optional `payer_count` column is not
  needed.
- Risk: **high**. This is the accounting core. Section 6 gives the order: fail-closed reader first, writers later.

### F5 Recurring (spec section 8)
- Recommended design: **synced templates with local prompts.**
  - A template is a new group entity, `recurring`, in D1. It goes through the outbox like `category`, can be
    edited by owners and editors, is read-only for viewers, and the Worker authorizes it.
  - Due prompts are computed on each phone from `nextOccurrenceDate` in the group's `accountingTimeZone`.
  - Accepting a prompt goes through the normal create-expense path with a **deterministic `expenseId`**, a hash of
    `(templateId, occurrenceDate)`. If two members both tap Add, the second gets CONFLICT ("Expense exists",
    `worker/src/expenses.ts:139`) instead of a duplicate. Skip and accept advance the template through a revisioned
    update.
- Alternative: templates kept on this phone only. That is smaller (one SQLite table, no Worker change), but other
  members never see them, and two members could each add rent. This needs the owner's decision.
- Notifications: optional local reminders through the existing `expo-notifications`. Use inexact daily triggers
  only and **never `SCHEDULE_EXACT_ALARM`** (Play policy). Lock-screen copy has no amount.
- Size:
  - Worker: a migration `0010_recurring.sql`, `recurring.ts`, feed and `index.ts` changes, tests.
  - App: `db.ts` v8 cache table, `wipe.ts` TABLES, `poller.ts`/`sync.ts`/`repo.ts` entity, a pure
    `domain/recurrence.ts`, and the UI (template sheet and due banner).
  - Web: read and prompt parity.

### F6 Search (spec section 9)
- Today:
  - SQLite `expenses` stores only JSON (`server_json`, `local_json`). The only key is `(group_id, expense_id)`
    (`src/data/db.ts:21-30`).
  - The group screen loads every row of the group (`src/data/repo.ts:528`) because balances need them all anyway.
  - Filtering runs in JS over that array (`ExpenseList.tsx:47`).
- Query plan at the target scale (1,000 expenses per group):
  - The data is already in memory, so a memoized JS filter costs well under a few ms.
  - A SQL search would *add* a second query without removing the full load.
  - LIKE `%q%` cannot use a B-tree index in any case.
  - The participant filter for `AUTO_ELIGIBLE` needs join-date logic (`splitParticipantIds`), which SQL cannot
    express.
- Recommendation:
  - Extend the shared pure `src/domain/expenseFilter.ts`: participant, date range, amount range (minor units),
    currency, receipt, sync pending and needs-attention.
  - Phone and web pick it up together.
  - Add **cross-group** search (the only case where SQL helps) only if asked. Then add migration v8 with virtual
    generated columns over `COALESCE(local_json, server_json)` (`expense_date`, `payer`, `category`, a normalized
    description) and an index on `(group_id, expense_date)`. Measure before adding FTS.
- This differs from the spec's "prefer indexed SQLite" (section 8 decision).

### F7 Merchant memory (spec section 10)
- Exists: merchant key to group, with counts. Preselects at 3 or more uses (`state.ts:14`). Stored in AsyncStorage
  and keyed by uid. `clearShareState()` clears it, called from `SettingsSheet.tsx` and `ShareImportScreen.tsx`.
- Add: `categoryId`, `useCount` and `lastUsedAt` on the same entry, written when a shared expense is added. Store
  the category only when the user kept or chose it (not `AUTO`).
- Confidence tiers: 1 use is weak, 2-3 medium, 4 or more high.
- Precedence in `categoryFor`: an explicit choice beats a local merchant memory, which beats a trip override, which
  beats `classify()`. Check this against `src/domain/categories.ts:2` and `:150`.
- Stays local and uses the same storage. Optionally move it to a SQLite `merchant_prefs` table. If moved, add it to
  `wipe.ts` TABLES.
- No Worker, web or native change.
- Privacy: neither AsyncStorage nor SQLite is encrypted, which matches the existing posture. Only the normalized
  merchant key is stored, never raw text.

### F8 Settlement reminders (spec section 11)
- V1 (recommended): a **"Remind" action on each suggested transfer row**.
  - It uses `Share.share` with a localized message ("Hi {name}, MoniSplit shows you owe {payee} {amount} for
    {group}").
  - It never sends anything automatically and needs no server.
  - Files: `dashboardModel.ts` (TransferRow), `Dashboard.tsx`, `GroupScreen.tsx`, i18n, and web `Group.tsx`
    (`navigator.share` or copy).
- V2 (optional): an in-app request.
  - New D1 `settlement_requests` table, commands `v2CreateSettlementRequest` and `v2CancelSettlementRequest`
    (owner or editor, or the creditor's linked account), a feed entity, rate limits, and a generic push ("A
    settlement request is waiting in MoniSplit", with no amount or name; see `worker/src/expenses.ts:80`).
  - A request never touches balances. It can only link to Record repayment.
  - It changes the Data safety listing and privacy policy, because it is new server-stored financial data.

### F9 Insights (spec section 12)
- Extend the pure `dashboardModel.ts` using `summarize()` output plus the views:
  - top merchants, using `merchantKey()` from `src/share/merchants.ts` on the description
  - the 5 largest expenses
  - average per day over the date span
  - average per active person
  - totals per ISO week
- Exclude settlements. `isSettlement` already does this.
- Calculation is O(n) per group change. Memoize it on the views array. No index is needed.
- Accessibility: the existing `Bars` already render text labels and amounts. Give every row an
  `accessibilityLabel` and keep the summary sentence.
- Group only, never across groups (spec section 12). Web: share the model through `web/src/groups/dashboard.ts`.

### F10 Splitwise import (spec section 13)
- Source: Splitwise's per-group "Export as spreadsheet" CSV. The format below is from public knowledge and **must
  be verified with a real export before coding**.
  - Columns are `Date, Description, Category, Cost, Currency, <one column per person>`.
  - Each person column holds that person's *net* for the row (paid minus share).
  - There is a final total-balance row.
  - Payments appear as rows in the "Payment" category.
- How rows map:
  - A single positive net is a single payer. The payer's share is `cost - net_payer`, and everyone else's share is
    `-net_i`.
  - Equal shares map to `EXPLICIT_EQUAL`. Unequal shares map to `EXACT`, so **F4 Exact is a prerequisite**.
  - Two or more positive nets mean several payers. Skip them, or block them until F4 multiple payers ships.
  - Payment rows map to repayments.
  - Several currencies per group map to `MANUAL` rate entry. The CSV has no rates, so these rows can't be imported
    exactly. Warn and skip them.
- Flow:
  - Pick a file, then parse it on the device with a pure adapter (`src/import/splitwise.ts`).
  - Preview the groups, people and unsupported counts.
  - The user maps CSV names to participants, or creates them.
  - Each expense goes through the normal create path with a deterministic `expenseId`: a hash of
    `(importSessionId?, fingerprint(date, description, cost, nets))`. A re-import then returns CONFLICT instead of
    a duplicate.
- Needs `expo-document-picker` (new dependency, no permissions, uses SAF or UIDocumentPicker).
- Web is a natural first target: an `<input type=file>` and the same pure adapter. Mobile import of 287 expenses
  creates 287 outbox ops, which is fine, but needs throttled sync.

## 4. Section 26 checklist

| Area | Answer |
|---|---|
| Smart parser | Mostly done (3/F1). Remaining: 7 profiles, REFUND/INCOMING kinds, more aliases, device QA. Pure TS. Add fixtures first, then the code. |
| Multi-transaction OCR | Both OCR engines return line boxes. iOS passes them through (`recognizeLayout`). Android drops ML Kit `frame` at `ocrNative.ts:39-40`, a JS-only fix. No consumer uses the boxes yet. Add a pure `rows.ts` clusterer, then the existing `segmentTransactions`. |
| Receipt itemization | Needs F4 `EXACT` first. Model: one expense with an EXACT split computed from item assignments. Storing items on the server is an owner decision. |
| Split types | Today: AUTO_ELIGIBLE and EXPLICIT_EQUAL, equal integer allocation. Adding EXACT, PERCENT and WEIGHTED needs no SQLite or D1 migration (JSON), but **old clients silently mis-read unknown modes** (`allocate.ts:55-64`), so a fail-closed reader release must ship first. |
| Multiple payers | Optional `payerContributions` in original minor units, converted by largest remainder. Keep `payerParticipantId` set to the largest contributor (D1 column, index, push and filter keep working). `settle.ts`, the join-date rule per payer, history, export, web, approvals. No D1 schema change is needed. |
| Recurring | Recommended: synced `recurring` entity (D1 table, outbox, editor+ auth), local due prompts, deterministic occurrence `expenseId` so concurrent accepts dedupe through CONFLICT. Optional inexact local notifications. |
| Search | Group data is already fully loaded in JS for balances, so extend the shared `expenseFilter.ts`. No index is needed at 1k rows. Only for cross-group search: migration v8 with virtual generated columns and an index on `(group_id, expense_date)`. FTS only after profiling. |
| Merchant memory | Extend the existing AsyncStorage merchant map (`state.ts`) with category, count and lastUsedAt. Keyed by uid, capped, cleared by `clearShareState`. Never synced. |
| Settlement requests | V1 is a share-sheet reminder with no data model. V2 adds a D1 table, 2 commands, a feed entity and generic push copy with no amount. Requests never change balances. |
| Insights | Pure `dashboardModel.ts` extension over `summarize()`, memoized, O(n). No index. Text equivalents via the existing Bars labels. |
| Splitwise import | Per-group CSV of net columns (verify the format with a real file). Pure adapter, preview, name mapping, deterministic IDs. Needs EXACT; multi-payer rows are skipped until F4 payers ships. New `expo-document-picker`. Web first is cheapest. |
| Android | F1, F2, F6, F7, F8 V1 and F9: JS only, no new permissions. F2 uses frames already in the bundled ML Kit. F10 adds expo-document-picker (prebuild, no permission). F5 notifications use the existing expo-notifications; avoid exact alarms. |
| iOS | `ios/` is hand-maintained; never prebuild. Vision OCR, the localized extension and the one-tap card are **not verified on a device yet**. That must happen before F2 is called done. F10 document picker needs `pod install` and a rebuild in Xcode. No new Info.plist permission strings. |
| Web | Has no Share or OCR (F1, F2 not applicable). Must reach parity on reading new split modes and payers in the same release as the reader (shared domain code). Filters, insights and reminders are shared through `src/domain` and the dashboard models. Splitwise import is easiest on web. |
| Privacy | F1, F2, F6, F7 and F9 are local only, so collection does not change. F3 item lines, F5 templates and F8 V2 requests would store new financial data on the server: update `PRIVACY_POLICY.md`. **The policy says "On iPhone, text recognition inside shared images is not available yet" (line 39); fix it when iOS Vision ships.** The policy says "no analytics" (line 47), so spec section 19 metrics conflict with it (decision). |
| Play Store | No new permissions in any phase. Data safety changes only if F3 items, F5 or F8 V2 are stored on the server ("Financial info: other"). Do not use `SCHEDULE_EXACT_ALARM`. The document picker is not a storage permission. |
| App Store | Privacy labels change only for new server-stored data. Push copy stays generic. Explain the import feature in the review notes. No new usage strings. |
| Migrations | SQLite is at v7 (`db.ts:144`). `migrate` throws if the DB is newer than the app (:149), so a downgrade fails and migrations are forward-only. **Resolve the open SQLite `prepareAsync` NPE after APK upgrade (memory note) before adding v8.** D1 is at 0009. New split modes and payers need no D1 migration, only Worker validation. F5 and F8 V2 add D1 tables. Old Workers reject new fields (strict `record()`). Old *clients* accept them silently, which is the risk. |
| Tests | Every increment: `npm run typecheck`, `npm run lint`, `npm test`, and `cd worker && npx vitest run` when the Worker changes, `cd web && npx vitest run` when shared code changes. Table-driven parser fixtures (`tests/share/fixtures`). Property tests for allocation (shares sum exactly, deterministic, remainder to lowest ID). A migration test like `tests/data/requestMigration.test.ts`. `scale.test.ts` extended to 20 people and 1k expenses for filters and insights. Device: `docs/DEVICE_QA_CHECKLIST.md` plus Maestro `tests/maestro/smoke.yaml`; Android and iPhone, offline, viewer and revoked users, reset and account switch, app lock. |
| Feature flags | **None exist.** Proposal in section 5. |
| Rollback | No `expo-updates` (owner rule), so a client flag can only change with a new binary unless it is served remotely. Kill switches that matter live in the Worker. Section 5. |

## 5. Feature flags and rollback

- Add `src/config/features.ts`: a typed map of the 11 spec flags.
  - Defaults are compiled in. `app.json` `extra.features` is read with expo-constants, so dev and prod builds can
    differ.
  - A dev-only override in Settings: hidden, `__DEV__` only.
  - Web reads the same module.
- Add a Worker kill switch: `FEATURES` in the `wrangler.toml` vars, served from a small `GET /v1/config`. The app
  caches it in `sync_state`. **This is the only way to switch off a client feature without a store release.** It is
  an owner decision.
- Rules:
  - Flags gate **writers and entry points only**. Readers (allocation of new split modes, display of payers,
    templates) are always on, so a flag that is off never hides or misreads existing data.
  - For shapes the server stores (advanced splits, multiple payers, recurring, requests), the Worker rejects the
    new shape while its flag is off. A buggy client then cannot write data that other clients would misread.
  - Normal expense entry never depends on a flag.
- Rollback per class:
  - Local features (F1, F2, F6, F7, F9, F8 V1): turn off the flag and ship. No data cleanup.
  - Server-stored features: turn off the Worker flag first, which stops new writes. Existing rows stay readable.
    Never delete user expenses as a rollback. A D1 table added by a migration stays (forward-only), unused.
  - Allocation bug after release: the expense docs are the source of truth and balances are computed, so fixing
    the allocator fixes every balance. Ship a reader fix. No data migration.

## 6. Recommended order (small committable increments)

Each line is one commit. Every commit runs typecheck, lint and `npm test`, plus Worker and web vitest when touched.

### Phase 0.5: foundations (do first)
1. `src/config/features.ts` and tests (flag defaults, unknown flag). No behaviour change.
2. **Fail-closed reader.** `allocate.ts`/`settle.ts`/`poller.ts`: an unknown `splitMode` or unknown payer fields
   throws `UNSUPPORTED_SHAPE`. The group shows "Update MoniSplit to see this trip's balances", instead of treating
   the expense as AUTO_ELIGIBLE. Web too. Tests: unknown-mode fixture through `summarize`, poller, export and web
   render. **Ship this before any writer.** It is cheap now while testers are few.
3. (Optional, decision) a client version header plus Worker `GET /v1/config`, with Worker tests.

### Phase 1: Smart Share V2 remainder (all pure TS, no schema)
1. Fixtures first: redacted samples for Kotak, Amazon Pay, Apple Pay, Google Wallet, Uber, DoorDash and Amazon in
   `tests/share/fixtures/bank-messages.json`, expected to fail and listed in `KNOWN_FAILURES`.
   Test: `bankFixtures.test.ts`.
2. Profiles for the above in `src/share/profiles.ts` (and `merchants.ts` ALIASES). Remove the entries from
   `KNOWN_FAILURES`. Test: fixture suite plus `parser.test.ts`.
3. States: add `REFUND` and `INCOMING` to `ShareTransactionKind`, or split the rejection reasons, in
   `src/share/parser.ts`:9 and :50-60. Copy goes in `ShareImportScreen.tsx` near :554 and `src/i18n/resources.json`.
   One-tap stays disabled for any kind. Tests: `parser.test.ts`, `shareScreen.test.tsx`, `i18nCoverage.test.ts`.
4. Small scoring and alias fill-in. `NOT_PAID` in `src/share/amounts.ts:62` already covers balance, limit,
   outstanding, cashback, rewards and points; only "remaining" is missing. The ALIASES table already has DoorDash,
   Swiggy, Zomato, Netflix, Costco and Starbucks; add only what the new fixtures from step 1 show is missing.
   Tests: add the spec's section 4.2 example to `parser.test.ts`.
5. (merged into 4)
6. Gate the one-tap card behind `smartParserV2` (`ShareImportScreen.tsx:560`). Bump `PARSER_VERSION` only if output
   changes. Tests: `shareScreen.test.tsx` with the flag on and off.
7. Device QA (no code): Android APK and iPhone, following `docs/SHARE_TO_MONISPLIT_TESTING.md`, covering one-tap,
   alternative chips, several-expenses, and iOS Vision. Record the results in `BUILD_STATUS.md`.

### Later phases (short)
- **P2 multi-scan:**
  - Android `recognizeLayout` in `ocrNative.ts`.
  - Pure `src/share/rows.ts` with fixture tests.
  - `segment.ts` takes rows, and the cap goes to 20.
  - Wire the screen to the flag.
- **P3:**
  - Filters in `expenseFilter.ts` and the UI on phone and web.
  - Merchant to category memory in `state.ts` and `categoryFor` precedence.
- **P4 recurring:**
  - Pure `domain/recurrence.ts`.
  - D1 `0010` plus a Worker entity and tests.
  - App cache v8, `wipe.ts`, sync.
  - Due banner and sheet.
  - Optional local notifications.
- **P5 splits:**
  - Pure allocator for EXACT, PERCENT and WEIGHTED, with property tests.
  - Parse and check in `expenseCommands.ts`, plus Worker tests behind the server flag.
  - `SplitSheet`/`entryForm` UI.
  - Web dialog.
  - Export, history, approvals.
- **P6 payers:** the same layering as P5.
- **P7 itemization:** `receiptItems.ts` parser, then the assignment UI that outputs EXACT.
- **P8:** Remind via the share sheet, then (if approved) the V2 request table.
- **P9 insights:** model, then UI and accessibility.
- **P10 Splitwise:**
  - Verify a real export.
  - Pure adapter with fixtures.
  - Web preview and import.
  - Mobile import with expo-document-picker.

## 7. Already exists: do not rebuild
- Amount scoring and alternatives (`amounts.ts`). Merchant normalization (`merchants.ts`). Profiles
  (`profiles.ts`).
- Transaction kinds and rejections (`parser.ts`). Tiered duplicates (`duplicate.ts`). One-tap card
  (`ShareImportScreen.tsx:560`).
- Text-based multi-transaction split and list (`segment.ts`, `MultiShareList.tsx`). Receipt totals (`receipt.ts`).
- iOS Vision with geometry (`MoniSplitShareModule.swift`).
- Merchant to group memory (`state.ts`). Text, category and payer filters (`expenseFilter.ts`).
- Category and day breakdowns (`dashboardModel.ts`). Repayment record and undo, and transfers (`settle.ts`,
  `GroupScreen.tsx`). Share summary and CSV export (`exportModel.ts`).

## 8. Open decisions for the owner
1. Ship the fail-closed reader (0.5 #2) before any new split or payer writer: yes or no.
2. Remote kill switch through Worker `GET /v1/config`: yes or no. Without it, rollback means a store release.
3. Search: shared in-memory filters (recommended) instead of the spec's "indexed SQLite". Cross-group search in
   scope: yes or no.
4. Recurring: synced templates (recommended) or templates on this phone only.
5. Itemization: store receipt line items on the server, or only the resulting EXACT shares (recommended, less data).
6. "Record as refund": what accounting model, if any (a negative expense, a reversal of a linked expense, or
   unsupported).
7. Spec section 19 metrics: the privacy policy says no analytics. Skip them, keep counters on the phone only, or
   change the policy.
8. Settlement requests: share-sheet only (recommended for V1), or the server-side request with push.
9. Splitwise import: web first, and is adding `expo-document-picker` acceptable.

### Decisions (2026-10-13, delegated to Claude by the owner)
Guiding goal from the owner: the most complete, easy and efficient shared-expense app on the market, without asking
for broad access to personal or financial data.

1. **Yes.** The fail-closed reader ships before any new split or payer type is written.
2. **Yes.** A remote kill switch: Worker `GET /v1/config` returns flag overrides. The app caches the last value and
   only ever turns features *off* from the server (it never turns on code the build did not enable).
3. **In-memory filters**, not indexed SQLite. Per-group search first; cross-group search ("find any expense") on the
   Groups screen afterwards, also in memory.
4. **Synced templates**, with deterministic per-occurrence expense ids so two members accepting the same occurrence
   cannot create a duplicate.
5. **Only the resulting EXACT shares** go to the server. Item lines stay on the phone.
6. **No refund accounting in V1.** Refund shares get accurate copy only; revisit after split modes ship.
7. **No analytics.** The "no analytics" promise in the privacy policy is a selling point. Fix the out-of-date iOS
   OCR line in the policy.
8. **Share-sheet reminders only** for V1 (no server table, no push).
9. **Splitwise import: web first**, then mobile. `expo-document-picker` is acceptable (it opens only the file the
   user picks, with no storage permission).

### Build order (quick everyday wins first, then the big differentiators)
| Step | What | Why now |
|---|---|---|
| A | Merchant → category memory; search + filters (amount range, date range, category, payer) | Used daily; no schema change |
| B | Settle-up reminders through the share sheet | High appeal, no schema change |
| C | Group insights (top merchants, largest expenses, per-person spend) | On `dashboardModel.ts`, no schema change |
| D | Kill switch, then fail-closed reader | Safety net before any accounting change |
| E | Exact / percent / shares splits, then multiple payers | Biggest gap compared with competitors |
| F | Receipt itemization (outputs EXACT shares) | Built on E |
| G | Recurring expenses | Needs D1 + SQLite migration |
| H | Multi-transaction screenshot | Needs device OCR testing |
| I | Splitwise import (web, then mobile) | Acquisition |

---

## Progress log

| Date | Increment | Commit | Notes |
|---|---|---|---|
| 2026-10-13 | 0.5a Feature flags | 8aa0eca | `src/config/features.ts`; per-build `EXPO_PUBLIC_FEATURES` override. Only `smartParserV2` on. |
| 2026-10-13 | 4 Multi-amount scoring | a35e74f | Amounts scored per line (spec 4.2 example used to return no amount); `remaining` down-ranked. |
| 2026-10-13 | 3 Rejection states | 7ae86e4 | REFUND / INCOMING / CARD_PAYMENT split from REVERSAL / NON_EXPENSE with en/hi/te copy. hi/te strings need a native-speaker check. "Record as refund" not built (decision 6). |
| 2026-10-13 | 5 One-tap behind flag | a63a70d | Flag off falls back to the normal review. |
| 2026-10-13 | A Merchant → category memory | (none) | Already exists: per-trip `categoryOverride` "remembered choices", synced, used by share. Not rebuilt. |
| 2026-10-13 | A Search + filters | 4288374 | Amount search; With / When / Show filters on phone and web (`expenseFilter.ts`). Not yet: cross-group search; amount/currency range (amount search covers it). |
| 2026-10-13 | B Settle-up reminders | (this commit) | "Remind" on each Who pays whom row (phone: `Share.share`; web: `navigator.share`, else clipboard). Hidden on your own debts and in the sample group; viewers can send one. Nothing sent by MoniSplit, no schema change. New hi/te strings need a native-speaker check. |
| 2026-10-13 | C Group insights | (this commit) | Pure `src/domain/insights.ts` shared by phone and web: "Highlights" with average per day (first to last expense) and per active person, places spent at 2+ times (by `merchantKey`), 5 biggest expenses. Repayments and deleted expenses left out. Not built: weekly totals ("Spending by day" already covers it). Per-person spend already exists as Paid / Share / Balance. New hi/te strings need a native-speaker check. |
| 2026-10-13 | D Kill switch | (this commit) | Worker `GET /v1/config` serves `FEATURES_OFF` (wrangler var, comma list, public, cached 5 min). Phone and web apply the cached list before the first screen, then refresh (`src/config/killSwitch.ts`). Server can only turn a flag off; unknown names ignored. Cached in AsyncStorage / localStorage instead of `sync_state`, so a sign-out wipe does not drop a switch-off. Takes effect on screens rendered after the fetch. Also: web vitest now run for B/C; the reminder strings copied into `webResources.json` were removed (web falls back to the app catalog). |
| 2026-10-13 | D Fail-closed reader | (this commit) | `isSupportedShape` / `UNSUPPORTED_SHAPE` in `allocate.ts`: an unknown `splitMode`, or a non-null `splitShares` / `payerContributions`, is refused by `splitParticipantIds` and `summarize` (repayments too). Phone: "Update MoniSplit to see this group's balances" with the expense list still shown; the expense sheet hides Edit and the Split line (Delete stays). Web: "Reload the page…" and no Edit button. Export says why. Join preview already returned nothing on error. A web fixture used a non-existent `ALL_PARTICIPANTS` mode that the old reader silently read as equal; fixed. Not covered: the list's "· some people" hint and the With filter treat an unknown mode as everyone (display only, no money). **Writers for new shapes must name these two fields, or extend `NEWER_FIELDS`.** |

| 2026-10-13 | E1 Share-split reader | (this commit) | `allocate.ts` reads `EXACT` (original minor units, must sum to `originalAmountMinor`), `PERCENT` (decimal strings, exactly 100, BigInt-scaled) and `WEIGHTED` (whole numbers) from `splitShares`. One largest-remainder allocator for every mode: equal weights reproduce the old rule exactly. Zero shares are left out of the split; bad sums, repeats or wrong value types throw `BAD_SHARES`. `payerContributions` is still refused. Repayments must stay `EXPLICIT_EQUAL`. New `isEditableShape`: the phone sheet and web hide Edit for share modes, so the equal-only form can't overwrite them. **No writer yet:** `expenseCommands.ts` `SPLIT_MODES` and the Worker still accept only the two equal modes. Display gaps for share modes (fixed in the UI step): the list's "· some people" hint, the With filter, and the history split label read them as everyone; `expenseTransport.ts` / web `mutations.ts` don't pass `splitShares` yet. |

| 2026-10-13 | E2 Share-split contract | (this commit) | `parseExpenseFields` accepts `splitShares` for EXACT / PERCENT / WEIGHTED. They are canonical: sorted, zero shares dropped, percents with no leading or trailing zeros and at most 8 decimals, weights up to 1,000,000. Any share problem is reported as field `splitShares`. `checkExpenseInGroup` lets allocation prove the sum and refuses shares for anyone who has left. Repayments stay EXPLICIT_EQUAL. **Worker gate:** new var `FEATURES_ON` (empty in `wrangler.toml`). Share modes are refused with `INVALID_ARGUMENT` unless it names `advancedSplits` and `FEATURES_OFF` doesn't. The same gate covers create, update and the approval request (`requestExpenseChange`). Phone and web transports pass `splitShares` only with a share mode. History counts a change of shares as a split change and labels it by name. CSV export lists "A: 3.00" per person. The With filter uses `namedInSplit`. Reviewers see amounts through the existing per-person effects. Still to do in E3: the list's "· some people" hint, and a split label with amounts on the sheet and in history. |

| 2026-10-13 | E3a Split UI (phone) | (this commit) | `SplitSheet` adds "By amount / By percentage / By shares" behind the `advancedSplits` client flag (shown anyway when editing a split already saved that way). Pure `shareSplit.ts` turns typed values into the canonical `splitShares` (exact minor units, percents as BigInt at 8 places); a live "₹150.00 is still to be split" line; `validateEntry` reports unreadable values, wrong sums and empty splits as `split` errors and runs the join-date check on anyone with a non-zero share. Shares start at 1 each; amounts and percentages start blank. The phone sheet now edits every supported shape (`isSupportedShape`); `isEditableShape` is left for the web dialog. Labels: `splitLabelOf` ("Asha ₹300.00, Balu ₹150.00" / "60%" / "2 shares") on the form row, the expense sheet and history; list hints " · by amount / percentage / shares". New hi/te strings need a native-speaker check. |

| 2026-10-13 | E3b Split UI (web) | (this commit) | `ExpenseDialog`: with `advancedSplits` on (or when editing a share split) a "Split between" select offers everyone / some people / by amount / by percentage / by shares, one input per active person and a live remainder; it reuses `shareSplit.ts` and `validateEntry`. The web list now offers Edit for every supported shape; `isEditableShape` is removed. `vite.config.ts` defines `process.env.EXPO_PUBLIC_FEATURES` so the web build takes the same per-build flag list as the app (it was always empty before). |

| 2026-10-13 | E4a Multi-payer reader | (this commit) | `payerContributions` (`{participantId, amountMinor}[]`, original minor units summing to `originalAmountMinor`) is removed from `NEWER_FIELDS` and read by `paidAmounts`: converted to the group currency by the same largest-remainder rule as shares (now one `largestRemainder` helper), zero contributions left out. Repeats, bad sums, non-integers, or a `payerParticipantId` that is not a non-zero contributor throw `BAD_PAYERS`; unknown people `UNKNOWN_PAYER`. `summarize` credits every payer; a repayment with `payerContributions` throws. `payerError` and `participationBoundary` cover every contributor (`payerIds`). New `isEditableShape` hides Edit on the phone sheet and web list for multi-payer expenses, since both forms keep one payer. **No writer yet:** `expenseCommands.ts` whitelist and the Worker refuse the field. Display gaps (fixed in the UI step): list, sheet, history and CSV name only `payerParticipantId`; the Paid by / With filters, Worker `approvals.ts` (involved people, `paymentTerms`) and `requestReview.ts` see one payer. |

| 2026-10-13 | E4b Multi-payer contract | (this commit) | `parseExpenseFields` accepts `payerContributions` in canonical form only: sorted, zero amounts dropped, at least two payers left (one payer = field absent), `payerParticipantId` the largest contributor (ties to the lowest ID). Any problem is field `payerContributions`. `checkExpenseInGroup` proves the sum through `paidAmounts`, runs the join/leave rule on every payer, and refuses contributions on a repayment. **Worker gate:** same as share modes, refused unless `FEATURES_ON` names `advancedSplits` (create, update, change request). Phone and web transports drop a `null` value. Approvals: `expenseAffected` and `participantImpact` count every payer as affected (so all of them vote); a multi-payer expense's binding shape adds `'|', ...payers` (one-payer shapes unchanged). Adding the field to `EXPENSE_FIELDS` changes the binding hash, so an expense request still pending at deploy turns stale and must be asked again. Review snapshots carry `payers` (group-currency amounts) and show "Paid by: Asha ₹600.00, Balu ₹400.00"; history counts a change of contributions as a payer change. Not changed: push "an expense you paid was changed" still goes to `payerParticipantId` only. |

| 2026-10-13 | E4c Multi-payer UI (phone) | (this commit) | "Who paid" gains a **Several people** chip (behind `advancedSplits`; shown anyway when editing an expense already paid that way) opening `PayerSheet`: one amount per person in the paid currency, the chosen payer prefilled with the whole amount, a live "₹100.00 is still to be paid by someone." line. `EntryState.payerTexts`; `payersOf` (entryForm.ts) writes canonical `payerContributions` and makes the largest payer (ties to the lowest id) `payerParticipantId`; one non-zero payer is saved as a plain single payer. Errors are `payer` errors (`BAD_AMOUNTS`, `PAYERS_SUM`, `MISSING`); the join-date rule runs on every payer. Edits replace the whole doc on phone and Worker, so going back to one payer clears the contributions. The phone sheet no longer uses `isEditableShape` (web still does). Display: `payerLabelOf` ("Asha ₹400.00, Balu ₹600.00") on the form, sheet and history ("paid by", "Paid by: … → …"); list rows "Asha and Balu paid"; Paid by / With filters use `payerIds` (shared with web); Paid by chips list every payer; CSV payer column lists "Asha: 400.00; Balu: 600.00" in the group currency. Last-payer memory keeps the largest payer. New hi/te strings need a native-speaker check. Not verified on a device. |

| 2026-10-13 | E4d Multi-payer UI (web) | (this commit) | `ExpenseDialog` "Paid by" select gains **Several people** (behind `advancedSplits`, or when the expense was already paid that way): one "A paid (INR)" box per active person, the chosen payer prefilled with the whole amount, the live remainder from `payerRemainderText`; it saves through the same `validateEntry` / `payersOf` as the phone. Choosing one person again drops the payments. `isEditableShape` removed: both forms now edit every supported shape. Web list rows name every payer (main payer first). The web CSV already used the shared `exportModel.ts`. New hi/te string needs a native-speaker check. Not run in a real browser. |

**Feature E (split modes + multiple payers) is code-complete behind `advancedSplits`.** Owner steps before turning it on: build app and web with `EXPO_PUBLIC_FEATURES=advancedSplits` for testers, then set `FEATURES_ON = "advancedSplits"` in the Worker once the E1/E4a reader builds are with testers (decision 1). Update the help text (`src/help/content.ts`, still says splits are equal) when the flag goes on by default. Known gap: push "an expense you paid was changed" still goes to `payerParticipantId` only.

| 2026-10-13 | F1 Itemize calculator | (this commit) | Pure `src/domain/itemize.ts` (`itemizeShares`): items with weighted assignees (1 each = equal) plus TAX / SERVICE / TIP (positive) and DISCOUNT (negative), each PROPORTIONAL to item subtotals, EQUAL among people with items, or CUSTOM per person. Returns canonical EXACT `splitShares` and the total. Rounds once: every share is an exact fraction over one common denominator, then the shared `largestRemainder` (now exported from `allocate.ts`) rounds the whole total, so shares sum exactly and each is within one unit. Errors: `NO_ITEMS`, `BAD_ITEM`, `UNASSIGNED`, `BAD_EXTRA`, `ZERO_ITEMS`, `NEGATIVE_SHARE`. No schema, server or UI change; nothing calls it yet. |

| 2026-10-13 | F2 Receipt line parser | (this commit) | Pure `src/share/receiptItems.ts` (`parseReceiptItems(lines, currency)`): items with quantities ("2 x Beer", "Beer x2", "Dosa 2 90.00 180.00" qty × rate checked against the amount), subtotal, TAX (tax/VAT/GST/CGST/SGST/cess…), SERVICE (service charge), TIP, DISCOUNT (stored negative), the total (`totalLine`, now exported from `receipt.ts`) and the merchant. A line counts only if it ends in a price with the currency's decimals, so table numbers, dates and IDs are skipped; payment lines after the total are ignored. `mismatchMinor` (total − items − extras) and `subtotalMismatchMinor` drive the "Receipt totals don't match" warning. `mergeLayoutRows` joins iOS Vision pieces on one visual row. Not handled: round-off lines (skipped, so they show as a mismatch), Android ML Kit reading names and prices as separate columns (no layout there), comma-decimal receipts. No UI yet. |

| 2026-10-13 | F3 Split by item (phone) | (this commit) | `SplitSheet` gains **By item** (behind `advancedSplits` only) showing `ItemizePanel`: one row per item (name, price, Everyone / person chips), Add / Remove item, then Tax, Service charge, Tip, Discount each "By what each had" (default) or "Equally"; live "Total ₹…" and per-row errors. "Read items from the receipt photo" appears when a photo was attached in this form and on-device OCR exists: `recognizeImageText` takes an optional `layoutRows` (iOS uses `mergeLayoutRows`), then F2 fills the rows unassigned and keeps the printed total for the "Receipt totals don't match" warning (shown, not blocking). Pure `itemizeForm.ts` (`computeDraft`, `draftFromReceipt`) feeds F1; Done sets `amountText` to the total and saves an ordinary EXACT split. The rows live in `EntryState.itemDraft` while the form is open (reopening the sheet shows them) and are never saved: an expense opened later shows "By amount". "Everyone" = people who joined by the expense date. 25 new hi/te strings need a native-speaker check. Not verified on a device; OCR on a photo attached in the form not yet tried on iOS or Android. Not built: per-item custom shares (the F1 calculator supports weights), custom tip per person, starting from the share screen's receipt image. |

| 2026-10-13 | F4 Split by item (web) | (this commit) | `ExpenseDialog` "Split between" gains **By item** (behind `advancedSplits` only) showing `ItemizeFields`: per item a name, price, an Everyone checkbox or one per person, Remove item; Add item; Tax / Service charge / Tip / Discount each with "By what each had" or "Equally"; live "Total ₹…". Same pure `itemizeForm.ts` as the phone (`itemizeErrorText` and `EXTRA_LABEL` moved there from `ItemizePanel.tsx` so the web can share them). The amount box becomes read-only and shows the item total; Save recomputes the draft for the current date and currency and refuses with the item error (for example "Pick who had Pizza.") until it is valid, then saves an ordinary EXACT split. Item rows live only in `form.itemDraft`; picking another split clears them. Manual rows only (no OCR on the web, so no "totals don't match" check). 3 new web strings in `webResources.json` need a native-speaker check. Not run in a real browser.

**Feature F (receipt itemization) is code-complete behind `advancedSplits`.**

**G plan** (decision 4, synced templates; design and file map in `docs/RECURRING_PLAN.md`): G1 pure recurrence → G2 Worker `recurring` entity (D1 0010, feed, auth) → G3 phone SQLite v8 + sync → G4 phone UI (template sheet, due banner) → G5 web. Owner, 2026-10-13: the app is still in testing, so SQLite v8 ships without waiting for the open `prepareAsync` NPE.

| 2026-10-13 | G1 Recurrence rules | (this commit) | Pure `src/domain/recurrence.ts`: `WEEKLY` / `MONTHLY` / `YEARLY` every 1–12, a start date and an optional end date (`isRule`). Occurrence n is counted from the start date (`occurrenceAt`), so the 31st falls on the last day of shorter months and Feb 29 on Feb 28 in other years. `nextAfter` (null once ended), `isOccurrence` (for the Worker to check a template's next date), `dueOccurrences(rule, doneThrough, today, added)`: schedule dates after `doneThrough` (moved only by Skip) up to today, leaving out occurrences whose expense already exists, capped at `MAX_DUE` = 12, so adding an occurrence never writes the template. `occurrenceExpenseId(templateId, date)` = `<templateId>-<YYYYMMDD>`: 45 characters for a UUID, so the template id must be at most 55. Nothing calls it yet. |
| 2026-10-13 | G2 Recurring contract (Worker) | (this commit) | Shared `src/domain/recurringCommands.ts`: `parseRecurringFields` (strict, `RECURRING_FIELDS`; equal split modes only in V1 since amounts can change; `recurringId` at most 55; `isRule` must hold), `parseCreateRecurring`, `parseUpdateRecurring` (the whole template again for edit / Skip / Stop, or `archive: true`), `recurringPeopleProblem`. `RecurringDoc` and `RECURRING_CREATED` / `CHANGED` / `ARCHIVED` audit types in `schema.ts`. Worker: D1 `0010_recurring.sql`, `worker/src/recurring.ts` (`v2CreateRecurring` / `v2UpdateRecurring`, owner/editor, revision lock, CONFLICT with `server`, archived templates refuse edits, at most `MAX_RECURRING` = 50 live per group; payer, named people and category must exist in the group), feed entity `recurring`. **Gate:** refused unless `FEATURES_ON` names `recurringExpenses` (the existing client flag name). Tests include two members adding the same occurrence id: one expense, the other CONFLICT. No client reads or writes it yet; old phones and web ignore the unknown feed type.
| 2026-10-13 | G3 Recurring on the phone (data) | (this commit) | SQLite v8: `recurring` (server copy, revisions never regress) + `recurring_local` (per-account overlay), in wipe and "Remove from this phone". `src/data/recurringStore.ts`; repo `addRecurring`, `updateRecurring` (whole template for edit / Skip / Stop, or `archive: true`), `listRecurring` (live templates with `due` dates in the group's time zone; an occurrence whose expense id is on the phone, deleted too, is not due; a refused Remove stays listed until discarded), `upsertServerRecurring`; retry rebase and Use latest. Local checks mirror the Worker (parse, people, active category, duplicate, `MAX_RECURRING`). Outbox → `v2CreateRecurring` / `v2UpdateRecurring`; a queued template change does not hold up later expenses in the group. Poller and AppData store the `recurring` feed type. No UI yet; nothing is gated on the phone because only a Worker with `recurringExpenses` on sends templates. Verified: `tests/data/recurring.test.ts` (5), full jest 831, tsc, lint. Not run: device upgrade from v7. |
| 2026-10-13 | G4 Recurring on the phone (UI) | (this commit) | Behind client flag `recurringExpenses` (off by default; not the sample). Group screen: a "N recurring expenses due" banner for owners and editors (**Review**), and **Recurring expenses** in More. `src/features/recurring/`: `RecurringSheet` (each template with amount, schedule and next date, sync status, Try again / Discard; each due date with **Add** and **Skip**; **Edit**, **Stop** (ends today, only once started), **Remove** (archive) with confirmation; viewers read only), `TemplateSheet` (the add-expense fields in a new `equalOnly` mode of `ExpenseForm`/`SplitSheet`: one payer, equal split, group currency, no photo; date = first date; Weekly/Monthly/Yearly and every 1–12), pure `recurringModel.ts`. **Add** opens the normal `EntryCard` prefilled for that date with the new `expenseId` prop = `occurrenceExpenseId`, so it goes through every expense check. hi/te strings are my translations, unreviewed. Verified: `tests/ui/recurring.test.tsx` (5), full jest 836, tsc, lint. Not verified: a device or simulator run, a foreign-currency template made elsewhere (its form asks for a rate). Not done: "Repeat this expense" from an expense, end date when creating (Stop covers it), local notifications (optional per plan). |

Owner steps still pending from E3: Build the app and web with `EXPO_PUBLIC_FEATURES=advancedSplits` for testers, and set `FEATURES_ON = "advancedSplits"` in the Worker only once the E1 reader build is with testers (decision 1); both are owner steps. Help text (`src/help/content.ts`) still says splits are equal; update it when the flag goes on by default. Then E4: multiple payers (`payerContributions`, remove it from `NEWER_FIELDS` in the same change as its reader).

Still open in Phase 1: increments 1–2 (new provider profiles) need real redacted messages; increment 6 is device QA.
Blocked on owner decisions 1–9 above before Phase 2+ (0.5b fail-closed reader first if split/payer work is approved).
