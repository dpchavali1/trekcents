# UX 9+ and Admin: Phase 0 audit

Spec: `docs/MoniSplit_UX_9Plus_Admin_Master_Design.md` (baseline `2bdfbd1`). Audit only: no code changed, nothing built, tested or deployed.
Paths are relative to `trekcents/` (the app root). `CI` lives at `../.github/workflows/ci.yml` (repo root). Line numbers are as of `2bdfbd1`.
Not verified here (needs a run): CI green, device behaviour, TalkBack/VoiceOver, Hindi/Telugu clipping.

Headline: most of spec sections 4-5 already exists. The spec's own premise ("Home ... group cards", "multi-transaction ... should become polished") understates the
code. The true gaps are Home net position, the Share batch loop, light first-run coaching, web two-column layout, support diagnostics, and the entire admin product.
The admin product is the only large, risky piece; it is also the piece that least needs to happen before 1.0.

## 1. Requirement-group status

### Mobile

| Group | Status | Evidence | Gap (only what is missing) |
|---|---|---|---|
| Home: actionable cards | PARTIAL | `src/features/groups/GroupCard.tsx:29-62` shows name, people, currency, **Total** as hero, latest expense, sync badge via `groupStatus` (`StatusBadge`). `HomeGroupCard` (`src/data/groups.ts:11-25`) has no balance field. | Net position per card ("You owe / get back"), "N payments to settle", attention badge for pending requests/claims. `homeCards` (`groups.ts:121`) is a loop of per-group reads; adding balances means calling the existing settle/summary domain per group (`repo.groupDashboard`, used `GroupScreen.tsx:130`). No schema change, but cost scales with group count: measure on `tests/data/scale.test.ts` pattern. |
| Home: What's New | DONE | `WhatsNewCard.tsx:9-35` once per release, dismissible, `whatsNewStore.ts`. `HomeScreen.tsx:76`. | Spec asks it never displace urgent actions: it sits above New/Join buttons today. Only matters once an attention card exists. |
| Home: empty state | PARTIAL | `HomeScreen.tsx:90-95` copy only; New group/Join buttons are above it (`:78-81`). | No CTA inside the empty card (spec 4.10). Trivial. |
| First-run / coaching | MISSING | `SignInGate.tsx` + `WhoAreYou.tsx` exist; no contextual coach strings (grep for the spec's example lines: none). | Three one-line coaches (first group, first expense, after first manual expense) gated by a local "seen" key. Reuse the `whatsNewStore.ts` pattern. |
| Group header: action first | PARTIAL (mostly DONE) | `Dashboard.tsx:45-70` hero "You owe / You get back / settled up" (a11y label `:48`); `:71-109` "Who pays whom" with Mark as paid / Remind / Request in app (`:79-98`). Acceptance "record a suggested settlement from the group summary" is already met. | Balance sits below a button strip (Invite, People, Requests, Activity: `GroupScreen.tsx:303-314`) and a possible notices stack. Reorder so the hero is first; rename "Mark as paid" only if copy review agrees (it avoids implying MoniSplit moves money: `Dashboard.tsx:109`). |
| Persistent Add expense | DONE | Bottom bar `GroupScreen.tsx:398-402` (`testID open-entry`), hidden only while the entry card is open. | "Review shared expense" swap on the primary action: **moot**, `ShareInboxGate.tsx` routes straight into the share screen (title already "Review shared expense", `ShareImportScreen.tsx:547`). Confirm with owner (Q7). |
| Expense form disclosure | DONE (small gaps) | `ExpenseForm.tsx:260-262` split is a single "Change" row (advanced shapes live in `SplitSheet.tsx`); foreign currency is a link until used (`:156-162`); several payers gated (`:127`); itemize gated by flags (`ItemizePanel.tsx`, `receiptItemization` default off, `src/config/features.ts:11`). | Nothing structural. First-viewport audit on a 360x640 device is a QA item, not code. |
| Smart defaults | PARTIAL | Last payer: `ShareImportScreen.tsx:227,368`, `GroupScreen.tsx:119`. Merchant to group / category memory with preselect threshold: `ShareImportScreen.tsx:191-216` (`merchantMemory` flag), `src/share/merchants.ts`. Quick picks: `src/domain/quickpicks.ts`. Item memory: `itemMemory.ts`. | No "suggested" marker in the manual form; no HIGH/MEDIUM/LOW tiering outside Share; no remembered split style; no participants-per-merchant. Keep local-only. |
| Share review, <=2 taps | DONE | `ShareImportScreen.tsx:606-612` `oneTap` requires HIGH amount, same currency, merchant, no duplicate/alternatives/refund/receipt; card at `:683-688` with `share-quick-add` and `share-quick-edit`; `autoSubmit` on `quick` step (`:546`). Duplicate step `:558-574`. Telemetry-free `reportShareEvent`. | Spec 4.7 shows group/category/payer/split on the card; check the card renders those four lines (read `:683-692`). Likely copy only. |
| Multi-transaction batch | PARTIAL | List with checkboxes `MultiShareList.tsx:25-44`; "N expenses found", Select all/Clear, "Add selected (n)" `ShareImportScreen.tsx:500-526`; per-item "Review expense i of n", skip/stop `:445-468`. | (a) **Contradiction:** list header says "Nothing is selected by default" (`MultiShareList.tsx:9`); spec mock pre-ticks (Q3). (b) Each item opens the full review step; no compact "Add & next" card reusing the one-tap card. (c) Final "3 expenses added" summary: verify. |
| Receipt UX | DONE / PARTIAL | Mismatch banner with Use/Keep and digit-swap hint: mobile `BillTotalNote.tsx:10-23`, web `ReceiptTotalCheck.tsx` + `ExpenseDialog.tsx:344`; logic `src/domain/receiptTotal.ts`. Designed in `docs/RECEIPT_CHECK_DESIGN.md` (shipped). | (a) Spec wants a positive "Receipt total found ✓" line; the shipped design (item 6) deliberately shows nothing on match (Q4). (b) "N possible items found, split by item" prompt: itemization is flag-off by design. |
| Empty states | PARTIAL | `ExpenseList.tsx:87` ("Use Add expense to record the first one"), `:166` filtered-empty; Home `:90`; web `Group.tsx:573-574` has a clear-filters button. | Mobile list has text, no button; Share-tip line absent. |
| Motion | PARTIAL | `useReduceMotion` `src/theme/motion.ts:6`, honoured in `Sheet.tsx:32,40`, `PhotoZoomModal.tsx:18,99`, `ui.tsx:27`; `LayoutAnimation` helper `motion.ts:19`. | Card insertion after Add and balance transition not wired. Non-blocking OCR notice exists (`ShareImportScreen.tsx:658`). Low priority, easy to over-do. |
| Accessibility | PARTIAL | 25 `accessibilityRole` uses; labels on cards (`GroupCard.tsx:36`), dashboard hero, multi-list checkboxes (`MultiShareList.tsx:41-44`); no `maxFontSizeMultiplier`/`allowFontScaling` caps (good: OS scale is honoured); i18n coverage test `tests/ui/i18nCoverage.test.ts`. | Unproven on devices: max font, TalkBack/VoiceOver, Hindi/Telugu, landscape, predictive back. `docs/DEVICE_QA_CHECKLIST.md` is the vehicle; this is manual QA, not code. |
| Support diagnostics (Settings) | MISSING | `src/data/diagnostics.ts` is an event-code reporter (`reportDiagnostic`, allowlisted names, `:1-14`), not user-facing. Settings sections: `SettingsSheet.tsx:258-264`; "Data and sync" `:397`. | New "Copy support diagnostics" action. Inputs available locally: app version (`app.json` 1.0.0 / versionCode 1 / buildNumber 1), env name (`src/data/environment.ts`), pending count (`pending` in Settings), `PRAGMA user_version` (`src/data/db.ts:163`), push registered flag, feature hash. Truncated uid. Must reuse the allowlist discipline of `diagnostics.ts`. |

### Web

| Group | Status | Evidence | Gap |
|---|---|---|---|
| Two-column workspace | MISSING (Home has it) | Home grid `web/src/styles.css:92` (`1.65fr / .9fr`). Group page is tabbed single column: `Group.tsx:123-151` (hash tabs, all panels mounted); no desktop grid for group. | Desktop grid for Group: list left, summary/transfers right (sticky). CSS plus restructuring of `Group.tsx` (693 lines). Must keep the 320px and largest-text e2e (`web/e2e/layout-a11y.spec.ts:32,86`). |
| Search + filters | MOSTLY DONE | Always-visible search `Group.tsx:499-501`; Filters panel with category, payer, involved, period, flag, date range, amount range, currency `:510-557`; active chips with remove `:566-567`; clear-all `:570`; filter state in React state. | Quick-filter chips (This month, Food, Paid by me, Has receipt, Needs attention) are the existing selects pre-set: `period`, `flag` exist. "Remember during the session": filters live in component state and persist while mounted (panels stay mounted `:123`); not across route change. |
| Receipt side by side | PARTIAL | `ZoomableImage.tsx` (wheel/pinch/drag, +/-/0 keys, buttons); viewer is a modal `ReceiptStatus.tsx` `PhotoViewer` using `useDialog`. Mismatch note in the editor `ExpenseDialog.tsx:344`. | Rotate: missing (`zoom.ts` has none). Side-by-side detail pane: missing (modal today). `ExpenseDetail.tsx` (44 lines) is the natural host. |
| Desktop editor | PARTIAL | `ExpenseDialog.tsx`: advanced split gated `:167-169`, `<details class="more-options">` `:410-446`, several payers gated `:193-194`. | Two-column Basic/Split/Advanced layout inside the dialog. Optional; the progressive disclosure the spec wants is mostly there. |
| Keyboard shortcuts | PARTIAL | Escape/Tab trap/restore focus `useDialog.ts:25-39`; tab arrows/Home/End `Group.tsx:151`; account menu Escape `Layout.tsx:50`; zoom keys. | `/` and `N` shortcuts MISSING (no global key handler; grep). Must ignore when focus is in an input/contenteditable/dialog. |
| Lazy OCR | DONE | `web/src/receipts/ocr.ts:1-17` dynamic `import('tesseract.js')`, self-hosted `/ocr`, `workerBlobURL:false` (CSP-compatible); routes lazy `router.tsx:12-17`. | Nothing. |
| 1,000-row performance | PARTIAL | Pagination via `rows.slice(0, limit)` `Group.tsx:329`, `PAGE_SIZE`, filter in `useMemo` `:284-291`. | No benchmark proves <100 ms at 1,000 rows. Add a vitest timing test before claiming; windowing probably unnecessary because of paging. |
| 320px / large text / 3 browsers | DONE | `playwright.config.ts` projects chromium/firefox/webkit; `layout-a11y.spec.ts` 320px light+dark axe and largest-step row. Last commit `2bdfbd1` is exactly this. | Nothing. |

## 2. Admin: what exists, what is new

### 2.1 Existing building blocks (reuse, do not rebuild)

| Capability | Where | Notes for admin |
|---|---|---|
| Feature flags, client | `src/config/features.ts:6-18` (11 flags), `EXPO_PUBLIC_FEATURES` build override `:36`, remote off-list `setRemoteOff :55`, `isEnabled :64` | Remote can only turn **off**. Web mirrors with `isEnabled` (`web` imports). |
| Kill switch, server | `worker/wrangler.toml` var `FEATURES_OFF` (prod ""), `FEATURES_ON` ("advancedSplits,recurringExpenses,settlementRequests"); `worker/src/config.ts:10-21`; `GET /v1/config` public, `max-age=300` | Plain Worker **vars**: changing needs `wrangler deploy`. `serverAccepts` is synchronous and called from handlers (`expenses.ts`, `recurring.ts`, `settlementRequests.ts`). |
| Worker diagnostics | `worker/src/log.ts:5-26` allowlisted events/fields, values regex-limited | Admin "health" should be built from D1 counts and structured logs, not new free-form logging. |
| Audit | `audit` table (`0001_init.sql:51-54`): `group_id NOT NULL`, per-group, written via `auditStmt` (`membership.ts`). **Not** immutable (no triggers), not admin-scoped | Keep as group history. Admin needs its own `admin_audit`. Do not reuse. |
| Sweeps and cleanup | `index.ts:51-55` cron `17 3 * * *`: `cleanupReceipts` (`receipts.ts`), `sweepRequests` (`membership.ts:732`), `cleanupExpiredAuth` (`cleanup.ts:9-20`: sessions, nativeSessions, authFlows, emailCodes, linkCodes, recoveryCodes, rateLimits). Push-token stale delete `push.ts:186`. Invites: `revokeInvite` `invites.ts:90`. | Return counts already (`Record<string, number>`); good for "rows changed". Not dry-run capable: need a `dryRun` variant (SELECT COUNT with same predicate). |
| Rate limits | `worker/src/ratelimit.ts` D1 fixed window; Google start limits `google.ts` | Reusable for admin login. |
| Sessions | Web: `webauth/session.ts` (hashed id, idle 7d, absolute 30d, HMAC CSRF); native: `nativeSession.ts` (rotating refresh, reuse detection, revoke `:56`); `revokeSession`. Account disable: `web_identities.disabled_at` checked in `session.ts:36` | Revoke-all-sessions for a uid = UPDATE on `web_sessions` and `native_sessions`; needs a new function (existing ones revoke one id). Account lock today only covers web identities: verify native/device path before promising "lock account". |
| Google verification | `webauth/google.ts:30-50` `verifyGoogleIdToken` (RS256 via JWKS, aud, nonce, iss, exp, email_verified), PKCE flow in `auth_flows` (`:62-111`) | Reusable core. Limits: `GoogleClaims` drops `hd`; redirect URI hard-coded to `<origin>/api/v1/auth/google/callback` (`:57`); client id/secret are the consumer ones (`env.ts:20-21`); `consumeGoogleFlow` ends in consumer `upsertIdentity`. Refactor = extract a verifier taking `{clientId, redirectUri, requireHd}`; do not fork. |
| Deployment | `scripts/deploy.sh` (staging/prod, prod requires successful CI run for the SHA via `gh`, `:47-54`); per-env D1/R2/secrets in `wrangler.toml` | Release registry can be fed from here (see 2.3). |
| Hosting | One Worker `trekcents-api` serves `monisplit.com` + `www`, `[assets] ../web/dist` SPA fallback, `run_worker_first = ["/v1/*","/join/*","/api/*"]`; `/api` prefix stripped then handled (`index.ts:46-50`); staging `staging.monisplit.com` | Cookies are `__Host-` (`cookies.ts:1-2`) so a different hostname gets fully separate cookies. |
| CSP / headers | Static: `web/public/_headers` (`default-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`); API: `webauth/headers.ts` (no-store, nosniff, no-referrer, HSTS, CORP same-origin) | Same-origin only, no CORS. Admin gets its own `_headers`. |
| Tests | Worker vitest (`worker/test/*.test.ts`, miniflare D1/R2, `apply-migrations.ts`), `wrangler.e2e.toml` | Admin tests slot in unchanged. |

### 2.2 Must be new

- `/admin-api/v1/*` router, admin session/CSRF, role gate, `admin_audit` writer wrapped around every mutation (route table, not a free-form dispatcher).
- Admin auth (Google OIDC + allowlist), roles, re-auth/step-up, idempotency-key store for destructive calls.
- Read models: health counters, account lookup by exact email (`web_identities.normalized_email` is plaintext, lookup is cheap; `devices.uid` for device-only accounts), group lookup, support snapshot (role, revision, pending ops are **client-side**, so the server can only show server revision and `operations`/`changes`; "local revision / pending operations" from spec 15 cannot come from the server: Q9).
- Integrity checker (read-only) over `groups/participants/expenses/changes/receipts/access`.
- Missing server capability: **whole-group deletion does not exist** in the Worker (only `deleteAccount` `membership.ts:770` and member removal). Spec 22 needs a new D1+R2 purge job, which is consumer-data-destroying code with no precedent here. Largest single risk.

### 2.3 Architecture recommendation

**Separate Worker `monisplit-admin` (+ `-staging`)**, same D1 databases bound, imports shared modules from `worker/src` (crypto, ratelimit, log, google verifier, cleanup/sweep functions). Reasons:
1. `[assets]` allows one directory per Worker; host routing inside `trekcents-api` would need the consumer SPA never served on `admin.` and vice versa, easy to get wrong.
2. Consumer Worker stays untouched and stays unreachable from the admin hostname, so the "consumer credentials cannot access admin API" criterion holds by construction (different host, different secrets, `__Host-` cookies do not cross).
3. Admin secrets (`ADMIN_SESSION_SECRET`, admin Google client, optional `CF_API_TOKEN`) never exist in the consumer Worker.
4. Cost: D1 has no per-table permissions, so the admin Worker can write every table. Mitigation: only the fixed route table touches data; no SQL passthrough; tests assert every mutating route writes `admin_audit`.
5. Cron stays in the consumer Worker; admin "run job" calls the same exported functions with a `dryRun` flag.

Alternative if the owner prefers one Worker: host check as the first line of `fetch`, `admin.` requests never reach `route()`, and assets split via `run_worker_first` for `admin.*`. Rejected for blast radius, not feasibility.

**Auth choice:** put **Cloudflare Access** (Zero Trust) in front of `admin.monisplit.com` as the MFA/allowlist gate, and still verify the Access JWT (`Cf-Access-Jwt-Assertion`, team domain + AUD) in the Worker, plus the app's own Google-OIDC login bound to a stored `sub`. Defence in depth; the spec only mentions OIDC. Needs owner confirmation (Q1, Q2). If the owner has only a personal Gmail (no Workspace), `hd` cannot be required, and the server cannot see MFA (Google ID tokens carry no reliable `amr`), so the allowlist must be by Google `sub`, and Access/2SV enforcement is the MFA control.

**Isolation:** staging admin = `admin-staging.monisplit.com` or `admin.staging.monisplit.com` bound to the **staging** D1 only, with its own OAuth client and secrets; production admin must have no binding to the staging DB and vice versa. Add an `ENVIRONMENT` check like consumer tokens (`env.ts:36`) into the admin session claim.

**CSP (admin `_headers`):** `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'self' https://accounts.google.com; frame-ancestors 'none'`; `Cache-Control: no-store` on all admin API; `X-Robots-Tag: noindex`; no link from consumer web (`web/` has no reference; add a test). Origin check on mutations as `requireAnonymousPost` does (`routes.ts:99-103`), CSRF as `session.ts:51-54`.

### 2.4 D1 migrations (current last: `0017_auth_flow_uid.sql`; next is `0018`)

Additive only, one file per phase so a rollback never needs a destructive reverse. All shared with the consumer Worker because both bind the same DB; old consumer code ignores new tables.

| File | Phase | Tables |
|---|---|---|
| `0018_admin_foundation.sql` | 3 | `admin_users` (admin_id, google_sub UNIQUE, role, disabled_at, created_by; spec's `admin_identities` + `admin_roles` collapse to one row-per-admin; role history lives in audit), `admin_sessions` (hashed id, expires, `reauth_at`), `admin_audit` (autoincrement id, ts, admin_id, role, action, target_type, target_id, reason_code, reason_text<=200, before_json, after_json, request_id, `prev_hash`, `row_hash`) with `BEFORE UPDATE`/`BEFORE DELETE` triggers `RAISE(ABORT)`, `admin_idempotency` (key, admin_id, action, result, expires). Triggers stop bugs, not a hostile deploy: say so; a hash chain makes tampering detectable. |
| `0019_support.sql` | 4 | `support_cases`, `support_case_events` (no free-text body beyond a short note; validator rejects amounts/emails), `account_locks` (uid, locked_at, reason, expires_at, admin_id) |
| `0020_maintenance_deletion.sql` | 5/6 | `maintenance_runs`, `deletion_jobs` (state REQUESTED/SCHEDULED/CANCELLED/RUNNING/DONE/FAILED, `run_after`), `release_registry`, `feature_overrides` |

Existing `audit` stays. Do not add an admin role to `access` (spec 33; confirmed `access` is group membership, `0001_init.sql:14`).

### 2.5 Dangerous actions (all need preview, confirm, reason, idempotency key, audit; items marked R also re-auth)

| Action | Min role | Notes |
|---|---|---|
| Revoke one / all sessions for uid | SUPPORT_OPERATOR (R for all) | New function over `web_sessions`+`native_sessions`; push tokens remain until separately cleaned |
| Revoke invite | SUPPORT_OPERATOR | Existing `revokeInvite` takes `uid`+owner check (`invites.ts:90`): needs an admin variant that skips the group-role check and writes `admin_audit`; do not call the consumer function with a spoofed uid |
| Force push-token cleanup | SUPPORT_OPERATOR | `DELETE FROM push_tokens WHERE uid=?` |
| Lock / unlock account | SECURITY_ADMIN (R) | Must be enforced in the **consumer** auth path (`resolvePrincipal`, `webauth/session.ts`, `nativeSession.ts`, device-secret auth): a hot-path change to the consumer Worker |
| Kill feature (FEATURES_OFF) | OPERATIONS_ADMIN (R) | Needs `feature_overrides` read in `config.ts`; see Q5 |
| Run maintenance job (execute) | OPERATIONS_ADMIN | Dry run first, same predicate |
| Schedule / cancel group deletion | OPERATIONS_ADMIN (R, cool-off) | New capability; deletes D1 rows + R2 objects; unrecoverable after RUNNING |
| Schedule account deletion | OPERATIONS_ADMIN (R) | Reuse `deleteAccount` semantics (`membership.ts:770`: ownerless confirmation, tokens, sessions) |
| Admin role changes / break-glass | SECURITY_ADMIN (R, second admin) | Self-escalation blocked; last SECURITY_ADMIN cannot be removed |

Explicitly not built: SQL console, impersonation, receipt browser, ledger edit, token viewer, bulk export, silent prod feature enable.

## 3. Security and privacy implications; constraints to preserve

| Constraint (spec 36) | Where it lives | Risk from this work | Guard |
|---|---|---|---|
| Exact-money engine | `src/domain/money.ts`, `allocate.ts`, `settle.ts`, ADR-002 | Home net position tempts new arithmetic | Derive only from `settle`/`groupDashboard`; integers only; add a jest test comparing card vs dashboard; integrity checker reuses `domain/*` not new math |
| SQLite/outbox | ADR-001, `src/data/outbox.ts`, `db.ts` `user_version` | Diagnostics/Home reads must not write; no new local migration needed for Phase 1 | Spec says "no accounting-schema changes": agree. Coach "seen" keys go in the existing key-value/AsyncStorage store, not new tables |
| Authorization | `worker/src/access.ts`, role checks per handler | Admin invite revoke / deletion bypass role checks by design | Separate Worker + route table + `admin_audit`; never call consumer handlers with a forged uid |
| App lock | `src/security/AppLockGate.tsx`, `appLock.ts` | Copy-diagnostics and coach UI must sit behind it | They live in Settings/Home which are already inside the gate; add a test like `tests/ui/security.test.tsx` |
| Local processing | `src/share/*`, `web/src/receipts/ocr.ts` | "Read on this device" copy must stay true; admin must never receive OCR text | No new network call from share/OCR; admin has no receipt endpoints; `log.ts` allowlist unchanged |
| Kill switch | `config.ts`, `features.ts` | D1-backed overrides could make `/v1/config` or `serverAccepts` fail closed/open on DB error | Overrides only add to the off-list; on read failure fall back to the var; client rule "off only" unchanged (`features.ts:46-52`) |
| Account isolation | `docs/IDENTITY_ISOLATION_DESIGN.md`, `webauth/identity.ts`, `ENVIRONMENT` claim | Admin lookup by email must not merge or reveal linked accounts; admin Google `sub` must never become a consumer identity | Separate `admin_users`; exact-match only; mask email in responses; no `web_identities` insert from admin |
| Expo CNG / iOS committed | `AGENTS.md`, `plugins/`, `ios/` | Phase 1 is JS-only | No `expo prebuild` for iOS; no new native module; any new dependency via `npx expo install`; no `eas.json` |
| Privacy posture | no analytics by design | Admin "metrics" slide into surveillance | Only operational counters (spec 27); no per-user spending; support snapshot excludes descriptions, amounts, names, emails (masked), receipt data |
| Store declarations | `docs` privacy policy, data-safety | Admin console processing of email/uid is already "account data"; new retention of `admin_audit` and `support_cases` | Update privacy policy retention wording before Phase 4 ships (cases may reference user email) |

## 4. Risks, conflicts, open questions

### 4.1 Spec statements that conflict with the repo or other docs

1. "Home ... Updated 12 min ago", "3 payments to settle", "Remind": Home has no balance data (section 1); group-level Remind already exists (`Dashboard.tsx:95-98`).
2. Spec 4.8 pre-checked batch list vs shipped "Nothing is selected by default" (`MultiShareList.tsx:9`). A deliberate safety choice.
3. Spec 4.9 shows "Your amount ✓" on match vs `RECEIPT_CHECK_DESIGN.md` item 6 (show nothing on match). Both can be satisfied by a quiet one-line confirmation, but it is a decision.
4. Spec 18 table lists "Multiple payers: Server accepts ?". Server gate is `advancedSplits` (`worker/test/multi-payer.test.ts:1`); there is no separate `multiplePayers` server flag. Server accepts only three names (`wrangler.toml` `FEATURES_ON`); the client has 11 flags, so "Server accepts" is n/a for most rows.
5. Spec 18 "Do not make production Worker variables directly editable" plus emergency fast path: today the only kill path is editing `wrangler.toml` and redeploying (`deploy.sh` requires green CI for prod, `:47-54`). A "fast path" needs the new D1 override table; there is currently no runtime path at all.
6. Spec 19 wants live Android versionCode / iOS build / "last successful CI" / Worker version in admin. None are queryable from the Worker without a Cloudflare/GitHub API token in the admin Worker. `app.json` shows `versionCode 1` / `buildNumber 1`; store state is manual. Recommend `deploy.sh` writes a `release_registry` row (SHA, env, time, migration count, flag sets) after a successful deploy; store versions are entered by hand in admin.
7. Spec 28 example "Database schema: 17" matches D1 migration count today but a phone's own number is local `PRAGMA user_version` (`db.ts:163`). Show both, named differently.
8. Spec 4.2 "mandatory sign-in": server flag `REQUIRE_SIGN_IN` is declared (`env.ts:31`) but is **not set** in `wrangler.toml`; enforcement is therefore client-side (`SignInGate.tsx`) unless set as a dashboard var. Check before assuming (affects Phase 1 copy only).
9. Spec 13/16 "masked group name": group names are plain text in D1; masking is UI-only policy.
10. Spec 15 support snapshot includes "local revision, pending operations, last sync error": these exist only on the phone (outbox), not on the server. The user-pasted diagnostics (spec 28) is the only source (Q9).
11. Spec 29 "verify latest Expo 58 APIs" is Phase 0 scope but Phase 1 uses no new Expo API. Installed `expo ~58.0.14` (`package.json`). `LayoutAnimation`/`AccessibilityInfo` already used. Nothing to verify until a dependency is added.
12. Spec 10 "Google Workspace": MoniSplit's Google client is a consumer OAuth client; whether a Workspace exists for `monisplit.com` is unknown (Q1).

### 4.2 Questions for the product owner (recommended default in brackets)

1. Is there a Google Workspace on `monisplit.com`, or only personal Gmail? [Assume personal Gmail: allowlist by Google `sub`, enforce MFA with Cloudflare Access.]
2. Approve Cloudflare Access in front of the admin host? [Yes; it is free for small teams and gives MFA/IP/country policy without code.]
3. Batch list: preselect HIGH-confidence, non-duplicate rows, or stay "none selected"? [Stay none-selected for 1.0; revisit with usage evidence. Add the compact "Add & next".]
4. Receipt match: show a quiet "Receipt total matches ✓"? [Yes, one line, no banner.]
5. Runtime kill switch: build D1 `feature_overrides` read by `/v1/config`, or keep deploy-only for now? [Keep deploy-only until after 1.0; admin shows read-only flags first.]
6. Home attention card: which signals count (pending approval, claim to review, settlement request, unsynced, unpaid balance)? [Pending approvals/claims/settlement requests only; balances stay on the group row.]
7. Is the "Review shared expense" badge on Add expense still wanted given Share routes straight to review? [Drop it.]
8. Whole-group deletion: allowed at all, who can trigger, cool-off length, what about members' exports and phones' local copies? [Not before 1.0; 7-day cool-off, owner request or privacy-process only.]
9. Support loop: is user-pasted diagnostics (spec 28) acceptable as the only client-state source? [Yes; no server-side client telemetry.]
10. Admin staging/prod hostnames and who are the first admins? [`admin.monisplit.com` and `admin.staging.monisplit.com`; owner only, one SECURITY_ADMIN.]
11. Retention for `admin_audit` and closed `support_cases`? [Audit 2 years, cases 12 months after close; update privacy policy.]
12. Web 9.2-9.4 and mobile 9.4 targets: who scores? [Define as the acceptance checklists in spec 30-32, not a number.]

### 4.3 Other risks

- Consumer hot path edits (account lock, feature overrides) are the only admin-driven changes to code serving real users; keep them to separate, flag-guarded commits with worker tests (`security-regressions.test.ts` style).
- Scope: the admin product is roughly the size of the whole web app; do not start it while launch hardening is open.
- `Group.tsx` (693 lines) and `ShareImportScreen.tsx` (701 lines) are already large; Phase 1 and 2 changes should extract components first, not grow them.
- `main` has no branch protection (`deploy.sh:47`): keep per-slice commits small and green.
- Existing e2e harness (`scripts/e2e.sh`, `worker/wrangler.e2e.toml`) will need an admin variant for Phase 3.

## 5. Delivery order

Sizes: S <= 1 day, M 2-4 days, L > 4 days. "Pre-1.0 safe" = JS/copy-only, no server, no schema, no new native code, covered by existing tests. Everything else waits.

### Phase 1: Mobile UX (no server, no schema)

| # | Slice | Size | Files | Tests | Pre-1.0? |
|---|---|---|---|---|---|
| 1a | Home empty-state CTA, group-screen balance above button strip, copy only | S | `HomeScreen.tsx`, `GroupScreen.tsx`, `ExpenseList.tsx`, `src/i18n/*` (en/hi/te) | extend `tests/ui/screens.test.tsx`, `i18nCoverage.test.ts` | Yes (copy/layout; needs device pass on max font) |
| 1b | Copy support diagnostics (Settings, Data and sync) | S | new `src/features/settings/supportInfo.ts`, `SettingsSheet.tsx` | jest: output has no amounts/names/email/invite; allowlist test like `tests/data/diagnostics.test.ts` | Yes (high value for tester triage; no network) |
| 1c | Coach lines (3) with local seen-keys | S | `HomeScreen.tsx`, `GroupScreen.tsx`/`EntryCard.tsx`, new store beside `whatsNewStore.ts` | jest per coach; dismiss persistence | Yes, low risk |
| 1d | Home net position + settlement status per card | M | `src/data/groups.ts` (`homeCards`), `GroupCard.tsx`, domain `settle` reuse | `tests/data/groups.test.ts`, `tests/data/scale.test.ts` (20 groups x 500 expenses), parity with dashboard | **After 1.0**: touches the Home read path and adds per-group compute |
| 1e | Share batch "Add & next" compact card | M | `ShareImportScreen.tsx` (extract first), `MultiShareList.tsx` | extend `tests/share/shareInboxScreen.test.tsx`, `shareScreen.test.tsx` | After 1.0 (Share is the hero feature; avoid late churn) |
| 1f | "Suggested" tags and split-style memory | M | `ExpenseForm.tsx`, `EntryCard.tsx`, `merchantMemory` | `tests/ui/entryForm.test.ts`, `merchantMemory.test.ts` | After 1.0 |
| 1g | Motion (insertion, balance fade), receipt "matches" line | S | `ExpenseList.tsx`, `Dashboard.tsx`, `BillTotalNote.tsx`, `motion.ts` | reduce-motion cases | After 1.0 (cosmetic, risk of flake) |
| 1h | Device a11y pass (font max, TalkBack, VoiceOver, hi/te, landscape) | M (QA) | `docs/DEVICE_QA_CHECKLIST.md` | manual + Maestro (`tests/maestro`, `scripts/maestro-smoke.sh`) | Do it for 1.0 regardless; fixes found go in as S patches |

**Gate P1:** jest + tsc + lint green; money parity test; max-font screenshots reviewed on one low-end Android and one iPhone; no new native module; `ios/` untouched; one-tap share still <= 2 taps in Maestro.

### Phase 2: Web workspace (static assets only; deployable independently of store release)

| # | Slice | Size | Files | Tests | Pre-1.0? |
|---|---|---|---|---|---|
| 2a | `/` and `N` shortcuts (+ help text) | S | new `web/src/components/useShortcuts.ts`, `Layout.tsx` | vitest: ignored in inputs/dialogs; e2e keyboard flow | Yes (web ships separately from stores) |
| 2b | Quick-filter chips over existing filters, session persistence (sessionStorage in try/catch) | S | `Group.tsx` (extract `GroupFilters.tsx`) | `group.test.tsx`, `phase*.test.tsx` | Yes |
| 2c | Rotate + side-by-side receipt/expense detail pane | M | `ZoomableImage.tsx`, `ExpenseDetail.tsx`, `src/domain/zoom.ts` | `receipts.test.tsx`, new unit for rotate math, e2e at 320 and 1440 | After 1.0 |
| 2d | Desktop two-column group workspace (sticky summary) | L | `Group.tsx` split, `styles.css`, new `GroupSummary.tsx` | e2e 3 browsers + 320px + largest text (existing `layout-a11y.spec.ts`) | After 1.0 |
| 2e | 1,000-expense timing test | S | `web/test/perf.test.tsx` | threshold assertion (CI-relaxed) | Yes (test only) |
| 2f | Editor two-column layout | M | `ExpenseDialog.tsx` | `phase*.test.tsx`, a11y | After 1.0, optional |

**Gate P2:** vitest + typecheck + Playwright on chromium/firefox/webkit; axe clean at 320; `csp.test.ts` unchanged; no new third-party origins; focus trap tests pass.

### Phase 3: Admin foundation (read-only). Entirely after 1.0.

| # | Slice | Size | Files | Tests |
|---|---|---|---|---|
| 3a | Decision record (ADR-005) covering host, Access, Worker split, roles, retention | S | `docs/ADRs/ADR-005-admin.md` | n/a |
| 3b | Extract Google verifier (`hd`, configurable client/redirect) with consumer behaviour unchanged | M | `worker/src/webauth/google.ts` | existing `webauth.test.ts`, `shared-login.test.ts` must pass untouched |
| 3c | `admin/` app shell, `worker-admin/` entry + wrangler (staging first), migration `0018`, login, session, CSRF, role gate, `admin_audit` writer | L | `admin/*`, `worker/src/admin/{auth,access,routes,audit}.ts`, `worker/migrations/0018_*.sql`, `wrangler.admin.toml`, `scripts/deploy.sh` (admin target) | worker vitest: consumer cookie/bearer rejected on admin; non-allowlisted denied; audit row for every route; trigger blocks UPDATE/DELETE; staging admin cannot reach prod DB |
| 3d | Health dashboard + exact-id account/group lookup (masked) | M | `worker/src/admin/{health,accounts,groups}.ts`, `admin/src/*` | no-content tests: responses contain no description/amount/name keys |

**Gate P3:** security review (`/security-review`) clean; staging soak 1 week; CSP header test; confirm no link from `web/`; owner signs ADR-005.

### Phase 4-6: after P3 only

| Phase | Slice | Size | Migration | Notes / gate |
|---|---|---|---|---|
| 4 | Session revoke (one/all), invite revoke, push cleanup, with preview/confirm/idempotency | M | 0018 only | Gate: every mutation audited; SUPPORT_READONLY denied |
| 4 | Support cases | M | `0019` | No free-text body beyond short note |
| 4 | Integrity checker (read-only) | M | none | Uses `domain/*`; run against a staging copy first |
| 5 | Feature + release views (read-only), `deploy.sh` registry write | M | `0020` (`release_registry`) | Kill-switch edit only after Q5 and a consumer-path test |
| 6 | Account lock | M | `0019` | Consumer auth change; separate commit and worker tests in `security-regressions.test.ts` style |
| 6 | Maintenance jobs with dry run | M | `0020` | Add `dryRun` to `cleanup.ts`, `receipts.ts`, `membership.ts` sweep |
| 6 | Group deletion (REQUESTED..DONE) | L | `0020` | Highest risk: restore drill on staging, R2 purge test, 7-day cool-off, owner approval |

### Recommended first slice

**1b "Copy support diagnostics"** (S, mobile JS only). It cuts the need for the admin console during the 1.0 tester phase (spec section 28's own reasoning), has zero server or schema impact, leaks nothing by construction (allowlist, truncated uid), and can ship with 1a (empty-state CTA and balance ordering) in the same release. Next: 1c, 2a, 2b, 2e; hold 1d-1g and Phases 2c-6 until after the store launch.
