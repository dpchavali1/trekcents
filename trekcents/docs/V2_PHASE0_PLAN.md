# TrekCents V2 — Phase 0 audit and development plan

**Date:** 2026-10-08 · **Spec:** `TrekCents_V2.1_Claude_Development_Master_Spec.md` (repo root, untracked) · **Branch:** `v2/phase0-plan`
**Status:** Phase 0 only. No app code, rules, Firebase data, Expo config or credentials were changed.

---

## 1. What was inspected

- GitHub `dpchavali1/trekcents`, `main` @ `1a36b7a` (2 commits). App lives in `trekcents/` — layout matches the spec.
- All docs (`AGENTS.md`, `BUILD_STATUS.md`, `FIREBASE_NEXT_STEPS.md`, `PUBLISHING.md`, `PRIVACY_POLICY.md`), config (`package.json`, `app.json`, `eas.json`, `firestore.rules`), and all source under `App.js` and `src/`.
- **Baseline tests:** `node --test tests/*.test.mjs` → **11 pass / 0 fail** (Node 22.22.2, no `node_modules` needed — tests inline the source as data URIs).
- **Not inspected (needs owner access):** live Firebase console (does Firestore exist? which rules are actually deployed? any real data?), Expo/EAS project link and Android keystore, whether any APK has actually been installed and used.
- No CI exists (no `.github/workflows`).

## 2. Spec vs. live code

| Area | V1 today | V2 requirement | Status |
|---|---|---|---|
| App identity | `com.trekcents.app`, slug `trekcents`, EAS `preview` → APK | Preserve | ✅ Keep as is |
| Navigation | Manual `useState` screen switch in `App.js`; Group has 3 bottom tabs (Add / Insights / Expenses) | Home + Group only, sheets, no tabs; `AGENTS.md` mandates Expo Router | ❌ Rebuild (T09) |
| Members | `members: string[]` on group doc, 2–12 people, rules forbid group updates | Participants with stable IDs + join dates, ≥1, ≥20 supported | ❌ Absent |
| Split | `derive()` divides total equally among *all* members | Per-expense allocation, `AUTO_ELIGIBLE` / `EXPLICIT_EQUAL` | ❌ Absent |
| Money | Integer hundredths via `Math.round(n*100)`; fixed 2 decimals; deterministic remainder by member index | ISO exponents (0/2/3), `BigInt`-safe, HALF_UP once, remainder by lexical participantId | 🟡 Partial — good instinct, wrong generality |
| Currency | Symbol `₹/$/€/£` | ISO 4217 group currency + per-expense original currency and typed rate | ❌ Absent |
| Settlement | Greedy, sorted by amount (no stable-ID tie-break) | Greedy with stable ID tie-break, Paid/Share/Balance | 🟡 Partial |
| Categories | 7 categories, regex keywords; `hotel` → Food (spec calls this out) | 14 built-ins, tokenized classifier, custom categories, overrides | 🟡 Rewrite |
| Quick picks | 6 fixed strings | Exactly 4 personalised + More (n) | ❌ Absent |
| Offline | `withTimeout()` reports “It saves when you are back online” after 12 s — a fake success; nothing survives app kill | SQLite + durable outbox, real status states | ❌ Absent, and current UX is misleading |
| Auth / access | **None.** Group code = Firestore doc ID = bearer secret; anyone with it reads/edits/deletes | Anonymous Auth + `access/{uid}` roles enforced in rules/functions | ❌ Absent |
| Group codes | `Math.random()` | CSPRNG, server-issued invites | ❌ Must change |
| Receipts | Base64 JPEG in Firestore `bills/{id}` (~<950 KB) | Cloud Storage via signed upload, metadata doc, status lifecycle | ❌ Absent |
| Edit/delete | Works; hard delete via `Alert` confirm | Revisioned edits, tombstones, conflict UI | 🟡 Partial |
| Export/share | Native Share of plain-text summary; no CSV | CSV (BOM, RFC 4180, injection-safe) + WhatsApp summary w/ Paid/Share/Balance | 🟡 Partial |
| i18n | English only, strings inline | EN / HI / TE keyed resources | ❌ Absent |
| Demo trip | None | Local-only sample trip | ❌ Absent |
| Theme | Light/dark tokens in `src/theme.js`, branded assets | Keep, extend tokens | ✅ Reuse |
| Legacy local keys | `triptally.*` → `trekcents.*` fallback in `store.js` | Preserve until verified safe | ✅ Keep |
| Tests | 3 node tests (calc, branding, config) | Unit + emulator rules + device + 2-device | 🟡 Seed only |
| Tooling | JS only, no lint/typecheck/CI | TS for new logic, lint, CI | ❌ Absent |

## 3. Conflicts and decisions I'm recommending (for T01 ADRs)

1. **Do not reuse the `groups` collection for V2 docs.** V1 rules say `match /groups/{code} { allow get: if true; }`. While V1 APKs still need that rule, any V2 doc stored at `groups/{groupId}` would be readable by anyone who knows its ID. **Recommend a new top-level collection (`v2groups/{groupId}` with the spec's sub-collections)**. Legacy `groups/{code}` stays untouched and read-only until cutover. The spec calls its collection names "suggested", so this is a documented deviation, not a contract break.
2. **Keep the Firebase JS SDK + `expo-sqlite` outbox + Cloud Functions** (the spec's recommended architecture). React Native Firebase (native SDK) would give native Firestore persistence and Storage uploads, but we need the SQLite outbox and idempotent server commands for duplicate prevention and conflicts anyway. Swapping SDKs adds risk without removing that work. I'll record this as ADR-001 and won't spike RNFirebase unless the receipt upload proof of concept fails.
3. **Exact money without a library:** decimal-string rates parsed to scaled `BigInt`, one HALF_UP rounding to the target exponent, then plain integers within `Number.MAX_SAFE_INTEGER`. Hermes supports `BigInt`. Zero dependencies and fully fixture-testable. (ADR-002)
4. **Receipts:** a callable function issues a single-object, short-lived GCS V4 signed upload URL. The client uploads the durable local file with `expo-file-system`'s upload API. A Storage-finalize trigger verifies size, type and sha256, then marks the receipt `READY`. This needs Blaze, so it's built and proven in the emulator/staging only until billing is approved. (ADR-003)
5. **Adopt Expo Router in T09**, since both screens get rebuilt anyway. It also gives deep links for invites (`trekcents://join/<token>`). Not earlier, so we don't mix routing styles.
6. **Test runner:** add `jest-expo` (Expo's standard preset) + TypeScript for new modules. The existing `node --test` files stay green until ported.
7. **Migration rounding fidelity:** V1 gives the leftover cent by *member array index*; V2 gives it by *lexical participantId*. In migration, generate participant IDs whose lexical order matches legacy member order (e.g. `p00-<uuid>`, `p01-<uuid>`). Migrated balances then reproduce V1 to the paisa without a special case.
8. **Legacy rules today allow only 2–12 members and forbid group updates.** These limits don't apply to V2 (it uses its own collection), so no V1 rule change is needed for V2 to work.

## 4. Technical unknowns to verify (start of T01, against live docs)

| Unknown | How it gets resolved |
|---|---|
| `initializeAuth(..., getReactNativePersistence(AsyncStorage))` export path in **firebase@13** | Check firebase docs/changelog; spike + restart test (AT-039) on a dev build |
| `expo-sqlite` API on SDK 57 (sync vs async, transactions) | Expo v57 versioned docs; spike survives force-kill on Android |
| `expo-file-system` upload API on SDK 57 (new `File` API vs legacy `uploadAsync`) | Expo v57 docs; PoC upload to signed URL on Android + iOS |
| Recoverable sign-in provider (Google / Apple / email link) with anonymous linking from the JS SDK in RN | Research; owner gate #3 |
| Node 24.12+ required by firebase@13 (this machine has 22.22) | Owner installs Node 24 LTS (e.g. `nvm install 24`) |
| Current Firebase state: does Firestore exist, which rules are live, any real V1 data? | Owner checks console, or grants read-only access |
| Expo account/project ID and Android keystore ownership | Owner runs `npx eas-cli@latest project:info` |

## 5. Architecture (target)

```
trekcents/                       (existing dir, unchanged location)
  src/
    app/          Expo Router: index (Home), group/[id], join/[token]   (T09)
    domain/       money.ts, allocate.ts, settle.ts, dates.ts, categories.ts, quickpicks.ts, csv.ts  (pure TS, T02/T03/T11)
    data/         db.ts (SQLite migrations), repo.ts, outbox.ts, sync.ts, firebase/*  (T04–T07)
    features/     groups/ expenses/ categories/ exports/
    components/   sheets, chips, status badge, entry card, dashboard
    i18n/         en.json hi.json te.json
    theme/        (existing theme.js moved here)
    legacy/       current V1 screens kept as read-only legacy view until cutover
  functions/      TS callable commands: createGroup, createInvite, redeemInvite,
                  redeemLegacyCode, mutateExpense, mutateParticipant, issueReceiptUpload,
                  onReceiptFinalize, migration tools
  firestore.rules  storage.rules  firebase.json  firestore.indexes.json
  tests/          unit/ rules/ integration/ fixtures/
  docs/           ADRs/ MIGRATION.md SECURITY.md TEST_PLAN.md RUNBOOK.md
```

**Write path:** UI → `repo.addExpense()` writes the SQLite row and the outbox row in one transaction → UI shows "Saved on this phone" → the sync worker calls the `mutateExpense` callable with `clientOperationId` and `expectedRevision` → the function checks auth, role, schema and revision, writes the expense, operation ledger and audit in one transaction → the client merges the server revision and marks it `SYNCED`.
**Read path:** authorized Firestore listeners on `v2groups/{id}/**` → upsert into SQLite → UI reads only from SQLite. Pending local changes overlay server state, so totals include pending items with a badge (AT-044).

## 6. V1 → V2 migration and rollback (summary; full version goes in `MIGRATION.md` in T12)

1. **Backup first:** export `groups/*`, `expenses`, `bills` to a dated GCS export (`gcloud firestore export`) before any write. Restore must be rehearsed in staging.
2. **Dry-run tool** (`functions/migration/dryRun.ts`, Admin SDK, staging copy with anonymized data): per legacy group, compute V1 totals/paid/balances with the *exact V1 algorithm* and V2 results from the mapped data. Output a JSON report; any difference blocks.
3. **Mapping:** `legacyCode → v2groupId` kept in a server-only `legacyMap/{code}`. Members become participants in stored order with order-preserving IDs (§3.7), all effective from the earliest expense date, `RETROACTIVE`. Symbols map `₹→INR, $→USD, €→EUR, £→GBP`. Amounts ×100 → minor units. Categories `shop→shopping, med→medical`, others keep their ID. `categorySource: AUTO|USER` from `catAuto`.
4. **Redemption, not inference:** a V2 user enters the old code → `redeemLegacyCode` gives **editor** access after confirmation. **Ownership** is assigned through a one-time, owner-assisted claim (private beta) and is audited. Two claimants never race into ownership (AT-043).
5. **Bills:** copy base64 → Storage object, verify sha256 and readability, then link metadata. Legacy `bills` docs are **not deleted** until sign-off.
6. **Local device:** on first V2 launch, read `trekcents.groups.v1` / `triptally.groups.v1` and payer keys, then show "Upgrading this group". The step is idempotent and resumable.
7. **Cutover:** V1 rules stay as they are until V2 is installed by all known users. Then the legacy paths become read-only, and later deny. No overnight lockout.
8. **Rollback:** V1 data is never mutated, so rollback = point the app back to the legacy view and disable V2 functions via a server capability flag.

## 7. Security plan (summary; full version goes in `SECURITY.md`)

- Anonymous Auth with explicit RN persistence. Every `v2groups/**` read requires `request.auth != null && exists(access/{uid}) && !revoked`.
- Direct client writes are **denied** for groups, participants, access, invites, operations, audit and receipts metadata. They go through callables that check uid, role, schema, revision and rate limits. Expenses go through the callable too (needed for idempotency and conflicts).
- `storage.rules`: read only if the caller has group access (via `firestore.get` cross-service rules); client writes are denied (uploads use signed URLs only).
- Invites: 128-bit CSPRNG token, stored hashed, with expiry, max uses and revoke. Join is rate-limited per uid and IP.
- Emulator rules tests must include negative cases (unauthenticated, guessed ID, viewer write, revoked editor, expired invite).
- App Check is added after auth works, never as a substitute for it.
- Telemetry redaction test fixture (AT-045).

## 8. Test matrix → tickets

| Tickets | Acceptance tests | Environment |
|---|---|---|
| T02 money/allocation/settlement | AT-001–013 | unit (jest) |
| T03 categories/quick picks | AT-014–018 | unit |
| T04 SQLite/outbox | AT-019, 020, 033, 039, 040, 044 | unit (reducer) + Android dev build kill/relaunch |
| T05 auth/rules/access | AT-023, 024, 025, 037 | Firebase Emulator |
| T06 groups/participants/invites | AT-004–009 (server side), AT-043 | Emulator, 2 clients |
| T07 expense commands/conflicts | AT-020, 021, 034 | Emulator |
| T08 receipts | AT-022, 026, 041 | Emulator + staging, Android + iOS |
| T09 Home/Group UI | AT-032, 036 | Device |
| T10 currency/people/category sheets | AT-007, 010, 013, 015–018 (UI) | Device |
| T11 i18n/CSV/share/demo | AT-027, 028, 031 | unit + device |
| T12 migration | AT-029, 030 | staging copy |
| T13 QA | AT-001–045 full report, AT-035, 038, 042, 045 | staging + physical devices |
| T14 release | release gate §13.3 | signed builds |

## 9. Backlog and order

I'm keeping the spec's order with one change: **T00b (tooling)** comes before T02, so every later ticket lands with typecheck, lint and CI.

| # | Ticket | First files touched | Effort (focused dev-days) |
|---|---|---|---|
| T00 | Audit (this doc) | `docs/V2_PHASE0_PLAN.md` | done |
| T00b | Tooling: Node 24 pin (`.nvmrc`, `engines`), TypeScript, ESLint via `expo lint`, `jest-expo`, GitHub Actions (install/typecheck/lint/test) | `package.json`, `tsconfig.json`, `.github/workflows/ci.yml` | 1 |
| T01 | ADRs 001–004, v2 schema types (`src/domain/types.ts`), ISO currency table, fixtures for AT-001–013 | `docs/ADRs/*`, `src/domain/currencies.ts`, `tests/fixtures/*` | 1–2 |
| T02 | Exact-money engine, allocation, join dates, settlement | `src/domain/{money,allocate,settle,dates}.ts` | 2–3 |
| T03 | Classifier (14 cats), overrides, quick picks | `src/domain/{categories,quickpicks}.ts` | 2 |
| T04 | SQLite schema, repo, outbox state machine, retry | `src/data/*` (+ `expo-sqlite`) | 4–6 |
| T05 | Staging project, Emulator config, Auth persistence, rules, access model | `firebase.json`, `firestore.rules`, `storage.rules`, `functions/` scaffold | 3–4 |
| T06 | Group/participant/invite commands + indexes | `functions/src/{groups,invites}.ts` | 3–4 |
| T07 | Idempotent expense commands, revisions, conflicts | `functions/src/expenses.ts`, `src/data/sync.ts` | 3–5 |
| T08 | Receipt PoC → lifecycle | `functions/src/receipts.ts`, `src/data/receipts.ts` | 3–5 |
| T09 | Expo Router, Home + Group, entry card, dashboard, status badges | `src/app/*`, `src/components/*` | 5–7 |
| T10 | Currency/rate, add-person/join-date, category sheets | `src/features/*` | 4–5 |
| T11 | i18n EN/HI/TE, CSV, WhatsApp summary, demo trip | `src/i18n/*`, `src/domain/csv.ts` | 3–4 |
| T12 | Migration dry-run, backup/restore, legacy redeem | `functions/migration/*`, `docs/MIGRATION.md` | 3–5 |
| T13 | Two-device, offline, scale QA | `docs/QA_REPORT.md` | 4–6 |
| T14 | Privacy, billing alerts, builds, store checklist | `PRIVACY_POLICY.md`, `PUBLISHING.md` | 2–3 |

**Total: ~44–66 focused dev-days**, plus owner time for device testing, translations review (Hindi/Telugu native speakers) and store work. Calendar time depends on how often you review PRs. T02 and T03 need no cloud access and can start right after approval.

**Milestones** (spec §0 release profiles):
- **Staging Alpha** = T00b–T08 + basic T09 (emulator/staging only).
- **Private Beta** = through T12 on staging + opt-in production migration (gates 1 & 2).
- **Public** = T13–T14 + recovery sign-in (gate 3) + store approval (gate 4).

## 10. Rough ongoing cloud cost (assumptions, not guarantees — re-check pricing at billing approval)

| Scenario | Assumption | Likely monthly |
|---|---|---|
| Private beta | ≤10 groups, ≤20 users, ~1k expenses/mo, ~300 receipts @ ~300 KB | **~$0** (within Blaze no-cost tiers) |
| Small public | ~500 active groups, ~20k expenses/mo, ~10k receipts/mo, receipts kept 1 yr (~30–40 GB) | **~$2–15** (mostly Storage GB + egress) |
| Spike/abuse | Invite/join spam, bulk uploads | Unbounded without quotas → budget alerts + per-uid rate limits + upload size caps are mandatory; a budget alert is **not** a hard cap |

EAS: free tier covers occasional preview builds; frequent builds may need a paid plan. The Apple Developer Program is $99/yr for iOS distribution.

## 11. Locked defaults (spec §14) — confirmed, no questions

Name/package kept · Firebase collaboration + local outbox · anonymous Auth with RN persistence · participants ≠ users · Home + Group only · join-date auto splits with explicit override, payer never before join date · group currency immutable after first expense, manual FX only · receipts outside Firestore · one-person groups allowed · owner/editor/viewer enforced · PWA deferred · AI deferred.

## 12. Owner gates and actions

**Gates (I will stop before each):**
1. Blaze billing + budget alerts + deploying Functions/Storage (staging *and* production).
2. Production migration window and rollback window.
3. Recoverable sign-in provider choice.
4. Store submission.

**Needed from you before/at T05 (not blocking T00b–T03):**
- Install Node 24.12+ locally (or confirm you build in Codespaces).
- Tell me whether V1 has **real data in production** that people care about. This sets how much rigor T12 needs now and when the old open rule must be closed.
- Create a separate Firebase project for staging (e.g. `trekcents-staging`) and add me via `firebase login` in this terminal. Emulator-only work doesn't need it.
- Confirm the Expo account/project that owns the Android keystore.
