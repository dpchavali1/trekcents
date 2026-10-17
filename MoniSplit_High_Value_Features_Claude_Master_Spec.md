# MoniSplit — High-Value User Features Roadmap
## Claude Coding Master Specification

**Version:** 1.0  
**Date:** 2026-10-13  
**Repository:** `dpchavali1/trekcents`  
**Baseline reviewed:** current `main` at commit `fedaf973600a21886ebfc950f94c25fe102e083a`  
**Product:** MoniSplit  
**Primary goal:** Add the highest-value features users expect from a modern shared-expense app while preserving MoniSplit's simplicity, privacy-first architecture, local durability, and existing security model.

---

# 0. Instructions to Claude

This document is a product + engineering roadmap, not permission to implement everything in one large change.

Before modifying code:

1. Pull and inspect the latest `main`.
2. Read `trekcents/AGENTS.md`.
3. Re-check what already exists before implementing any item in this document.
4. Preserve the existing Expo Router/CNG architecture, package/bundle identifiers, SQLite local-first model, outbox/idempotency, Cloudflare Worker backend, exact-money rules, participant join-date rules, owner/editor/viewer authorization, app lock, receipt sanitization, i18n, and Share-to-MoniSplit privacy boundaries.
5. Do not create a second accounting engine.
6. Do not weaken server authorization because a feature has a convenient UI.
7. Do not silently auto-create expenses from OCR, imports, reminders, recurring templates, or external data.
8. Do not add bank credentials, SMS reading, notification reading, broad storage access, contacts, or location access unless separately approved.
9. Do not use cloud AI/OCR for private financial content unless separately approved with a new privacy/compliance design.
10. Test Android, iOS, offline behavior, role restrictions, reset/account switching, and large-group behavior where relevant.

Start with **Phase 0 audit only**. Produce a gap analysis and recommended implementation order, then stop for approval.

---

# 1. Current product baseline

The latest reviewed code already includes:

- Android and iOS shared-content flows
- Android local OCR for shared images/screenshots
- secure iOS Share Extension + App Group handoff
- local transaction parsing
- raw-share privacy controls
- image sanitization and EXIF stripping
- duplicate warnings
- group picker
- viewer/revoked group protections
- manual foreign-currency rate handling
- exact-money arithmetic
- local SQLite durability
- outbox sync/idempotency
- app lock
- receipt storage/upload
- categories
- settlement calculations
- role-aware collaboration
- English/Hindi/Telugu app localization
- Cloudflare-backed mobile/web architecture.

Do not rebuild features that already exist.

---

# 2. Product strategy

MoniSplit should not become a bloated copy of Splitwise.

The product should optimize for:

> **Fastest path from real-world payment to a correct shared expense.**

The ideal loop:

```text
Pay something
   ↓
Share / scan / import
   ↓
MoniSplit understands as much as possible
   ↓
User verifies
   ↓
Expense is added safely
   ↓
Group stays balanced
```

---

# 3. Priority overview

| Priority | Feature | User value | Complexity |
|---|---|---:|---:|
| P1 | Smarter Share / transaction understanding | Very high | Medium |
| P2 | Multi-transaction screenshot import | Very high | High |
| P3 | Receipt itemization | Very high | High |
| P4 | Flexible split modes + multiple payers | Very high | High |
| P5 | Recurring expenses | High | Medium |
| P6 | Search + advanced filters | High | Medium |
| P7 | Smart merchant/category/group memory | High | Medium |
| P8 | Settlement reminders / payment requests | High | Medium |
| P9 | Spending insights | Medium-high | Medium |
| P10 | Splitwise import | High for acquisition | Medium-high |

Do not implement all ten in one release.

---

# 4. Feature 1 — Smarter Share / transaction understanding

## Goal

Make Share to MoniSplit more accurate and faster than manual entry.

## Existing baseline

Current code already extracts:
- amount
- currency
- merchant
- date
- transaction state
- duplicate hints

and already flags/rejects:
- OTP
- reversed/refunded transactions
- failed/declined transactions
- incoming credits.

## 4.1 Provider-aware parser profiles

Add deterministic local parser profiles for common financial/payment formats.

Suggested US sources:
- Chase
- Citi
- Capital One
- American Express
- Bank of America
- Wells Fargo
- Apple Pay
- Google Wallet
- Uber
- DoorDash
- Amazon

Suggested India sources:
- HDFC
- ICICI
- SBI
- Axis
- Kotak
- PhonePe
- Google Pay
- Paytm
- Amazon Pay
- BHIM

Possible interface:

```ts
interface TransactionParserProfile {
  id: string;
  matches(text: string): number;
  parse(text: string): ParsedTransactionCandidate;
}
```

Pipeline:

```text
provider profile
   ↓
generic deterministic parser
   ↓
manual review fallback
```

No network call is required.

## 4.2 Multiple-amount scoring

Messages/screenshots may contain multiple values:

```text
Purchase $42.18
Available balance $4,812.77
Rewards earned $0.84
```

Score amount candidates by nearby context.

Boost:
- spent
- paid
- charged
- purchase
- payment
- transaction amount
- total
- amount paid
- debit

Down-rank:
- available balance
- balance
- credit limit
- cashback
- rewards
- points
- remaining
- outstanding

Do not simply use the first monetary amount.

## 4.3 Transaction states

Extend candidate state:

```ts
type TransactionState =
  | 'COMPLETED'
  | 'PENDING'
  | 'FAILED'
  | 'REVERSED'
  | 'REFUND'
  | 'INCOMING'
  | 'TRANSFER'
  | 'ATM_WITHDRAWAL'
  | 'CARD_PAYMENT'
  | 'FEE'
  | 'UNKNOWN';
```

Behavior:

**PENDING**
> Pending transaction — review before adding.

**REFUND**
Offer:
> Record as refund

**ATM withdrawal**
Do not assume withdrawal itself is the expense.

**Card bill payment**
Do not suggest as purchase.

## 4.4 Merchant normalization

Normalize ugly bank descriptors.

Examples:

```text
UBER *TRIP HELP.UBER.COM → Uber
AMZN Mktp US*AB12C3 → Amazon
SQ *JOES COFFEE #3291 CHICAGO IL → Joe's Coffee
```

Keep transformations deterministic and local.

## 4.5 High-confidence one-tap review

For HIGH-confidence candidates:

```text
$31.44 · Royal Tea One
Chicago Trip
Food
Paid by You
Split with Everyone

[ Add expense ]
[ Edit ]
```

Never auto-add.

---

# 5. Feature 2 — Multi-transaction screenshot import

## Goal

Turn one screenshot with several transactions into selectable candidates.

Example:

```text
Oct 12   Uber           $22.18
Oct 12   Starbucks       $8.40
Oct 11   Costco         $61.20
Oct 11   Netflix        $17.99
```

UI:

```text
4 possible transactions found

☑ Uber        $22.18
☐ Starbucks    $8.40
☑ Costco      $61.20
☐ Netflix     $17.99

[ Continue with 2 ]
```

## 5.1 Pipeline

```text
sanitized image
  ↓
local OCR
  ↓
line geometry / OCR blocks
  ↓
transaction-row grouping
  ↓
amount/date/merchant extraction
  ↓
confidence scoring
  ↓
user selection
```

Do not parse the entire OCR output as one transaction.

## 5.2 Candidate model

```ts
interface MultiTransactionCandidate {
  candidateId: string;
  amountMinor?: number;
  currencyCode?: string;
  merchant?: string;
  date?: string;
  confidence: number;
  selected: boolean;
}
```

Suggested maximum initial candidate count: **20**.

## 5.3 Save flow

```text
Choose group once
  ↓
Review selected candidates
  ↓
Add each through normal expense command/outbox
```

One idempotent operation per expense.

Do not create a bypassing bulk server mutation unless separately approved.

---

# 6. Feature 3 — Receipt itemization

## Goal

Let users share/scan a restaurant or store receipt and assign items to people.

Example:

```text
Pizza       $18
Pasta       $16
Beer         $8
Dessert      $7
Tax        $4.20
Tip          $10
Total      $63.20
```

Assignments:

```text
Pizza → Ravi, Siva
Pasta → Ravi
Beer → Siva
Dessert → Priya
```

## 6.1 Parse

Detect:
- merchant
- date
- line items
- quantities
- item prices
- subtotal
- tax
- service charge
- tip
- total

Validation:

```text
sum(items) + tax + service + tip ≈ receipt total
```

If mismatch:
> Receipt totals don't match. Review the numbers before continuing.

## 6.2 Item assignment

Each item supports:
- one person
- several people
- everyone

If several people share an item, divide it equally unless user chooses custom.

## 6.3 Extra-charge allocation

Offer:

```text
Tax:
○ proportional
○ equal

Tip:
○ proportional
○ equal
○ custom
```

Recommended default:
- tax proportional
- tip proportional

## 6.4 Domain model

Prefer:
```text
one expense + allocation metadata
```

Do not create one fake expense per receipt line unless domain review proves that is the safer model.

This feature requires a dedicated allocation-model review before coding.

---

# 7. Feature 4 — Flexible split modes + multiple payers

## Goal

Support mature split behavior.

Required modes:
- Equal
- Exact amounts
- Percentages
- Shares/weights
- Itemized receipt allocation

Existing `AUTO_ELIGIBLE` and `EXPLICIT_EQUAL` must remain compatible.

## 7.1 Exact split

```text
$100
Siva $50
Ravi $30
Priya $20
```

Validation:
```text
sum exact shares == expense amount
```

## 7.2 Percentage split

```text
Siva 50%
Ravi 30%
Priya 20%
```

Use exact decimal math, never floating point.

Deterministically distribute any minor-unit remainder.

## 7.3 Shares / weights

```text
Siva 2
Ravi 2
Child 1
```

Allocate deterministically from weights.

## 7.4 Multiple payers

Example:

```text
Hotel $500
Siva paid $300
Ravi paid $200
```

Preferred concept:

```ts
payerContributions: [
  { participantId, amountMinor }
]
```

Validation:
```text
sum contributions == expense amount
```

This is a schema/API migration project and should not be treated as a small UI change.

---

# 8. Feature 5 — Recurring expenses

## Goal

Support roommates, households, subscriptions, and regular groups.

Examples:
- rent
- internet
- utilities
- streaming
- club dues
- childcare

## 8.1 Template model

Recurring items are templates, not pre-created expenses.

```ts
interface RecurringExpenseTemplate {
  templateId: string;
  groupId: string;
  description: string;
  amountMinor: number;
  currencyCode: string;
  payerId: string;
  splitDefinition: unknown;
  categoryId: string;
  recurrence: RecurrenceRule;
  nextOccurrenceDate: string;
  enabled: boolean;
}
```

## 8.2 V1 recurrence

- Weekly
- Every 2 weeks
- Monthly
- Yearly

Later:
- custom interval
- last day of month
- weekday rules

## 8.3 Approval

Default behavior:

> Rent is due today — Add $2,000 expense?

Actions:
- Add
- Edit this occurrence
- Skip
- Disable recurring

Do not silently create shared financial entries in the background.

---

# 9. Feature 6 — Search and advanced filters

## Goal

Make large groups easy to navigate.

Search must work offline from SQLite.

Required filters:
- description/merchant
- payer
- participant
- category
- date range
- amount range
- currency
- receipt attached
- sync pending
- needs attention

## 9.1 UX

```text
[ Search expenses ]

Category: Food
Paid by: Siva
Date: Sep 1 – Sep 30
```

## 9.2 Data strategy

Prefer indexed SQLite queries.

Do not load thousands of expenses into JS just to filter.

Candidate indexes:
- expense date
- payer
- category
- normalized description

Only add FTS if profiling shows it is needed.

---

# 10. Feature 7 — Smart merchant/category/group memory

## Goal

Let MoniSplit learn from the user's past choices without building a server-side financial profile.

Examples:

```text
Uber → Transport
Costco → Groceries
Indian Oil → Transport
Starbucks → Food
```

Possible local model:

```ts
interface MerchantPreference {
  uid: string;
  normalizedMerchant: string;
  categoryId?: string;
  recentGroupId?: string;
  lastUsedAt: number;
  useCount: number;
}
```

## Privacy

- local only
- no advertising
- no group sharing
- clear on account reset/switch

## Confidence

Suggested rules:

```text
1 use → weak
2–3 repeated uses → medium
4+ repeated uses → high
```

Still show the suggested group/category before Add.

---

# 11. Feature 8 — Settlement reminders / payment requests

## Goal

Make settling easier after balances are known.

Possible actions:
- Remind
- Share payment request
- Copy message
- Mark paid
- Record repayment

## 11.1 Shareable reminder

Example:

> Hi Ravi — MoniSplit shows you owe Siva $42.50 for Chicago Trip.

Share via OS share sheet:
- WhatsApp
- Messages
- email
- other apps

Never send automatically.

## 11.2 Optional in-app request

```text
Siva requested $42.50 settlement from Ravi
```

A request is informational.

It must not change balances.

Only a recorded repayment changes accounting.

## 11.3 Push

If enabled:

> Ravi requested a settlement for Chicago Trip.

Avoid exposing unnecessary financial detail on the lock screen.

---

# 12. Feature 9 — Spending insights

## Goal

Provide useful group/trip insights without becoming a personal banking tracker.

Useful insights:
- total spent
- category totals
- spend by person
- spend by day/week
- largest expenses
- average per day
- top merchants

Example:

```text
Chicago Trip

Total spent        $2,430
Per person avg       $608
Food                  31%
Hotel                 38%
Transport             19%
Other                 12%

Highest day
Oct 11 · $720
```

Prefer local calculation.

Do not create a global cross-group spending profile unless separately approved.

Charts must have accessible text equivalents.

---

# 13. Feature 10 — Splitwise import

## Goal

Reduce switching friction.

Preferred V1 source:
```text
user-selected CSV/file export
```

Do not ask for Splitwise password.

## 13.1 Preview

```text
Import preview

3 groups
12 people
287 expenses
5 currencies

[ Continue ]
```

Warn about unsupported semantics:

```text
7 expenses use split types MoniSplit cannot represent exactly.
```

Options:
- Skip unsupported
- Convert with explicit warning
- Cancel

Never silently alter accounting.

## 13.2 Idempotency

Use import-session IDs and stable fingerprints to warn against duplicate re-imports.

---

# 14. Features not recommended yet

Do not prioritize before the roadmap above:
- direct bank login
- automatic bank syncing
- SMS reading
- global notification reading
- full email inbox scanning
- crypto settlement
- stored-value wallet
- lending
- direct card processing
- merchant advertising
- broad personal finance profiling

These add more compliance/security burden than near-term user value.

---

# 15. Security rules for every feature

1. **Explicit approval:** no financial mutation without user action.
2. **Exact money:** no JS floating point for money, percentages, FX, or allocations.
3. **Idempotency:** double tap/retry/reconnect/process restart must not duplicate expenses.
4. **Server authorization:** client UI restrictions never replace Worker checks.
5. **Privacy-safe logging:** never log amount, merchant, OCR text, receipt contents, transaction text, or participant financial values.
6. **Attachment safety:** decode, validate, resize, re-encode, strip EXIF, enforce byte limits, private storage.
7. **Account isolation:** account switch/reset clears local account-scoped suggestions, imports, and temporary data.

---

# 16. Performance targets

Baseline target scale:
- 20 participants
- 1,000 expenses/group
- multiple currencies
- multiple receipts

Targets:
- text Share parser: under 300 ms typical
- local search: under 150 ms typical
- OCR: no UI freeze, visible progress, graceful timeout/fallback
- insights: avoid full recomputation on every render

---

# 17. Migration rules

Schema-changing features require:
1. explicit schema version
2. SQLite migration
3. Worker migration
4. backward-compatibility plan
5. old-client compatibility review
6. CSV/export compatibility
7. conflict-resolution review
8. rollback plan

Especially important for:
- multiple payers
- percentage splits
- weighted splits
- receipt itemization

---

# 18. Feature flags

Recommended independent flags:

```text
smartParserV2
multiTransactionScreenshot
receiptItemization
advancedSplits
multiplePayers
recurringExpenses
expenseSearch
merchantMemory
settlementRequests
groupInsights
splitwiseImport
```

A broken experimental feature must be disableable without breaking normal expense entry.

---

# 19. Privacy-safe product metrics

Allowed event concepts:

```text
share_candidate_detected
share_candidate_added
share_candidate_edited
multi_scan_candidates_found
multi_scan_candidate_added
receipt_itemization_started
receipt_itemization_completed
split_mode_used
recurring_prompt_shown
recurring_expense_added
search_used
settlement_reminder_shared
splitwise_import_started
splitwise_import_completed
```

Never attach:
- amount
- merchant
- description
- participant names
- receipt content
- bank/provider text

Useful aggregate metrics:
- time from Share → Add
- percentage accepted without edits
- OCR correction rate
- split-mode usage
- recurring-prompt conversion
- search adoption
- import completion rate

---

# 20. Accessibility

Every feature must support:
- VoiceOver
- TalkBack
- dynamic text
- proper labels
- >=44dp/pt touch targets
- accessible validation/errors
- keyboard navigation where relevant
- textual equivalents for charts

---

# 21. Internationalization

All new UI copy goes through existing MoniSplit i18n.

Current languages:
- English
- Hindi
- Telugu

Do not hardcode feature strings.

Parser-language support may be narrower than app-language support; fail gracefully rather than pretending to understand unsupported formats.

---

# 22. Offline requirements

Should work offline where practical:
- text parsing
- screenshot OCR
- receipt parsing
- expense entry
- recurring prompts from local templates
- search
- merchant memory
- insights
- Splitwise file parsing

Cloud is needed for:
- collaboration sync
- server-authorized changes
- push notifications

Do not block local expense creation because sync is unavailable.

---

# 23. Testing requirements

For each phase:

```text
npm run typecheck
npm run lint
npm test
```

Also add:
- Worker tests if backend changes
- web tests if shared API/domain changes
- migration tests
- physical Android QA
- physical iPhone QA
- offline QA
- role/revocation QA
- account-switch/reset QA
- app-lock QA
- large-group QA

---

# 24. Phased delivery

## Phase 0 — Audit only
Claude reports:
- already implemented
- partially implemented
- missing
- affected domain/schema/API
- SQLite impact
- Worker impact
- web impact
- native impact
- privacy/security impact
- store-policy impact
- migration risks
- recommended order

Stop for approval.

## Phase 1 — Smart Share V2
- provider profiles
- multi-amount scoring
- transaction state model
- merchant normalization
- compact high-confidence review

## Phase 2 — Multi-transaction screenshot
- OCR row clustering
- candidate list
- selection
- normal per-expense save path

## Phase 3 — Search + merchant memory
- indexed local search
- filters
- local preference model

## Phase 4 — Recurring expenses
- template model
- recurrence
- local due prompts
- Add/Edit/Skip

## Phase 5 — Advanced split modes
- exact
- percentage
- weighted

Requires accounting-domain review.

## Phase 6 — Multiple payers
Separate schema/API migration.

## Phase 7 — Receipt itemization
Build after advanced allocation primitives are stable.

## Phase 8 — Settlement reminders
- shareable reminders
- optional in-app request

Requests do not alter balances.

## Phase 9 — Insights
Compact group/trip analytics.

## Phase 10 — Splitwise import
File adapter + preview + explicit validation.

---

# 25. Definition of success

Target outcomes:

```text
Share → Add in under 10 seconds for high-confidence transactions
Screenshot → multiple expenses in one session
Receipt → item assignments without manual arithmetic
Large group → find an expense in seconds
Recurring expense → one-tap confirmation
Splitwise user → import history without re-entering everything
```

Non-negotiable:

> No feature should require broad access to unrelated financial or personal data.

---

# 26. Claude Phase 0 checklist

Claude must answer:

| Area | Required answer |
|---|---|
| Smart parser | current gaps + implementation approach |
| Multi-transaction OCR | current OCR API suitability |
| Receipt itemization | required domain changes |
| Split types | current model vs migration |
| Multiple payers | schema/API implications |
| Recurring expenses | local/server design |
| Search | SQLite indexes/query plan |
| Merchant memory | local-only storage design |
| Settlement requests | data model/push implications |
| Insights | calculation/index strategy |
| Splitwise import | file formats/adapters |
| Android | native/build impact |
| iOS | native/build impact |
| Web | parity implications |
| Privacy | data-collection changes |
| Play Store | declaration/permission impact |
| App Store | privacy/review impact |
| Migrations | backward compatibility |
| Tests | automated + device plan |
| Feature flags | rollout strategy |
| Rollback | disable/recovery plan |

Stop after Phase 0 and wait for approval.

---

# 27. Copy/paste handoff prompt for Claude

> Review the latest `main` branch of `dpchavali1/trekcents` and use `MoniSplit_High_Value_Features_Claude_Master_Spec.md` as the roadmap. Read `trekcents/AGENTS.md` first. Do not implement the entire roadmap yet. Perform **Phase 0 only**: identify which features already exist, which are partial, the exact files/domain models/APIs affected, SQLite/Worker/web/native implications, migrations, security/privacy risks, Play Store/App Store implications, tests, feature flags, rollback plan, and your recommended implementation order. Preserve the existing exact-money rules, SQLite/outbox architecture, Cloudflare Worker authorization, Share-to-MoniSplit privacy boundaries, app lock, participant join-date rules, role model, and CNG build approach. Do not add SMS reading, notification-listener access, bank credential access, cloud OCR/AI, broad storage, location or contacts access. Stop after the audit and wait for approval before writing feature code.

---

# 28. Product direction

> **MoniSplit makes shared expenses almost effortless without asking users to surrender broad access to their financial life.**

The goal is not the longest feature list.

The goal is to make these four actions:

```text
capture
split
find
settle
```

faster, safer, and easier than competing apps.
