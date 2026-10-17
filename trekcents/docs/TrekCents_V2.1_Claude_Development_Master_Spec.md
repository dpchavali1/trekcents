# TREKCENTS V2 — PRODUCT, DESIGN & ENGINEERING MASTER SPECIFICATION

**Claude-ready implementation handoff | Specification version 2.1-review baseline | 8 October 2026**  
**Status:** Development-ready requirements baseline for Phase 0 audit; **NOT** authorization to modify production data, deploy rules, or ship a release.  
**Existing product:** TrekCents Android APK / Expo React Native project.  
**Existing GitHub:** `dpchavali1/trekcents` (application presently under `trekcents/`).  
**Existing Firebase project:** `trekcents` — project existence/configuration is known from the supplied code, but database deployment and production rules were not independently verified.  
**App identity:** TrekCents; Expo slug `trekcents`; Android application ID / iOS bundle ID `com.trekcents.app`. Preserve both IDs.  
**Target:** Android and iOS, using one shared application. Build Android APK for private testing and signed iOS distribution when credentials are available.

> **Instructions to Claude:** This is a contract for upgrading an *existing* app, not a request to invent a different one. **Read the existing repository, inspect `AGENTS.md`, and execute the Phase 0 audit before changing code.** Work in small, reviewed increments. Never delete, recreate, reset, or force-push the repository; never overwrite the live Firebase database or publish permissive rules. Report what was actually tested and what was not.

---

### V2.1 review corrections incorporated

This revision tightens the V2 draft after a second architecture review. It does **not** change the current app. The most important corrections are:

- Firebase JS SDK on React Native supports Firestore **without persistent Firestore cache** and Cloud Storage **without uploads**; therefore durable offline data and receipt uploads must not be designed as if the web SDK provides those capabilities natively.
- Firebase Auth persistence on React Native must be initialized and tested explicitly with React Native persistence (for this repo, `@react-native-async-storage/async-storage` is already present); never assume anonymous identity survives restart without a test.
- Background sync is **best-effort while the app is active**. Pending outbox operations must survive app termination and resume on next launch/connectivity, but V2 must not promise continuous syncing while the OS has suspended/killed the app.
- New Cloud Storage usage and Cloud Functions require the Firebase **Blaze** plan as of 2026. Billing approval is therefore a deployment gate, not an implementation guess.
- Receipt metadata now has an explicit Firestore collection; receipt bytes remain outside Firestore for V2.
- Revoking access prevents future server access but cannot magically retract data a user already viewed/exported. The app must purge its own cache on confirmed revocation and explain that limitation honestly.
- Legacy V1 ownership cannot be inferred securely from an old group code alone. Migration must not silently make the first code-holder the permanent owner.
- Most product choices from the prior “owner approvals” table are now **locked design defaults** so Claude can work without repeatedly asking. Only deployment/billing, production migration timing, and final recovery provider remain explicit owner gates.

## 0. Executive product decision

**Product promise:** *Every shared expense, clearly split — even when people join late or pay in different currencies.*

TrekCents is a straightforward, trustworthy record keeper for trips, apartment sharing, family outings, pilgrimages and group activities. Users can record who paid, decide who shares a cost, see reliable balances, share a readable settlement summary, and collaborate across Android/iOS devices. **It never transfers, holds, lends, or collects money.**

### Selected target direction (locked V2.1 baseline)

1. **Keep TrekCents**, including its package/bundle identifier and Firebase project. “Chalo Split V1.1” is a UX/feature reference, **not** a second production app or a requested rename. A later rebrand is outside V2 unless explicitly requested.
2. **Keep cloud collaboration.** The native app is backed by Firebase with durable offline entry for groups already on the device. The requirement that standalone apps have “no sharing” is **replaced** in this proposed baseline.
3. **Two primary destinations:** Home and Group, with focused sheets/dialogs for tasks. No bottom navigation tabs. Expense entry is at the top of Group; live dashboard and list are below.
4. **Keep simple onboarding.** No mandatory email/password form. Use anonymous Firebase authentication for identity with a clear account-recovery/sign-in path before public launch. Permission to view/edit a group is not conveyed by merely knowing its document ID.
5. **Expense participants are different from app users.** A trip can include “Grandma” or “Driver” who never installs the app; authenticated app users hold real access permissions separately.
6. **Financial calculations are deterministic and explainable.** Local dates, join policies, explicit split overrides, exact minor units, typed exchange rates, and auditable revisions are first-class data.
7. **Offline means genuinely durable.** Entries saved without connectivity remain available after app restart and sync when connection returns, without silent duplicate writes.
8. **AI is optional and deferred.** “Ask Munshi” may be a later feature; it cannot make or alter financial records automatically. No Claude service is required to run the mobile app.
9. **Existing data must survive.** V1 groups, group codes, stored bills, and already-installed app users get a tested migration path before removing any legacy behavior.
10. **No standalone offline web/PWA pack in this milestone.** The source Chalo Split prompt requests one, but the already-shipped product is native Android/iOS. A PWA is a separate future scope, not an Android APK substitute.

### Scope tiers

| Tier | Meaning | Content |
|---|---|---|
| P0 — launch-critical | Must be complete for V2 public release | Two-screen UX, shared groups, identities/access, person join-date rules, partial splits, categories/quick picks, multi-currency, reliable local sync, receipts, edit/delete, settlements, export/share, localization, migration, tests, privacy |
| P1 — after V2 launch | Valuable, does not block initial release | Recording manual settlement confirmations, configurable spending limits, optional filters, richer charts, easy account linking/restore enhancements |
| P2 — later | Explicitly defer | AI Munshi, live FX, payment processing, scanning/OCR, public web/PWA, household budgets, push alerts, public social features |

**Non-goals:** live exchange rates, banking integration, embedded payments, AI-autonomous changes, user-generated public community, removal of historical financial participants, and complicated multi-role enterprise administration.

### Release profiles (avoid a giant-bang rewrite)

| Profile | Purpose | Minimum gate |
|---|---|---|
| **V2 Staging Alpha** | Claude/developer validation only | New schema, exact-money engine, SQLite/outbox, Auth/rules/functions in staging, migration dry-run, no production writes |
| **V2 Private Beta** | Owner/family/friends on signed Android/iOS builds | Secure access/invites, two-device sync, receipt path proven, offline recovery, production migration for opted-in groups, privacy/contact details |
| **V2 Public Release** | Store/public distribution | Account recovery, deletion/export, billing alerts, abuse protection, accessibility/localization review, iOS+Android device QA, final migration/rollback, store disclosures |

Claude must build toward these gates in order. A feature being implemented does **not** imply production deployment is approved.

---

## 1. Existing-code baseline and preservation rules

Current source was reviewed from the user's uploaded TrekCents source ZIP and accessible GitHub tree on 8 October 2026. Its code uses Expo SDK ~57, React Native 0.86.3 and Firebase JS SDK ~13. Core files include `App.js`, `src/screens/{Home,NewGroup,JoinGroup,GroupScreen}.js`, `src/tabs/{AddTab,InsightsTab,ListTab}.js`, `src/{calc,categories,firebase,store,bills}.js`, `firestore.rules`, `app.json`, `eas.json` and three test files.

### Existing behavior to preserve where possible

- Firebase real-time expense subscriptions; create/join by group code.
- Expense amount, date, description, payer, category, optional compressed bill photo.
- Home group list, Insights summaries, spending by category/day, expense list, edit/delete and native sharing.
- ₹/$/€/£ display, Indian lakh grouping, cents/paise arithmetic, dark/light theme and branded assets.
- Android `preview` EAS profile configured for `apk`; iOS identifier already present.
- Earlier Trip Tally local storage keys are recognized as a legacy fallback; preserve this migration behavior until verified safe to retire.

### Known V1 gaps — do not assume implemented

- V1 members are **name strings** saved on one group document; Firestore rules disallow group updates. Adding a late joiner is not present.
- V1 `derive()` divides a group total among all members. It has no per-expense participant allocation or effective join dates.
- V1 categories are seven hard-coded types with keyword matching; hotel can be classified as Food, and custom categories cannot be created.
- V1 quick picks are six fixed descriptions, not four personalized choices.
- V1 shows three bottom tabs; the proposed UI does not.
- V1 currency is a symbol chosen from four options; there is no original-currency/rate model.
- V1 writes bills as base64 strings in Firestore `bills` documents; no dedicated receipt lifecycle or robust atomicity.
- V1's `withTimeout()` is **not** a durable offline queue; it merely stops waiting for a write after a timeout.
- V1 currently allows unauthenticated access to known group-document paths and their child expenses/bills; codes effectively act as bearer secrets.
- V1 privacy policy still needs owner contact details before store publication.

**Migration invariant M-001:** Never break access to existing groups or silently recalculate a historical balance with different membership/currency logic. Preserve a verifiable backup and a reversible read-only legacy view.

---

## 2. User experience and navigation

### 2.1 UX principles

- **Understandable in five seconds:** “Add an expense” and “Who owes whom?” always easy to find.
- **Fast, one-handed entry:** minimum taps; remember the last payer and useful rate preferences within a group.
- **Never confuse pending with saved:** always communicate `Saved on phone`, `Syncing`, `Synced`, `Needs attention` precisely.
- **Explain changes:** when joining dates or explicit participants change balances, preview the consequences.
- **Friendly, not financial jargon:** “Who paid,” “Split with,” “Share from this day,” “Who pays whom.” Avoid “creditor,” “ledger,” “debtor” in consumer UI.
- **No fake confirmation:** show real save/upload status; never report a write as synced before server acknowledgment.
- **Accessibility:** scalable fonts and clear focus states, readable error messages, and large touch targets.

### 2.2 Information architecture

**Only two top-level screens:**

**Home** → Group. Supporting actions are bottom sheets or modals: Create group, Join group, Invite/share, Add person, Currency picker/rate, Pick category, Manage categories, Edit expense, Receipt viewer, Export, Settings/language/account, Confirm destructive action. These are *not* bottom tabs. A lightweight settings sheet is allowed even though the source Chalo Split prompt says “no menus”; it is needed for language and account recovery.

A fresh user sees a clearly identified **Try sample trip** option (local demo, never shared to Firebase), plus New group and Join with code. Demo data is clearly marked and never confused with real expenses. Home/group totals include locally saved pending operations so the UI reflects what the user just entered, but any total affected by unsynced changes carries a clear local/pending status.

### 2.3 Home — reference wireframe (conceptual, not pixel-perfect)

```text
TrekCents                     [EN / HI / TE] [settings]
Split group expenses without the guesswork.

[ + New group ]           [ Join with code ]

Your groups                                    2 groups
┌──────────────────────────────────────────────┐
│ Goa Weekend                        ₹ INR     │
│ 4 people                 Total ₹12,480.50   │
│ Latest: Dinner · Today            [Synced]  │
└──────────────────────────────────────────────┘
┌──────────────────────────────────────────────┐
│ Chicago Flat                      $ USD     │
│ 3 people                    Total $540.00    │
│ Two changes waiting to upload               │
└──────────────────────────────────────────────┘
[ Try sample trip ]
```

Requirements: group cards show name, active accounting participants, their group's own ISO currency and localized total, last activity, sync state, and accessible entry point. **Never sum totals across groups with different currencies.** Long-press must not be the only way to find “Remove from this phone.” Group deletion and leaving a group are distinct actions.

### 2.4 Group — reference wireframe

```text
[Back] Goa Weekend           4 people · INR   [Invite]
                     [Synced] / [2 waiting]
[ + Add person ] [ View people ]

ADD AN EXPENSE
₹ [ 0.00                                  ]
  Paid in another currency ›
What was it for? [______________________]
Or tap one: [Dinner] [Petrol] [Food] [Travel]  [More (10)]
Who paid: [Asha] [Balu] [Chitra] [Dev]
Category: Food & drinks                 [change]
Date: 8 Oct 2026         Split: Everyone [change]
[ Add a bill photo ]
[ + Add expense ]
[Inline validation / sync notice]

OVERVIEW
Total spent ₹8,500       4 people
[ Who pays whom (expand) ]
[ Paid / Share / Balance by person ]
[ Where it went ]    [ Spending by day ]
[ People who joined later ]
[ All expenses (latest first; search/filter later) ]
[ Download CSV ] [ Copy summary for WhatsApp ]
```

The entry card is prominent and always above the dashboard. Dashboard sections are **progressively disclosed**; summary and settlement appear immediately, then charts, late joiners, and expense history. Avoid an extremely long, unstructured page by using collapsible sections and a sticky section jump control if usability testing calls for it; do not reintroduce bottom tabs.

### 2.5 Visual and interaction tokens

| Element | Standard |
|---|---|
| Brand | Keep TrekCents logo/assets; warm paper off-white surface, burnt-orange accent, muted violet secondary only where useful |
| Typography | Default body ~17–18 scalable sp, form ~18 sp, headings ~24–32 sp; support OS font scaling and small devices |
| Touch | Interactive elements at least 44 × 44 dp logical hit target; consider 48 dp on Android |
| Cards | 12–16 dp radius, subtle outline, restrained shadows, whitespace first |
| Status | Text **plus** icon; never color only: Local / Waiting / Synced / Failed |
| Layout | 320 dp minimum supported width without horizontal page scrolling; wrap chips; large-font and landscape checks |
| Themes | Light/dark, automatic setting, sufficient contrast (normal text at least 4.5:1) |
| Validation | Keep Save available; on tap show inline specific error under the offending field and focus first invalid field. Disable only during an active duplicate-prevention state. |
| Confirmation | Native in-app accessible modal/sheet for high-impact actions; no browser `alert`/`confirm`. |
| Receipts | Explain camera/gallery permission at point of use, not on first launch. |

### 2.6 Languages

- Supported V2 UI locales: **English, Hindi (हिन्दी), Telugu (తెలుగు)**. Language picker on Home and in Settings; selection persists locally and updates all UI without losing an in-progress draft.
- Translate labels, empty states, validation, sync banners, share summary templates and accessibility descriptions by keyed resources; no runtime AI translation dependency.
- Preserve user-entered names/descriptions verbatim. Do not machine-translate accounting records.
- Use locale-aware dates, number formatting and fonts; INR uses Indian groupings in `en-IN`, `hi-IN`, `te-IN`. Currency code remains visible wherever symbols collide (USD vs CAD).
- If translations are not yet reviewed by native speakers, mark this as a pre-release task; do not silently launch untranslated labels.

---

## 3. Group creation, membership, access and invites

### 3.1 Create group (TC-GRP-001)

Fields: group name (1–60 chars trimmed), group currency (ISO 4217 picker), optional group description, at least **one accounting participant** (creator can be participant or merely admin); group accounting timezone chosen from device at creation; group accounting start date defaults to current group-local date. Choose `INR` as default in Indian locale and `USD` in US locale, but allow changing it. Currency is immutable once the first expense exists (changing it requires a future explicit conversion workflow, not just changing the label).

Currency picker searches code/name, shows ISO code + example formatted amount, and pins INR/USD/EUR/GBP/AED/SGD to the top. Ship a versioned currency metadata list, not an undocumented assumption that a particular JS runtime exposes ~160 codes.

Creation or joining of *new* cloud groups requires internet and identity. **Existing groups remain usable offline.** The app must explain this distinction clearly.

### 3.2 Two different notions of “member” (TC-GRP-002)

1. **Accounting participant:** stable `participantId`, display name, optional color/avatar initials, `addedAt`, `effectiveFromDate`, participation mode. May have no phone/account. A person renamed later remains the same ID; duplicate display names get differentiating labels.
2. **Authorized app user:** Firebase `uid`, linked to a group as `owner`, `editor`, or `viewer`; permissions enforced by server and Security Rules. An app user *may* claim/link a participant only through an approved flow. The creator is the first owner.

Adding “Driver” as a participant **must not** automatically grant anyone data access. Sharing an invite **must not** automatically change how expense shares are calculated.

### 3.3 Add a participant mid-trip (TC-GRP-003)

Open **+ Add person**. Enter name. Show two plain-language options:

- **Share from joining day onward** (default): ask effective join date (today by default), include same-day expenses; exclude expenses dated earlier, even if added later.
- **Share earlier costs too:** effective participation begins on group's `accountingStartDate`; show *before/after* preview of affected shares and warning before confirmation. Preserve actual `addedAt` for audit.

A participant who joined later has an explicit **Share earlier costs too** action on the People who joined later card. This action updates their effective participation policy and recalculates **automatic** splits, never explicit splits. Require review of proposed balance deltas and audit who made the change.

**Invariant:** A participant cannot be selected as *payer* on an expense with an accounting date before their `effectiveFromDate`; explain the date and offer “Change date” or “Choose another payer.” A participant may be included in an **explicit split on an earlier expense** because an explicit split intentionally overrides automatic join-date eligibility. The UI must show a one-time warning such as “This cost is before Priya joined. Include Priya anyway?” and require confirmation. The payer-date rule still cannot be overridden.

Other operations: rename a participant with audit; disallow silent participant deletion. Duplicate names allowed with contextual disambiguation. Starting member count may be one; support at least 20 participants per group, with quotas and performance tested.

### 3.4 Secure invite/join (TC-GRP-004)

- Owner/editor can generate invite link/code through authenticated server action. Reuse is configurable: default seven-day invite with limited uses; revoke at any time. A code is an invitation secret, **not** the Firestore document ID, an authorization identity, or a bypass of rules.
- A user accepting an invite authenticates anonymously or with an existing account; the server validates expiry/revocation/usage limit and creates `groupAccess` membership atomically. In React Native, initialize Firebase Auth persistence explicitly (for the current dependency set, use `initializeAuth(...getReactNativePersistence(AsyncStorage))` or the current documented equivalent) and add a restart test; do not rely on `getAuth()` behavior by assumption. Abuse protection and rate limiting apply.
- Default invited access role `editor` unless issuer chooses `viewer`; access is enforced in Firestore/Storage rules and privileged functions. Owner cannot be silently removed.
- Account recovery: before store launch, provide a supported way to link an anonymous session to a recoverable sign-in (e.g., email link/Google/Apple as platform policies and SDK support permit). Warn clearly that uninstalling with unlinked anonymous identity can lose access; do not claim the group itself was deleted.
- Existing V1 eight-character codes continue to work through a **controlled legacy import or join flow**, not a permanent open read rule.

### 3.5 Roles (TC-SEC-001)

| Action | Owner | Editor | Viewer | Unauthenticated |
|---|---:|---:|---:|---:|
| Read group, expenses, receipts | Yes | Yes | Yes | No |
| Add/edit/delete expenses | Yes | Yes | No | No |
| Add participants, edit join policy/categories | Yes | Yes | No | No |
| Invite others | Yes | Yes, limited | No | No |
| Revoke members, delete/archive group | Yes | No | No | No |
| Download personal data export | Yes | Yes | Yes (readable content only) | No |

Security Rules must enforce reads and permissible direct writes; privileged group creation, invitation redemption, role changes, join-date changes and migration go through validated backend operations. An admin SDK bypasses Firestore rules, so all server endpoints require explicit authorization checks and validation.

---

## 4. Expense entry and category intelligence

### 4.1 Add/edit expense (TC-EXP-001)

Fields in displayed order:

1. **Amount** (positive decimal, formatted for *payment currency*).
2. **Paid in another currency** (optional expanded currency/rate sheet).
3. **Description** (required 1–100 characters, placeholder “What was it for?”).
4. **Or tap one** smart quick-pick row.
5. **Who paid** (one participant; multi-payer per expense not in V2).
6. **Category** (auto-detected; manually overridable).
7. **Expense date** (group-local YYYY-MM-DD, default today) and **Split: everyone** (automatic) / **Split: some people** (explicit subset).
8. **Optional receipt** (camera/gallery; view/remove/replace).
9. **Add expense** button; display local save and sync states.

Validate on tap in this order: amount → description → payer → date/payer join eligibility → nonempty split → exchange-rate details → receipt restrictions. Preserve the form on error. Remember the last payer *by stable ID* per group; never use a stale payer ID after membership changes.

**Edit** rehydrates *original payment amount/currency/rate*, prior participant-split mode, category and receipt state. On cancel, no change. **Delete** uses in-app confirmation and creates a reversible tombstone during its safe retention period; no optimistic disappearance without queued operation record.

### 4.2 Split modes (TC-EXP-002)

- `AUTO_ELIGIBLE`: equal split among participants whose effective participation date is on/before expense date. Re-evaluates if retrospective join policy changes. Payer need not be in beneficiary set (e.g., one person pays for others), but their own join-date payer validation still applies.
- `EXPLICIT_EQUAL`: split equally between a saved set of `participantIds`, regardless of join-date changes. Explicit participants must exist in group, even if they joined later. Editing the set is an explicit operation and updates balances after preview.
- Empty participant set is invalid; duplicates ignored. Do not silently change an explicit set when new members are added.
- Weighted, percentage or unequal splits are P2; not required here.

### 4.3 Categories (TC-CAT-001)

Built-ins, with fixed stable IDs and label localization:

`food` Food & drinks · `travel` Travel · `fuel` Fuel & tolls · `stay` Stay & accommodation · `groceries` Groceries & supplies · `shopping` Shopping · `entertainment` Entertainment & activities · `medical` Medical · `pooja` Pooja & temple · `gifts` Gifts · `utilities` Bills & utilities · `tips` Tips & services · `work` Work · `other` Other (always fallback/last).

Classifier is **deterministic, explainable, client/server parity tested**. Tokenize normalized Unicode, match whole words/stems/curated phrases, and apply explicit priority for ties. Test both English and common transliterated trip words; no invisible AI classification. Hotel/resort/lodge → Stay; petrol/diesel/toll → Fuel; grocery/supermarket → Groceries; birthday gift/present → Gifts; meals/restaurant → Food; medical shop/medicine → Medical. If no match, return Other and offer category creation.

**Custom category flow:** For an unmatched meaningful description, suggest up to two salient non-stop-words (e.g., “Passport photos”). `Create` adds a trip-scoped category and assigns the expense; `Keep in Other` suppresses the same normalized suggestion for that trip. Allow rename/archive in **Manage categories**; archiving moves referenced expenses to Other in an audited operation, without changing amounts. Cap custom categories (e.g., 30/group) and show clear conflict/duplicate handling. A manually chosen category creates a **trip-scoped keyword override** only after explicit confirmation; overrides have precedence over generic keywords, and the user may clear them. Do not automatically learn from a single ambiguous word globally.

**Classifier precedence:** explicit category on expense > group learned mapping > curated phrase match > ranked built-ins > Other. Store `categoryId` on each saved expense; future dictionary changes never silently reclassify historical records.

### 4.4 Quick picks (TC-CAT-002)

Collapsed state has **exactly four useful chips** when suggestions are available: at most two distinct recent descriptions from this group (most recent first), then popular categories for remaining slots, then fixed curated defaults if needed. Deduplicate normalized labels; exclude Other until needed. Each chip fills editable description and category. A dashed **More (n)** displays remaining categories and custom ones; tapping again **Show fewer** collapses. Count `n` consistently as hidden category options, not number of stored expenses. For an empty group, four curated chip defaults must still appear. Ranking must be deterministic given the same expense fixture.

---
## 5. Multi-currency and exact money rules

### 5.1 Currency contract (TC-FIN-001)

- Each group has exactly one **accounting/group currency** (`groupCurrencyCode`, ISO 4217). Totals, paid/share/balance and settlements are expressed **only in that currency**.
- Each expense records `originalAmountMinor`, `originalCurrencyCode`, currency exponent at save, `rateToGroupCurrency` as an exact decimal **string**, `convertedGroupAmountMinor`, rate source `MANUAL` or `SAME_CURRENCY`, and a stable `rateEnteredAt` timestamp. `1 original currency unit = rate group currency units` is the only UI/API convention.
- For same-currency expenses the rate is exactly `1`. Manual rate is mandatory for differing currencies. No external FX API is called and no rate is guessed.
- Use a fixed-decimal arithmetic library or carefully verified integer/rational algorithm to convert. **No naive `Number(amount) * Number(rate)` for settlement money.** Currency minor-unit exponents come from a versioned ISO metadata table (examples: JPY 0, INR/USD 2, KWD 3; support less common exponents if metadata requires). Store amounts as safe-range integer minor units; reject overflow and invalid rate precision before server write.
- **Rounding:** multiply the exact original major amount by the exact typed rate; round **once** to the target currency minor unit using a documented fixed mode (`HALF_UP` for positive expense amounts). Save that result. Downstream sums and splits use integer minor units only. Never recompute historical converted amount from a newer remembered rate.
- **Deterministic remainder:** divide each expense's converted integer minor units equally between its eligible participant IDs. Allocate any remaining smallest units to participant IDs in stable lexical order; persist/derive with the same algorithm on every platform and test with fixtures.
- Rate memory is keyed by `(groupId, originalCurrencyCode, groupCurrencyCode)` and pre-fills the latest explicitly accepted rate; changes affect **future entries only**. If multiple devices update rate memory, last server-confirmed revision wins and this does not alter existing expenses.
- Currency selection is searchable by ISO code, localized name or common alias, with pinned INR, USD, EUR, GBP, AED, SGD; include unambiguous three-letter codes alongside symbols.
- For an expense originally paid in a different currency, list/detail shows: `USD 25.00 × 83.2 = INR 2,080.00`. CSV includes original currency, amount, typed rate and converted amount.
- Specify input size limits in config (default proposed: max group-equivalent value 1,000,000,000 major units per expense; lower limits by market are configurable) so minor units remain within JS safe integer and Firestore validation bounds.

### 5.2 Arithmetic invariants (TC-FIN-002)

For any group with expenses E and participants P:

```text
sum(convertedGroupAmountMinor of active expenses) = groupTotalMinor
for each expense: sum(allocatedShareMinor by participant) = convertedGroupAmountMinor
sum(paidMinor by participant) = groupTotalMinor
for each participant: balanceMinor = paidMinor - allocatedShareMinor
sum(balanceMinor over participants) = 0
sum(transfers paid by debtors) = sum(transfers received by creditors)
```

A person who paid but is excluded from an expense's beneficiary set has paid credit but zero share on that expense. Categories affect reporting only, never the allocations.

### 5.3 The required late-join fixture (TC-FIN-003)

Group INR; A, B, C effective Day 1; D added on Day 4 with prospective sharing:

| Expense | Day | INR amount | Automatic participants | Per person |
|---|---|---:|---|---:|
| Hotel | 1 | 3,000 | A, B, C | 1,000 |
| Food | 3 | 1,500 | A, B, C | 500 |
| Cab | 4 | 2,000 | A, B, C, D | 500 |
| Dinner | 5 | 2,000 | A, B, C, D | 500 |

Expected group total **8,500**; shares **A = 2,500, B = 2,500, C = 2,500, D = 1,000**. Payments (and therefore actual balances) depend on the chosen payers; never confuse a participant's **share** with their **debt**.

Tests: enter Day 3 expense after D joins, add E with a different join date, switch D to earlier-cost sharing, edit date across D's effective date, and verify an explicit subset remains unchanged.

### 5.4 Settlement calculation (TC-FIN-004)

Show each participant's **Paid**, **Share**, **Balance** (positive means should receive; negative means should pay), plus a short, correct and deterministic transfer suggestion list. Implement a stable greedy settlement with tie-breaks by stable participant ID and zero final balances. Do **not** claim mathematically minimum possible number of transfers unless a proven algorithm is explicitly implemented and tested. Show a short note: “Suggested payments only — TrekCents does not send money.”

Support native Copy/Share summary for WhatsApp and generic share targets; no bill photos or private authentication tokens in the shared text. A manual “Record settlement” ledger is P1 and must not be represented as a bank transaction.

---

## 6. Offline-first, syncing and concurrency

### 6.1 Non-negotiable data guarantee (TC-SYNC-001)

The primary goal is **no lost or duplicated expense due to poor connectivity**. React Native using the Firebase **JavaScript** SDK does **not** automatically provide persistent Firestore cache in this environment; do not rely on a timeout-wrapped Firestore Promise as durable local storage. Use a verified persistence architecture appropriate to Expo SDK 57.

**Recommended architecture:** `expo-sqlite` (or demonstrably equivalent durable on-device DB) for cached groups, participants, expenses, drafts, receipts metadata and operation outbox. Firebase is the authoritative shared source; local writes are immediately committed transactionally to the device database before success is shown. State changes are replayed when authenticated and online. A thin data repository isolates UI from storage/sync.

If Claude proposes a different offline library or a native Firestore client, require a short architecture decision record (ADR), proof-of-concept on both platforms, and proof that persistence survives process kill before implementation.

### 6.2 Per-operation state machine (TC-SYNC-002)

`LOCAL_SAVED → PENDING_UPLOAD → SYNCING → SYNCED` or `NEEDS_ATTENTION`.

- Persist a `clientOperationId` (UUID) and monotonically increasing `localSequence`, target entity, operation type, content hash and pending payload **within the same SQLite transaction** as the local user-visible change.
- Use idempotent server commands (`operationId` deduplication within per-group operation ledger) so retry never creates a second expense. Never generate a new expense ID just because a previous upload timed out.
- Retry automatically with bounded exponential backoff and jitter when connectivity returns; a **Try again** action is always available for failed/permanent errors.
- Give user status `Saved on this phone · waiting to sync`, `Syncing`, `Synced with group`, or actionable `Could not sync: …`. Do not say “Saved for everyone” until the server confirms.
- Resume queued operations after force-close, device reboot and app relaunch. **Do not promise continuous background delivery while the OS has suspended or killed the app.** Sync immediately while active/on reconnect and resume on next app launch or supported background opportunity. Respect chronological dependencies: membership creation before expense referencing a new participant; receipt upload before marking receipt `READY`.
- After server acknowledgment, merge authoritative server revision and confirm; if server rejects a pending write, keep it locally with a concrete reason and an edit/retry option. Never silently drop it.
- Device-local operation queues must be scoped to the signed-in identity and protected from accidental cross-account leakage. SQLite is application data storage, **not a secret store**: keep credentials/tokens under Firebase/Auth/OS-protected mechanisms and never write service-account keys, invite signing secrets or EAS credentials into the database.

### 6.3 Conflicts (TC-SYNC-003)

- Each mutable record has integer `revision`, `updatedAt`, `updatedByUid`; updates include an expected revision. An authenticated backend transaction rejects stale revisions with a typed conflict result.
- **Different expenses created offline:** both sync independently; deduplicate by client operation ID.
- **Same expense edited on two devices:** retain the user's local edit, show “This expense changed on another phone,” with the server version and `Review mine / Use latest` choices. Do not silently use last-write-wins for money or participant splits.
- **Edit versus delete:** deletion/tombstone takes precedence and must be explained. Do not resurrect deleted expenses by blind retry.
- **Concurrent membership changes:** backend serializes policy changes with group membership revision and rechecks expense eligibility; all clients refresh calculations.
- **Same expense offline and group participant joins meanwhile:** recompute automatic allocation from server-authoritative group membership on sync; if data is materially affected, display a meaningful balance-change notice.

### 6.4 Offline constraints and failures (TC-SYNC-004)

- On first install completely offline: can open a local demo and view public help; creation/join of a real shared group waits for connectivity.
- In already-synced groups: read cached expenses, add/edit/delete entries locally, attach temporary locally copied bill images, and use dashboard calculations without signal.
- Offline changes remain visible with explicit status; pending receipts persist in app-controlled storage, **not** transient image-picker URIs.
- If user signs out or deletes local app data with pending operations, warn and require explicit confirm/export instead of discarding.
- Rate-limited, permission-denied and over-quota responses are distinct from transient offline failures.
- Test long outages, app termination, device restart, duplicate taps, reconnect while screen closed, and a second device joining during outage.

---

## 7. Bills, privacy, data ownership and security

### 7.1 Bill photo lifecycle (TC-REC-001)

The existing implementation stores JPEG base64 in Firestore, near the document limit. For V2, keep receipt bytes out of Firestore and use **Firebase/Google Cloud Storage** with authenticated, group-scoped authorization; keep only reference metadata in Firestore. Official Firebase JS SDK environment support lists **Cloud Storage uploads as unsupported in React Native**, so **do not use `firebase/storage` direct upload as the assumed implementation**.

**Preferred transport design:** a trusted backend first authorizes the user/group and issues a short-lived, single-object upload authorization (for example a signed upload URL/policy) with opaque path, expected MIME type and bounded lifetime; the Expo client uploads the durable local file with the SDK-appropriate `expo-file-system`/`expo/fetch` upload API. A signed upload capability bypasses normal Firebase Storage-rule evaluation for that upload, so it must never be reusable, broad-path, long-lived, or logged. Rate-limit issuance, bind it to the authorized group/object, and verify uploaded size/type/hash server-side before marking the receipt `READY`; delete/quarantine invalid objects. An Expo-compatible native Firebase Storage module is an allowed alternative only after an Android+iOS proof-of-concept and an ADR. Never route multi-megabyte images through a callable function by default without checking current payload/timeout/cost limits.

Receipt requirements:

- Camera/gallery support; show permission rationale at tap. Strip location EXIF; resize/compress preserving legibility, show preview and size, enforce a configurable upper bound (proposal: maximum 5 MB after processing).
- Copy photo into durable app-controlled local file space before declaring an offline expense saved. Upload independently with retry; mark receipt `PENDING`, `READY` or `FAILED`, never mark `hasBill = true` unless corresponding metadata/status clarifies availability.
- Storage object path uses opaque IDs and group-scope ACL, never public URLs; verify requester’s authorized group access. No unrestricted download-token links in public share messages.
- Update/delete expense adjusts receipt reference and retention; use audited/tombstoned operations, background cleanup and orphan reconciliation.
- Support one photo per expense in V2; multi-page PDFs and OCR deferred.
- Migration can fetch legacy Firestore `bills` docs and move their contents to Storage; verify SHA/hash and accessibility before deleting old data, with resumable batches and dry-run reporting.

### 7.2 Authentication and authorization (TC-SEC-002)

- Use Firebase Authentication anonymous identity for smooth first run. Persist Auth safely in React Native; linking to recoverable credentials is a public-release requirement. Do not expose credential tokens in logs or exported files.
- All production group reads must verify `request.auth != null` and authorized group-access membership; an 8-character group code does **not** authorize Firestore reads by itself.
- Server endpoints/callable functions handle create group, invite redemption, privileged membership mutations, sensitive expense commands and migration. Verify `uid`, role, resource access, payload schema, revision and rate limits on **every call**. Return stable typed error codes.
- Firestore rules deny group listing to outsiders; Storage rules deny all reads/writes without group-scoped authorization and file size/type checks. Owner-only operations enforce owner checks. Default deny unknown paths and fields.
- Rate limit invites, joins and group creation; create audit logs for permission changes, retrospective sharing and deletion. Implement least privilege and Firebase App Check where supported/verified, but do not substitute App Check for authentication.
- Avoid leaking other groups through document enumeration, invite guessing, logs, analytics, or public error messages.
- Error monitoring/analytics, if enabled, must redact descriptions, participant names, receipt paths/URLs, invite codes, auth tokens and full financial payloads. Product analytics is optional and must not be required for core expense tracking.

### 7.3 Privacy and lifecycle (TC-SEC-003)

- Collect only identity needed for access; do not require contacts or phone number; never upload a user's photo without a tap.
- Publish truthful Privacy Policy, contact email, retention/delete procedure, and platform-specific data disclosures before stores. Audit existing privacy policy text for discrepancies after introducing auth, Storage, diagnostics or AI.
- Explain that invited editors can read expenses and bills. Provide user-facing remove-from-device, revoke-access, archive-group and owner-delete-group behaviors as distinct operations.
- Group owner can export data and request deletion; server cleanup is scoped, authenticated and logged; provide a retention schedule for receipt files, deleted tombstones and audit records before production approval. On confirmed access revocation, the client must stop listeners/sync and purge that group from its managed local cache after resolving or exporting unsynced local changes. State plainly that revocation prevents future access but cannot retract information a user already viewed or exported.
- Create a separate Firebase **staging/testing project**, distinct from `trekcents` production, for integration testing and seeded QA expenses. Never seed fake groups into production automatically or claim local unit tests created data on the user's phone.
- Add usage quotas, alerts and a billing approval gate before enabling paid-capability services. As of 2026, **Cloud Functions for Firebase and Cloud Storage for Firebase require the Blaze plan** (with no-cost usage tiers still possible), so production receipt storage/backend deployment requires explicit billing approval, budget alerts and a rollback/disable plan.

---

## 8. Target data architecture and schemas

### 8.1 Architecture

```text
Expo React Native UI (Android + iOS; single app)
      |
      +--> Local repository (SQLite cached entities + drafts + durable outbox)
      |         |
      |         +--> Reconciler / retry worker / optimistic state
      |
      +--> Firebase Auth (anonymous, optional recovery linkage)
      |         |
      +--> Trusted backend actions with validation / transactions / receipt upload authorization
      |         |
      |         +--> Firestore (groups, participants, access, expenses, categories, invites, audit)
      |         +--> Cloud Storage (receipts)
      |
      +--> Firestore authorized read listeners / server revisions

Firebase Emulator Suite for development; separate staging Firebase project for QA.
```

Do not create a large monorepo or independent backend just for this small app. Keep an Expo application plus `functions/` for necessary server commands and `tests/` for logic, rules and e2e. The existing GitHub repo contains the app inside `trekcents/`; **do not move directories casually**. Prefer adapting this layout with documented build working directory and EAS Cloud Build settings.

### 8.2 Suggested Firestore collections (new schema v2)

All canonical IDs are opaque stable UUIDs or safe auto-generated identifiers; names, invitation codes and display order are **never used as foreign keys**.

```text
users/{uid}
groups/{groupId}
groups/{groupId}/participants/{participantId}
groups/{groupId}/access/{uid}
groups/{groupId}/expenses/{expenseId}
groups/{groupId}/categories/{categoryId}
groups/{groupId}/categoryOverrides/{overrideId}
groups/{groupId}/ratePreferences/{currencyPairKey}
groups/{groupId}/receipts/{receiptId}
groups/{groupId}/invites/{inviteId}           [server-managed; no public list]
groups/{groupId}/operations/{operationId}     [server-managed idempotency]
groups/{groupId}/audit/{auditId}             [server-managed]
```

**Group document** — `schemaVersion:2`, `name`, `groupCurrencyCode`, `currencyExponent`, `accountingTimeZone`, `accountingStartDate`, `createdAt`, `createdByUid`, `revision`, `archivedAt?`, `summaryTotals?` (derived cache, not financial source of truth). `memberCount` may be cached but must be recomputable.

**Participant document** — `participantId`, `displayName`, `addedAt`, `addedByUid`, `effectiveFromDate`, `joiningPolicy: PROSPECTIVE | RETROACTIVE`, `isActive`, `revision`; if retroactive, effective date is `group.accountingStartDate`. Link to optional `claimedByUid` requires permission/approval; an unclaimed participant is valid.

**Access document** — `uid`, `role`, `joinedAt`, `invitedByUid`, `revokedAt?`, `linkedParticipantId?`, `revision`. This document controls authorization **only**, not cost splitting.

**Expense document** — `expenseId`, `groupId`, `schemaVersion:2`, `description`, `expenseDate`, `payerParticipantId`, `splitMode: AUTO_ELIGIBLE | EXPLICIT_EQUAL`, `explicitParticipantIds[]` when needed, `originalCurrencyCode`, `originalAmountMinor`, `originalCurrencyExponent`, `rateToGroupCurrency`, `convertedGroupAmountMinor`, `categoryId`, `categorySource: AUTO | USER | CUSTOM`, `receiptId?`, `createdByUid`, `createdAt`, `updatedAt`, `revision`, `deletedAt?`, `clientOperationId`.

**Receipt metadata (`groups/{groupId}/receipts/{receiptId}`)** — `receiptId`, `expenseId`, `storagePath`, `status`, `contentType`, `byteSize`, `sha256`, `createdAt`, `updatedAt`, `revision`. Object bytes live in Cloud Storage, never in the primary expense document.

**Category** — `categoryId`, `label`, `isBuiltIn`, `archivedAt?`, `createdByUid`, `revision`; built-in IDs are immutable and translated by app resources.

**Rate memory** — `fromCurrencyCode`, `toGroupCurrencyCode`, `rateDecimalString`, `updatedAt`, `updatedByUid`, `revision`. This is a form default only; never authoritative for historical transactions.

**Operation ledger** — `operationId`, `uid`, `groupId`, `type`, `requestHash`, `resultRevision`, `completedAt`, `status` with bounded retention; duplicate calls return same successful result or documented conflict.

**Local SQLite minimum tables** — versioned migrations for `groups`, `participants`, `expenses`, `categories`, `rate_preferences`, `receipt_local`, `sync_outbox`, and `sync_state`. Store user-visible local mutations and their outbox row in one transaction. Do not put Firebase ID tokens, service credentials or signing secrets in SQLite. Local receipt files live in app-controlled document storage and are referenced by opaque local paths until upload completes.

### 8.3 Validation and indexes (TC-DATA-001)

- Validate on both client and trusted server: no unknown fields; unique IDs; limits on name/description/rate/arrays; integer minor units; ISO code membership; accepted date format and timezone; authorized payer/explicit participants; group existence; correct revision.
- Store expense dates as ISO **local date strings** (`YYYY-MM-DD`), independent of UTC timestamps; group timezone controls “today.” Store creation/update times separately as UTC server timestamps.
- Guard old records: missing `schemaVersion` indicates legacy v1, never default to a v2 format silently.
- Define Firestore composite indexes for most-recent active expenses and group access; avoid requiring unlimited reads to calculate Home cards. Test scale with representative groups (at least 20 participants and 1,000 expenses).
- All financial derived results must come from saved expense/participant records, not editable cached summary fields; use snapshots/caches for performance only after validating revision consistency.
- Backend commands accept typed request/response models; share runtime schema between mobile and server or generate validators from one canonical contract.

---
## 9. Existing-user migration and rollout

### 9.1 V1 → V2 migration (TC-MIG-001)

The user has already installed an Android APK identified as `com.trekcents.app`; treating V2 as a new install would fragment data. The existing Firebase schema uses `groups/{legacyCode}` with `members: string[]`, `expenses/{expenseId}`, `bills/{expenseId}`; AsyncStorage keeps a local list of group codes and payer selection. **Keep the production package ID and signing lineage unchanged.**

**Mandatory migration algorithm (first write a plan and dry-run tool):**

1. Inventory real legacy groups and code variations using least privilege; never dump real bill photos, keys, or personal content into logs. Snapshot/backup group documents, expenses and bills before mutation.
2. Define deterministic mapping from each legacy group code to a new opaque `groupId` and preserve `legacyCode` → v2 group reference in a restricted server-side mapping. Do not make old codes publicly enumerable.
3. Create `participantId` for each legacy member name in stored order; set effective participation to the original group accounting start date (or earliest recorded expense date where start is absent). A one-time migration must preserve **existing equal-split totals and rounding behavior**; check each migrated group against a signed-off fixture before activating new join logic. If old equal splitting differs by rounding, record a reconciliation note and require owner approval rather than silently altering balances.
4. Map legacy currency symbols `₹/$/€/£` to ISO codes with explicit unambiguous chosen codes; confirm `$` is USD and `£` is GBP for this app's legacy behavior. Never infer ambiguous currency symbols in other imports without asking.
5. Convert legacy major-unit amounts to integer minor units with documented rounding; preserve original V1 values in archived backup; map legacy categories to stable new IDs.
6. Move base64 legacy bills to authorized Storage when the upload integration is proven; verify object exists, hash matches and the authorized user can read it; otherwise keep a **legacy receipt read path** with strict rules until verified.
7. **Do not infer permanent ownership from an old group code alone.** A legacy code was historically a bearer secret, so possession proves only legacy access, not creator identity. Migration redemption may grant a bounded `legacy_editor`/editor access after explicit confirmation, while owner bootstrap follows a documented one-time process (for private beta, owner/admin-assisted claim is acceptable). Record who claimed and when, rotate/revoke the old code path, and require normal invites afterwards. Never silently make the first code-holder permanent owner unless the owner has explicitly approved that risk.
8. Migrate AsyncStorage group memberships into new local store, keep prior payer preferences, preserve local group list, and show a transparent, resumable “Upgrading this group” state. Make migration idempotent; repeat/restart produces no duplicates.
9. Compare before/after total, category sums, per-member share and settlement, all photo counts, and expense counts. Produce machine-readable migration report with discrepancies; block rollout for any unapproved difference.
10. Retain a rollback/read-only legacy path and documented backout procedure until production migration is signed off. Never delete or bulk update V1 data simply because a first run failed.

A dedicated staging copy with anonymized fixture data must demonstrate the entire migration before any production write. If changing Firestore authorization would block the old APK, **coordinate the feature-gated V2 release and legacy access cutover**; avoid an overnight forced lockout.

### 9.2 Version rollout (TC-MIG-002)

- Version/config gates: `schemaVersion`, `minSupportedClient`, server capability flags and migration state, without embedding privileged feature toggles in insecure client-only checks.
- Stages: internal Android APK → staging backend two-device QA → iOS internal/TestFlight → small opt-in migration batch → public rollout. Require a restore/rollback playbook at every stage.
- Old app can remain read-only during a bounded transition or show an upgrade-required screen **only after** a verified V2 upgrade path is available.
- Do not regenerate Android signing key or change bundle identifier. Preserve EAS credentials ownership, package registration and project association.
- Production operations must be separately approved by the owner (deploy rules, enable Blaze, run migrations, submit stores, delete data, rotate credentials).

---

## 10. Exports, sharing and helpful states

### 10.1 CSV (TC-EXP-003)

Add **Download CSV** on Group. Prefer a complete export from the fully cached group dataset. If the client cannot prove the local dataset is complete, either fetch/verify completeness online or produce an unmistakably labeled `PARTIAL` export with a warning and metadata row; never silently export an incomplete ledger. UTF-8 with BOM for practical Excel compatibility, RFC 4180 escaping, stable headers, localized display not used for machine-readable numeric values. **Exported numeric money fields use decimal strings with dot decimal separators**, not locale commas; ISO dates remain `YYYY-MM-DD`.

Minimum columns (v2 schema): `Group`, `Group currency`, `Expense ID`, `Date`, `Description`, `Category`, `Payer`, `Split mode`, `Split participants`, `Original currency`, `Original amount`, `Exchange rate to group currency`, `Converted amount`, `Receipt present`, `Sync status`, `Last updated`.

Optionally include a second export/report with paid/share/balance and transfer suggestions. Sanitize user-supplied strings starting with spreadsheet formula prefixes (`=`, `+`, `-`, `@`, leading control whitespace) to prevent spreadsheet formula injection. Export only data the caller can read.

### 10.2 Copy and share (TC-EXP-004)

Provide **Copy summary for WhatsApp** via clipboard/native Share: group name, currency, period/as-of timestamp, total, each participant's Paid/Share/Balance, proposed transfers and “Suggested only; no payment sent.” Keep content compact and legible; allow preview before sharing; do not include receipt bytes, internal user IDs or reusable secret invites automatically.

### 10.3 Empty/error/success states (TC-UX-001)

Document exact copy and visuals for these states:

| State | Required UI |
|---|---|
| No groups | “Start with a group” + New group, Join, Try sample trip |
| New empty group | Four starter quick picks, prompt to add first expense, empty dashboard with zero total |
| Offline with cached group | “Saved on this phone”; can add expenses; Try again action |
| Pending operations | Count of waiting entries + individual row indicator |
| Upload permanently denied | “Not uploaded — permission changed”; local data retained, edit/export option |
| Receipt only failed | Expense still visible; receipt labeled “Photo waiting/failed”; Retry / Remove photo |
| No selected payer | Inline “Choose who paid” and focus payer selector |
| Join date mismatch | “Dev joined on 4 Oct. Choose that date or later to make Dev the payer.” |
| Changed membership | Explain that eligible shares changed; show updated balances |
| Unsupported currency rate | Keep draft, explain valid typed conversion format |
| Expired invite | Explain expired/revoked; ask organizer for new invite; do not leak group existence |
| Unlinked anonymous login | Explain that restoring access after reinstall may require another invite |
| Demo group | Persistent “Sample trip — stored on this phone” label; never falsely show “Live & shared” |

---

## 11. Test plan — objective evidence, not verbal assurances

### 11.1 Testing environments

1. **Pure unit tests:** money, split allocation, dates, categories, quick picks, formatting, migration field conversions, offline reducer/state machine.
2. **Firebase Emulator Suite tests:** Auth, Firestore and Storage security rules, privileged functions, invite redeem, optimistic revision, idempotency, create/rename participant, category changes, denial rules.
3. **Device integration tests:** Expo Android emulator and iOS simulator plus at least one Android physical device and one iOS physical device before public iOS launch.
4. **Two-device staging test:** Real Firestore staging project. First phone creates, second joins, first attaches receipt, second sees it, both perform edits under intermittent connectivity.
5. **Release smoke test:** Signed APK and iOS internal/TestFlight build, not just Expo Go or Jest.

Automated unit tests cannot create Firebase data unless explicit integration-test code runs against an accessible backend. Never say that test entries should appear in the installed app when they were only calculated in Node.

### 11.2 Required test cases (unique IDs for traceability)

| Test ID | Scenario | Expected evidence |
|---|---|---|
| AT-001 | USD group; two people; A pays USD 60 dinner | Total USD 60, equal shares USD 30, B pays A USD 30 |
| AT-002 | Three people, 100 minor units | Shares sum 100; stable one-unit remainder |
| AT-003 | A/B/C/D worked example (Section 5.3) | 8,500 total; shares 2,500/2,500/2,500/1,000 |
| AT-004 | Create Day 3 expense after D joins on Day 4 | D excluded automatically |
| AT-005 | Add E on Day 6 | E excluded from Days 1–5, included Day 6 |
| AT-006 | Switch D to share earlier costs | Only automatic splits recompute; explicit subsets unchanged |
| AT-007 | Payer dated before join date | Saved operation rejected with specific date message |
| AT-008 | Explicit A+C split then add D | Original A+C selection unchanged |
| AT-009 | Edit Day 5 expense to Day 3 | Automatic participants and balances update |
| AT-010 | USD 25 at 83.2 in INR group | Original USD 25 retained, converted INR 2,080; rate frozen |
| AT-011 | Group in USD, another in INR | Proper per-group formatting; no sum of unlike currencies |
| AT-012 | JPY and KWD fixtures | 0- and 3-decimal minor units correct |
| AT-013 | Invalid rate/overflow/negative expense | Inline validation; no server write |
| AT-014 | Category: petrol, groceries, birthday gift, hotel | Fuel, Groceries, Gifts, Stay |
| AT-015 | Unmatched “Passport photos” | Create or Keep in Other; choice remembered trip-locally |
| AT-016 | Category rename/archive with existing expenses | Stable ID preserved; archive moves expenses to Other with audit |
| AT-017 | Four quick picks, More/Show fewer | Exactly 4 visible defaults, deterministic behavior, no duplicates |
| AT-018 | Tap quick pick and save | Editable prefill, correct category, successful save |
| AT-019 | Save offline → kill app → reopen offline | Expense and photo draft preserved on same device |
| AT-020 | Restore network and retry queued op | Exactly one server expense; device becomes Synced |
| AT-021 | Two devices update same expense | Conflict surfaced; neither edit silently overwritten |
| AT-022 | Expense saved, receipt upload fails | Expense retained, receipt status accurate/retryable |
| AT-023 | Invite link expired/revoked, guessed ID, unauthenticated user | Access denied; no group or receipt data leaked |
| AT-024 | Viewer attempts write or join-date change | Permission denied |
| AT-025 | Owner revokes editor access mid-session | Subsequent server reads/writes denied; group removed from active UI; managed cache purged after pending-work resolution/export; no claim that prior exports are retractable |
| AT-026 | Android to iOS group join | Authorized second device receives matching expenses/receipts |
| AT-027 | CSV with comma, Unicode, equals-formula prefix | Valid UTF-8, CSV escaping and spreadsheet injection defense |
| AT-028 | English/Hindi/Telugu toggle with unsaved draft | Text translated, user input preserved, no horizontal overflow |
| AT-029 | Legacy group and bill migration | Counts, per-person balances, photos match approved pre-migration values |
| AT-030 | Upgrade APK over currently installed TrekCents | Package/signing accepted; existing groups accessible |
| AT-031 | Local demo on clean device | Sample data visible but never written into real Firebase groups |
| AT-032 | Small screen / large accessibility font / dark mode | No clipped controls, all primary actions reachable |
| AT-033 | Rapid double-tap Add expense | Exactly one operation/expense |
| AT-034 | Offline write rejected after membership revocation | Local operation retained as failed; user has explanation and export option |
| AT-035 | 20 participants / 1,000 expenses | Meets performance budget; totals consistent after cold restart |
| AT-036 | Destructive action confirmation and back navigation | Explicit confirmation, no unintended navigation or deletion |
| AT-037 | No-auth first-run new group attempt | Explicit online/auth-required message, no false cloud success |
| AT-038 | Unlinked anonymous user reinstall | User warned in advance; documented recovery path shown |
| AT-039 | Auth persistence restart | Anonymous/recoverable session survives ordinary app restart using explicitly configured RN persistence |
| AT-040 | App killed while offline with queued writes | No claim of background sync; outbox survives and resumes on next launch/connectivity |
| AT-041 | Receipt direct Firebase JS upload attempted in RN | Architecture test rejects unsupported path; approved upload transport succeeds on Android+iOS |
| AT-042 | Access revoked after data previously viewed | Future server access denied and managed cache purged; UX does not promise remote erasure of prior exports |
| AT-043 | Legacy code used by two claimants | No automatic permanent-owner race; migration ownership policy is enforced and audited |
| AT-044 | Local dashboard with pending expense | Totals include local pending change and visibly indicate not-yet-synced state |
| AT-045 | Error/analytics instrumentation | No descriptions, names, receipt URLs, invite codes, auth tokens or full financial payloads appear in telemetry/log fixtures |

### 11.3 Performance and quality gates

Proposed measurable budgets (must be verified on one representative mid-range Android, not merely asserted):

- First interactive Home view from warm start ≤ 2 seconds in ordinary network conditions using cached group list; offline cached Home renders without waiting for network.
- Adding an expense to local durable store presents status ≤ 500 ms under normal load.
- Calculating balances for 20 participants and 1,000 expenses ≤ 250 ms in a production build on target mid-range test phone, or run calculation off the interaction-critical thread if needed.
- No noticeable horizontal overflow at 320 dp logical width and 200% font scale; screen-reader traversal and field labels are complete.
- Crash-free standard smoke tests and zero uncaught runtime errors in QA. Do not claim a production crash-free percentage without production telemetry.
- Firestore/Storage rules test suite must contain **negative** authorization cases; a default-open rule fails the release gate regardless of functional success.
- Build reproducibility: committed lockfile, compatible SDK deps, deterministic CI command, exact signing/project ownership documented.

---

## 12. Delivery plan and Claude implementation tickets

**Rule:** Each ticket is a separately reviewable change with tests and a short before/after note. No giant “rewrite everything” patch. Work must occur on a feature branch with PR review; never commit directly to `main` without owner approval. Dependencies should be installed with the SDK-appropriate Expo package commands, and compatibility checked against Expo SDK **57** versioned documentation before touching Expo APIs.

| Ticket | Phase | Work | Required acceptance |
|---|---|---|---|
| T00 | 0 — inspect | Inventory repo/files, run current tests, review CI/EAS/Firebase; capture current APK/app state | Audit report, branch, baseline screenshots, no prod change |
| T01 | 0 — contract | Finalize schema, IDs, currency library, identity/invite design and ADRs | Owner approves open decisions; fixtures written |
| T02 | 1 — logic | Pure exact-money engine, per-expense allocations, join dates, settlement | AT-001–013 green; no UI assumptions |
| T03 | 1 — logic | Category dataset/classifier, overrides, four quick picks | AT-014–018 green; deterministic fixtures |
| T04 | 1 — storage | Local SQLite schema, outbox, durable queue, failure/retry reducer | AT-019/020/033/039/040/044 simulated plus device persistence tests |
| T05 | 2 — backend | Staging Firebase, anonymous auth, rules, authorized group-access, commands/functions | AT-023/024/025/037 green in emulator |
| T06 | 2 — backend | Group/participant management, invites, revised v2 docs and indexes | Join/date tests pass with two clients |
| T07 | 2 — backend | Authorized idempotent expense create/edit/delete and conflict handling | AT-020/021/034 pass against emulator |
| T08 | 2 — media | Receipt upload proof-of-concept both platforms; lifecycle and Storage rules | AT-022/026/041; no orphan after tested cleanup |
| T09 | 3 — UI | Home/Group two-screen redesign, accessible entry card and dashboard | UI walkthrough + AT-032/036; no tabs |
| T10 | 3 — UI | Multi-currency and joined-person sheets; category/manage sheets | Full golden paths and error states |
| T11 | 3 — UX | English/Hindi/Telugu, sharing, CSV, local sample demo | AT-027/028/031 green |
| T12 | 4 — migration | Dry-run, backup/restore, legacy schema and receipts migration | AT-029/030, audit report, zero unapproved differences |
| T13 | 4 — QA | Two-device integration, offline/online disruption, large data tests | AT-001–045 reports, full staging evidence |
| T14 | 5 — release | Privacy, billing alerts, EAS Android APK, iOS internal signing, store checklist | Owner-approved release gate, links and logs |

Claude may propose ticket order changes **with reasoning**, but must not bypass migration or security gates. Each completed PR should include `Changed`, `Tests run`, `Manual tests needed`, `Known risks`, `Rollback`, and `Screenshots` where UI is involved.

### 12.1 Developer quality rules

- Prefer TypeScript in new logic and schema boundaries (migration of existing `.js` modules only if justified); strict typechecking for touched modules and lint/format in CI.
- Put money, allocation, rate and date logic into pure, independently testable modules; UI components must not implement their own financial arithmetic.
- Use stable IDs, not display names, as foreign keys. Every new record has explicit schema version. No `Math.random()` for security-sensitive invite codes.
- Avoid bare `catch {}` masking persistence failures. No fake timeout-as-success messages. Never overwrite server changes silently.
- Make native module compatibility explicit, especially receipt Storage uploading and SQLite; test Expo SDK versioned docs and Android/iOS builds before shipping.
- Initialize React Native Firebase Auth persistence explicitly and test restart/reinstall behavior. Keep Firebase SDK config distinct from **service account private keys**. Config fields can ship in a client; security comes from Auth/rules/backend validation. Never commit EAS/Apple signing keys or cloud service credentials.
- Include deterministic factories/seed fixtures in staging only. Use separate env config for development/staging/production and make destructive commands require explicit environment selection.
- Add a CI pipeline appropriate to repo size: install, typecheck, lint, unit tests, Firebase emulator rules/integration tests, Android build smoke after relevant changes.
- Preserve use of EAS Cloud Build to support the owner working from an Android phone; document Codespaces path and build command accurately. No undocumented cleanup command involving `rm -rf` or force checkout.

### 12.2 Suggested source layout (do not impose blindly)

```text
trekcents/                    # EXISTING app directory; preserve unless approved
  app.json, eas.json, package.json, package-lock.json
  src/
    app/                      # Home/Group routes if moving to Expo Router per AGENTS.md
    components/               # expense form, dashboard, chips, sheets, status
    features/
      groups/                 # participants / invites / access state
      expenses/               # form / edits / receipts / calculations
      categories/             # deterministic rules, learned mappings
      exports/
    domain/                   # money, allocation, date, validation, entities
    data/                     # SQLite repository, Firebase adapters, outbox
    i18n/                     # en, hi, te
    theme/
  functions/                  # server-side validation / privileged commands
  tests/
    unit/ integration/ rules/ e2e/ fixtures/
  docs/
    ADRs/ MIGRATION.md SECURITY.md RUNBOOK.md QA-REPORT.md
  firestore.rules
  storage.rules
  firebase.json
  PUBLISHING.md
```

Expo Router conversion, if required by the repository's `AGENTS.md`, must be isolated with navigation regression tests. Do not mix old and new routing styles while shipping. Do not generate/edit native `ios/` or `android/` source directories by hand in a Continuous Native Generation project unless an approved native dependency requires a justified exception.

---

## 13. Deployment, costs and release handoff

### 13.1 Firebase and cloud deployment

- Staging and production project IDs, regions, bucket locations, Functions locations and estimated cost must be written in `PUBLISHING.md`; keep Mumbai `asia-south1` Firestore for production unless the existing instance has already been provisioned elsewhere (do not attempt to change region in place).
- This architecture requires Blaze before production use of Cloud Functions and Cloud Storage. Before upgrade/deployment, present expected low/typical/high usage assumptions, budget alerts/quotas, and a rollback/disabling plan. Owner approval required. No claim of permanently free hosting or that a budget alert is a hard spending cap.
- Deploy rules only after emulator deny-tests pass. Production rules must never be broadened merely to “get the app working.”
- Provide owner-safe copy/paste Codespaces commands; include exact expected directory (`trekcents/` inside the GitHub repo, subject to live inspection), current EAS environment variables if required, and how to identify the live Expo project.
- Publish separate commands for `staging` vs `production`, with clear prompts and guardrails. No automatic production data seed.

### 13.2 Build and signing

- Preserve `com.trekcents.app` for Android and iOS, package ownership and existing Android keystore; Android internal `preview` profile must produce `.apk`. Google Play production deliverable is an `.aab` when store submission is authorized. iOS distribution uses appropriate EAS signing/Apple credentials and TestFlight or eligible device internal distribution.
- Build scripts must work on a GitHub Codespace with no owner laptop. Prefer cloud EAS builds, not Android Studio/Xcode requirements on the owner's phone. For this workspace's special Git root/agent socket issue, document verified EAS workaround rather than deleting Codespaces system folders.
- Bump native build numbers, document release notes, create an install guide for Android and a distinct iOS test/install guide. Provide build artifact **links only when actual builds succeeded**.

### 13.3 Release gate / Definition of Done

V2 is **not done** until all are true:

1. Owner has approved the final baseline assumptions and unresolved design decisions.
2. All P0 features implemented without breaking V1 groups; no security “temporary allow all” rules in production.
3. Approved data migration runs successfully with backup, reconciliation and rollback path.
4. Domain tests, Firebase rules/functions tests, Android integration, iOS integration and two-device sync tests have explicit test reports.
5. Offline force-kill/reopen and duplicate-operation tests pass in a signed app.
6. Private receipts deny unauthorized access; no publicly leaked photos or usable invite tokens.
7. UI passes accessibility, languages, dark/light, 320dp layout and first-time user demo.
8. Privacy policy, account recovery/delete/export, Firebase billing and error monitoring are reviewed.
9. Android preview APK is built and installed on a real phone; iOS signed build is tested before asserting iOS-ready.
10. `PUBLISHING.md`, migration guide, test guide, QA evidence and operational runbook are delivered; tool limitations recorded honestly.

### 13.4 Deliverables from Claude

- **Source:** reviewable GitHub feature branch, PR(s), versioned app code, test fixtures and CI.
- **Backend:** Firestore/Storage security rules, validated functions, indexes, schema, documented deployment and tests.
- **Product:** Android APK via EAS, iOS test build when Apple signing available, screenshots of both two-screen journeys, CSV examples, localized resource files, updated design assets as needed.
- **Documentation:** `README.md`, `PUBLISHING.md`, `MIGRATION.md`, `SECURITY.md`, `TEST_PLAN.md`, `QA_REPORT.md`, `PRIVACY_POLICY.md`, cost/permissions checklist and incident recovery instructions.
- **Truthful status:** separate “automated,” “emulated,” “staging-device,” “physical-device,” and “not yet tested.”

---

## 14. Locked product defaults and remaining deployment gates

To avoid implementation paralysis, the following product/design choices are **locked defaults for V2 unless the owner explicitly changes them**:

| Decision | V2.1 baseline |
|---|---|
| Product name/package | TrekCents; preserve `com.trekcents.app` and signing lineage |
| Sharing | Firebase cross-device collaboration plus durable local-first cache/outbox |
| Identity | Anonymous Firebase Auth for low-friction start, explicit RN persistence, optional account linking/recovery before public release |
| Participants vs users | Separate accounting participants from authorized app users |
| Navigation | Home + Group only; task sheets/modals, no bottom tabs |
| Split semantics | Automatic join-date eligibility; explicit subsets intentionally override eligibility after warning; payer may never predate own effective date |
| Group currency | Immutable after first expense; manual FX only; no live rates |
| Receipts | Bytes outside Firestore; authenticated upload transport proven on both platforms before rollout |
| One-person group | Allowed |
| Roles | Owner/editor/viewer enforced, not labels |
| PWA | Deferred |
| AI/Munshi | Deferred |

### Explicit owner gates that still require approval

1. **Billing/deployment:** approve Blaze linkage, budgets and production deployment of Functions/Storage.
2. **Production migration window:** approve when legacy V1 groups may be migrated/cut over and the rollback window.
3. **Recoverable sign-in provider(s):** choose the final account-linking method after Claude verifies current Android/iOS policy and SDK support.
4. **Store/public release:** separate approval for Google Play/App Store submission.

Claude may complete Phase 0 and staging implementation without treating the locked defaults as unanswered questions. It must stop before any gate above that changes billing, production data, production security rules, signing ownership or store publication.

## 15. First message to paste into Claude Code

Copy the following into Claude Code **after attaching this Markdown specification or adding it to the repository as a documentation-only file**:

```text
You are upgrading my EXISTING TrekCents Expo/React Native + Firebase app, not starting a new app.

Use "TrekCents V2 — Product, Design & Engineering Master Specification" as the requirements contract.
Repository: dpchavali1/trekcents. The existing Expo project is under trekcents/ (verify the live layout).
Existing Firebase project: trekcents. Keep app identity com.trekcents.app on Android and iOS.

IMPORTANT: PHASE 0 ONLY. Do not modify application code, Firestore rules, production data, Expo config, signing credentials, or deployment settings yet.

1. Read all repository docs and source files, especially AGENTS.md, app.json, eas.json, firestore.rules, src/firebase.js, src/store.js, src/calc.js, current screens and tests.
2. Compare the live source to this spec. List what already works, what's partially implemented, what's absent, and any conflicts between the spec and what exists.
3. Identify technical unknowns, especially Expo SDK 57 compatibility, Firebase Auth account recovery, durable offline persistence, Firebase Storage upload from React Native, and required Blaze billing.
4. Produce a small architecture/rollout plan; a V1 -> V2 data migration and rollback plan; a Firestore/Auth/Storage security plan; a test matrix traceable to AT-001..AT-045; and a staged implementation backlog mapped to T00..T14.
5. Confirm the locked V2.1 defaults in section 14 and identify only the remaining deployment gates that truly need owner action.
6. Tell me which existing files you would change first, why, and the tests you would run. Give rough effort and likely ongoing cloud costs as ranges with assumptions, not guarantees.
7. STOP AND WAIT FOR MY APPROVAL. No implementation, database writes, force-push, cleanups, or builds in Phase 0.

Once I explicitly authorize Phase 1, implement one small reviewable ticket at a time on a new branch with tests. Never report tests as passed unless run. Never claim to have tested my physical phone without an actual device test. Keep all old group expenses and bill photos safe.
```

After approving Phase 0, use this continuing instruction for each ticket:

```text
Implement only ticket Txx from the approved TrekCents V2 specification. Before edits, state affected files and risks. Use a branch and a small PR, preserve existing behavior, write/execute matching acceptance tests, and show test output. Do not deploy to production or alter live Firebase data. End with: changes, evidence, risks, exact owner actions (if any), and the next suggested ticket. Wait for approval before continuing.
```

---

## 16. Traceability: source versus proposed improvements

**Source-derived requirements:** The uploaded `chalo-split-v1.1-prompt.md` calls for two screens, no bottom tabs, plain-language validation, larger text, four quick picks, expanded/custom expense categories, currency picker/manual rates, late join dates with retrospective sharing, settlement, CSV and WhatsApp sharing, English/Hindi/Telugu, offline entry, and an optional AI Munshi. Its specific worked example is retained in Section 5.3. It also says standalone app data is phone-only; **that is explicitly superseded here by the owner's already-running Firebase-backed TrekCents context** rather than silently treated as compatible.

**Existing-code facts:** The TrekCents repository currently uses Expo/Firebase, Android+iOS identifiers `com.trekcents.app`, Firestore group-code paths, seven existing categories, three bottom tabs, split-all-members calculation, existing bill image storage in Firestore, and a basic timeout-based write wrapper. They are preserved or migrated as described; none are represented as having already met the new V2 acceptance tests.

**New product/engineering recommendations (V2.1 baseline unless gated in Section 14):** Separate identities/participants, authorized invites, trusted backend checks, explicit React Native Auth persistence, Storage-backed receipts through a proven React Native-compatible upload transport, SQLite offline outbox, exact ISO 4217 minor-unit math, revision/conflict protocol, account recovery, staging project, demo mode, security/migration tests and rollout guards. They are engineering designs added to make the implementation viable; they are **not** assertions that the source prompt already mandated them.

### Official technical reference links for Claude to re-check before implementation

- Expo SDK 57 versioned docs: https://docs.expo.dev/versions/v57.0.0/ and changelog https://expo.dev/changelog/sdk-57
- Expo EAS Build and project directory: https://docs.expo.dev/build/ and https://docs.expo.dev/build-reference/build-with-monorepos/
- EAS build archive and `EAS_NO_VCS` / `EAS_PROJECT_ROOT`: https://github.com/expo/fyi/blob/main/eas-build-archive.md
- Firebase JS SDK environment support and React Native caveats (Firestore persistence and Storage uploads): https://firebase.google.com/docs/web/environments-js-sdk
- Firebase anonymous authentication and account linking: https://firebase.google.com/docs/auth/web/anonymous-auth
- Firebase Auth React Native persistence (`initializeAuth` / `getReactNativePersistence`): https://firebase.google.com/docs/reference/js/auth
- Firebase Storage security: https://firebase.google.com/docs/storage/security
- Firebase Storage 2026 billing requirement: https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024
- Expo FileSystem / `expo/fetch` upload APIs: https://docs.expo.dev/versions/latest/sdk/filesystem/
- Firebase local rules tests: https://firebase.google.com/docs/rules/unit-tests
- Firebase Spark/Blaze plan differences: https://firebase.google.com/docs/projects/billing/firebase-pricing-plans

**Document end — V2.1 reviewed baseline. No application files, Firebase rules, production data or deployment settings were modified as part of this requirements review.**
