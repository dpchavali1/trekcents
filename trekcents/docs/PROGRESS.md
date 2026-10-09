# TrekCents V2 progress

Plan: `docs/V2_PHASE0_PLAN.md`. One branch per ticket, stacked; nothing pushed or deployed unless noted.

| Ticket | Branch | Status | Evidence |
|---|---|---|---|
| T00 | `v2/phase0-plan` | Done | Plan committed |
| T00b | `v2/t00b-tooling` | Done (local) | typecheck ✓, lint 0 errors (23 V1 warnings), node tests 11/11, expo-doctor 21/21 |
| T02 | `v2/t02-money` | Done (local) | jest 32/32 covering AT-001–013 + seeded invariant test; Node only, not yet run on Hermes/device |
| T01 | `v2/t01-contract` | Done (local); ADR-001/003/004 accepted by owner 2026-10-08 | ADRs in `docs/ADRs/`, `schema.ts`, currency table = SIX list 2026-09-17 |
| T03 | `v2/t03-categories` | Done (local) | jest 50/50 total; AT-014–018 (AT-018 UI half pending T09/T10) |
| T04 | `v2/t04-local-store` | Done (local); device kill/relaunch not yet run | jest 79/79 total (29 new): AT-019/020/033/040/044 simulated on real SQLite files (node:sqlite) incl. kill mid-send; AT-039 moved to T05 (needs Auth); expo-doctor 21/21 |
| T05 | `v2/t05-auth-rules` | Done (emulator); staging project not created (owner) | `npm run test:emulator` 23/23: AT-023/024/025 on Firestore+Storage rules and on the functions guard, AT-039 restart on the RN Auth build vs Auth emulator; AT-037 in jest (8 tests); jest 87/87 total; tsc ✓; lint 0 errors; functions build ✓ |
| T06 | `v2/t06-groups-invites` | Done (emulator); not deployed | `npm run test:emulator` 60/60 (37 new): AT-004–009 server side and AT-043 on the commands with two users, plus a two-phone HTTP run through the Functions emulator (`callables.test.ts`); jest 92/92 (5 new parser tests); tsc ✓; lint 0 errors; functions build ✓; expo-doctor 21/21 |
| T07 | `v2/t07-expenses` | Done (emulator); not deployed | `npm run test:emulator` 72/72 (12 new): AT-020/021/034 run the real SQLite repo + sync worker + transport against the real handlers (offline → lost response → one server expense; two-phone conflict, Review mine, Use latest, edit-vs-delete; revoked offline write kept as NEEDS_ATTENTION), plus concurrent same-revision updates and an HTTP check of the three callables; jest 104/104 (12 new); tsc ✓; lint 0 errors; functions build ✓; expo-doctor 21/21 |
| T08 | `v2/t08-receipts` | Done (emulator); **device + staging PoC owed** (Blaze/staging owner gate) | `npm run test:emulator` 80/80 (8 new): AT-022 (offline, server-rejected bytes, type/size), AT-026 (editor + viewer read the same bytes, stranger/revoked denied), upload authorization rules, the deployed finalize trigger, a cleanup matrix ending in **zero orphan objects**, and an over-HTTP PoC (callable → upload → trigger → other phone reads); jest 115/115 (11 new, incl. AT-041 architecture test); `no-restricted-imports` on `firebase/storage`; tsc ✓; lint 0 errors; functions build ✓; expo-doctor 21/21 |
| T09 | `v2/t09-home-group` | Done (local + emulator); **device tap-through owed** | Expo Router (Home + Group only, no tabs; `join/[token]` → Home's Join sheet; `legacy` = V1 app). jest 160/160 (45 new): AT-036 (remove-from-phone two-step + delete expense; Cancel/Close/Android back change nothing), AT-018 UI, inline validation, "Saved on this phone" + pending totals (AT-044), no-tabs/route architecture test, theme contrast ≥4.5:1 light+dark. `test:emulator` 82/82 (2 new: listeners fill Home through rules; revocation → card marked, unfollowed, purge only on explicit remove). tsc ✓; lint 0 errors; expo-doctor 21/21. iOS sim (Expo Go): Home light, Join sheet via deep link in dark + largest a11y font: no clipping, primary action reachable |
| T10 | `v2/t10-sheets` | Done (local + emulator); **device tap-through owed** | Currency/split, people and custom category sheets. Jest 207/207; Node 11/11; emulator 90/90; tsc ✓; lint 0 errors (23 legacy warnings); functions build ✓ |
| T11 | `codex/t11-ux` | Done (local + emulator); **device + native-speaker review owed** | English/Hindi/Telugu, CSV, summary preview/copy/share, isolated local sample; Jest 224/224, Node 11/11, emulator 90/90, tsc ✓, lint 0 errors (23 legacy warnings) |
| T12 | — | Not applicable — fresh launch | Owner confirmed no existing V1 app/users/data to preserve; legacy migration and upgrade acceptance tests AT-029/030 are not applicable |
| T13 | `codex/t13-qa` | Local QA complete; **staging/device/recovery gates open** | Jest 228/228, Node 11/11, emulator 90/90, tsc ✓, lint 0 errors (23 legacy warnings), Functions build ✓, Android/iOS Hermes exports ✓; AT-035 cold SQLite reopen and AT-045 diagnostic privacy added; `docs/QA_REPORT.md`, `docs/TEST_GUIDE.md` |
| T14 | — | Deferred by owner — no production release planned | Revisit production release preparation when requested; internal preview/device testing can proceed independently |

## Fresh-launch scope decision

- Owner confirmed this is a new app with no old installation or legacy data to preserve. T12 is not applicable: skip V1 data/receipt conversion, legacy membership upgrade, legacy-code redemption/ownership migration, and old-install upgrade compatibility testing. AT-029/030 and the legacy ownership-race portion of AT-043 are not applicable; ordinary access/revocation checks remain required.
- Keep SQLite schema upgrades for future app versions and backup/recovery planning for data created after launch. Existing legacy code remains in the repository; removing unused legacy screens/paths is a launch cleanup item, not completed by this documentation update.
- Current scope: local development and T13 QA. Owner has deferred T14 because no production release is planned. Internal preview builds and device testing can proceed independently when requested; outstanding device/staging evidence and native-speaker review remain recorded.

## T11 continuation (2026-10-08)

- Resumed the interrupted T11 working tree and fixed missing `pluralMessage` imports in Add person and Share earlier sheets.
- Persistent English/Hindi/Telugu selection, authored-message resources, locale money/date display, and draft preservation. User-authored names/descriptions remain verbatim. Hindi and Telugu are explicitly pre-release pending native-speaker review.
- Group exports preview the summary before clipboard/native sharing. CSV uses UTF-8 BOM, RFC 4180 escaping, formula neutralization, ISO dates and exact dot-decimal amounts. Real cached groups are always labeled PARTIAL because listener data does not prove completeness; metadata and the UI warn that other-phone records may be missing.
- Read-only local sample is available before sign-in: four expenses totaling INR 8,500, with a prospective late joiner. Reserved sample IDs are blocked from cloud actions and sync, including accidentally queued operations under a real account.
- Automated checks: 224 Jest tests across 25 suites, 11 Node tests, typecheck, and lint with zero errors (23 existing legacy warnings). Functions build and the full Firebase emulator regression suite (90/90 tests) pass. Emulator execution required localhost access outside the sandbox.
- Device checks previously deferred until after T14; with T14 now deferred, these remain pending for a future internal install: OS CSV sharing/clipboard, Hindi/Telugu rendering and large fonts, language persistence after restart, and sample without network/sign-in. Translation quality still needs native-speaker review.

## T13 local QA (2026-10-08)

- Full acceptance traceability and remaining staging/device procedures are in [QA_REPORT.md](QA_REPORT.md) and [TEST_GUIDE.md](TEST_GUIDE.md). AT-029/030 and legacy ownership migration are not applicable for the fresh launch.
- Fixed raw error logging in sync/receipt cleanup and group-specific listener logging: fixed diagnostic events + allowlisted error codes only. Added sensitive-payload/hostile-error tests and a V2 logging architecture guard (AT-045).
- Added real SQLite 20-person/1,000-expense reopen fixture with queued edit/delete/create; exact independent paid/share/balance checks, matching Home totals, queue persistence and settlement conservation (AT-035). Host dashboard read/calculation observed 15 ms and Home data read 5 ms; these do not satisfy mobile timing/rendering budgets.
- Passed 228 Jest tests across 27 suites, 11 Node tests, 90 Firebase emulator tests across 9 suites, app typecheck, Functions build and lint with zero errors (23 existing legacy warnings). Android/iOS production-mode JS/Hermes exports compiled with emulator configuration; no signed native build or device installation was performed. Expo's offline dependency map reports up to date, with the CLI's offline-validation limitation recorded in the report.
- T13 remains open: `STAGING_CONFIG` is null; two-device staging and signed Android/iOS tests are pending. Anonymous identity recovery is unimplemented and remains a public-release gap. Hindi/Telugu native-speaker review and 320 dp/200% font, OS sharing, actual receipt transport and mid-range Android performance checks remain owed.
- T14 is now deferred by owner: no production release is planned. Recovery and public-release gates remain future requirements, not prerequisites for continuing local development. Internal builds/device QA can be requested separately. Existing legacy screens are still present; no deployment or production mutation occurred.

## Notes for next session

- **T10 status (2026-10-08)** — A, B and C implemented on `v2/t10-sheets`; device testing remains:
  - **A — done (`42e8e83`):** "Paid in another currency" (EntryState `paidCurrency`/`rateText`; validation order amount → description → payer → date → split → rate; `conversionPreview`, `conversionText`/`formatMoneyCode` in `money.ts`), searchable `CurrencySheet` (`src/domain/currencyNames.ts`, generated from Node ICU, + aliases; also in New group), rate memory in `sync_state` `rate:<group>:<code>` (this phone only — server `ratePreferences` sync not built), `SplitSheet` (EXPLICIT_EQUAL + "Include them anyway" keyed by `preJoinKey` = date|ids), spec 10.3 join-date payer copy with "Use <date>". Tests: `tests/ui/entryForm.test.ts`, `tests/ui/sheets.test.tsx`, `tests/domain/currencySearch.test.ts`.
  - **B — code done, jest green, WIP commit:** participants through the outbox. DB v4 `participant_local` overlay (uid, group, participant); `repo.addParticipant/updateParticipant/listParticipants`, `readParticipants()` merges overlay (used by `groups.ts` and `groupDashboard`); `sync.ts` applies participant ACKs and clears overlay; `createExpenseSend` renamed **`createOutboxSend`** and maps participant ops to `v2AddParticipant`/`v2UpdateParticipant` (`participantRequest`); `retryOperation` rebase + `useLatest` handle participants. UI: `AddPersonSheet` (prospective date stepper / share earlier, before/after `ShareChanges` preview), `ShareEarlierSheet` (ConfirmSheet), `PeopleSheet` (rename, share earlier, Try again / Discard), Group header "+ Add person", dashboard late-joiner button, "changed membership" notice. Pure preview: `src/features/groups/joinPreview.ts`. Tests: `tests/data/participants.test.ts`.
  - **B — verified (2026-10-08):** added emulator round-trip for offline Dev → dependent expense → participant ACK → RETROACTIVE update; full emulator suite 83/83. Added real-screen tests for Add person validation/save, rename Cancel/save, late-card share preview Cancel/confirm (AT-036), and required spec 5.3 share/explicit-split fixtures (AT-003/006/008). Fixed render-time ref access in AddPersonSheet and ShareEarlierSheet; confirmation ignores taps while busy. Jest 193/193; Node 11/11; typecheck passes; lint 0 errors (23 existing V1 warnings). Device checks still owed. Run with Node 24 and JAVA_HOME=~/jdk21/Contents/Home; emulator requires localhost permission in the sandbox.
  - **C — done (local + emulator):** `v2CreateCategory`, `v2UpdateCategory`, `v2SetCategoryOverride`: strict shared parsers, owner/editor access checks, revision conflicts, idempotency ledger, normalized duplicate labels (including built-ins), active custom cap 30, audited rename/archive/override changes. Archive reassigns all referenced expenses (including tombstones) to `other` in one transaction; each affected expense gets a new revision and audit entry, money/splits/photos unchanged. Verified with 505 expenses; no artificial 500-write cap. Firestore transaction request size/time limits still apply ([official limits](https://firebase.google.com/docs/firestore/quotas)). Clearing an override is a revisioned tombstone (`cleared`) distinct from null-category suppression.
    - DB v5: `category_settings` server cache + `category_local` account-scoped overlays; same outbox, transport, ACK, retry/rebase/discard path as expenses/participants. Queued category changes block later expenses/overrides in that group. Revision chains are scoped to uid. Archive is a read overlay locally so a refused archive can be discarded without losing original categories. Listeners propagate categories/overrides; remove-from-phone purges their cache/overlays. Home and Group badges now include pending category and participant operations.
    - UI: unmatched description offers Create / Keep in Other; custom categories in pickers (add + edit), quick picks, and dashboard labels; manual category pick offers an explicit trip-memory confirmation; Manage categories creates/renames/archives and clears remembered choices, with sync badges, refusal reasons and confirmed discard. Cancel and Android back on archive do not write. Future mapping changes never reclassify saved expenses; amount-only edits preserve their stored category and source.
    - Evidence: `tests/data/categories.test.ts`, `tests/domain/categoryCommands.test.ts`, `tests/ui/categories.test.tsx` (AT-015/016/036), `tests/emulator/categories.test.ts`, listeners and callable HTTP checks. All 207 Jest, 11 Node and 90 emulator tests pass; typecheck and functions build pass; lint 0 errors (23 existing V1 warnings).
  - **Next:** continue local development or internal device QA when requested. T13 staging/device evidence remains pending; recovery remains a future public-release requirement. T14 is deferred (no production release planned), and T12 legacy migration is not applicable.

  - Owed for T10 overall: device tap-through (currency sheet, split, Add person and custom category offline → force-stop/relaunch → synced, archive/override sheets with large accessibility fonts).

- **T04 device check still owed:** dev build on Android + iOS, save offline → force-stop → relaunch → expense + outbox row present (ADR-001 consequence). Not run; `src/data/*` isn't wired into the UI until T09.
- T04 leaves for later: participant commands in the outbox (T06; the ordering rule already exists), copying receipts into app storage (T08), i18n of status copy (T11), pruning old SYNCED outbox rows.

- Use Node 24: `source ~/.nvm/nvm.sh && nvm use` (reads `.nvmrc`).
- npm 11 blocks postinstall for `@firebase/util` and `protobufjs`; both optional, left blocked.
- `npm audit` reports 62 transitive dev-dependency advisories; not addressed (`--force` would break SDK pins).
- `src/domain/*` is not yet used by the app UI. V1 `src/calc.js` still drives screens until T09.
- **T05 outcomes for T06+:**
  - Every callable starts with `requireAccess(db, req.auth, groupId, READ|WRITE|OWNER, tx)` (`functions/src/access.ts`); pass `tx` when writing. Error codes live in `src/domain/commandErrors.ts`.
  - App-side cloud actions go through `runCloudCommand(cloudSessionDeps(), …)` (`src/data/session.ts`); it reports success only when the server resolves.
  - Functions are bundled with esbuild, so they can import `src/domain/*` at runtime (shared validators, spec 8.3).
  - V2 uses its own named Firebase app (`trekcents-v2`) so V1's default app is untouched. The env comes from `EXPO_PUBLIC_FIREBASE_ENV`; a release build without it gets `NOT_CONFIGURED`.
  - The Firestore emulator runs on **8181** (8080 is used by another local service).
  - Not in T05: the revoke/invite/create callables (T06). The UI half of AT-025 (purge after pending work) waits for T09. AT-039 still needs a device restart check.
- ADR-001's `customConditions` idea doesn't work: `@firebase/auth` lists `types` first, so TS always gets the web typings. Used a shim instead (`src/types/firebase-auth-rn.d.ts`). Expo's base tsconfig already sets the condition, and Metro loads the RN build.
- Emulators need **JDK 21** (`~/jdk21` exists locally: `export JAVA_HOME=~/jdk21/Contents/Home`). CI uses `actions/setup-java` 21.
- `src/domain/categories.ts` replaces V1 `src/categories.js` only when T09/T10 wire it in; V1 file untouched.
- **T06 outcomes for T07+:**
  - Callables (asia-south1): `v2CreateGroup`, `v2AddParticipant`, `v2UpdateParticipant`, `v2RevokeAccess`, `v2CreateInvite`, `v2RevokeInvite`, `v2RedeemInvite`, `v2RedeemLegacyCode`. Handlers are `(db, ctx, data)` in `functions/src/{groups,invites}.ts`; request parsers are shared from `src/domain/groupCommands.ts`.
  - Idempotency: `beginOperation()` in `functions/src/command.ts`. Call it first in the transaction and `commit(result, revision)` last. Only successes are stored; the same id with a different body gives `OPERATION_REUSED`. Expense commands should reuse it.
  - T07 must check the payer-date rule against the participant doc **inside its transaction** (updateParticipant checks the other direction). Write `deletedAt: null` explicitly on expenses: the "active expenses" index only sees docs where the field exists.
  - `createInvite` is online-only and not deduplicated: the plain token is never stored, so a retry makes a second invite.
  - Rate limits (`rateLimits/{rule}_{subject}`): create group 20/day, invites 30/day per uid, joins 10/h per uid and 30/h per IP. Each counter is a single doc, so heavy concurrent bursts contend rather than pass.
  - Re-admission: a revoked user can rejoin only on an owner's invite created after the revocation. A legacy code never undoes a revocation and never grants owner (AT-043; the owner claim is T12).
  - Not done in T06: participant changes through the local outbox (participants-table overlay + transport) move to T10 with the Add-person sheet. The server side already takes `operationId`/`expectedRevision` and returns `{revision, doc}`. Role changes and participant claim/link flows are not built.
  - Jest gotcha: a stray `~/node_modules/firebase-admin` shadowed the functions copy (two Timestamp classes). `jest.emulator.config.js` now pins `firebase-admin/{app,firestore}`.
  - `test:emulator` now builds `functions/` and also starts the Functions emulator.
- **T07 outcomes for T08+:**
  - Callables `v2CreateExpense`, `v2UpdateExpense`, `v2DeleteExpense` (`functions/src/expenses.ts`); request parsers and the group checks (payer-date, split membership, exact conversion) are shared in `src/domain/expenseCommands.ts`.
  - Rules chosen: a stale update → `CONFLICT` with `details.server`; editing a tombstone → `EXPENSE_DELETED` with `details.server`; **delete ignores `expectedRevision`** (spec 6.3 "deletion takes precedence") and deleting an already-deleted expense succeeds. `clientOperationId` on the doc is the last operation that wrote it.
  - App side: `createExpenseSend(cloudCall())` (`src/data/expenseTransport.ts`, `src/data/cloud.ts`) is the worker's `send`; not wired to the UI until T09. `repo.useLatest()` is the "Use latest" choice (only from NEEDS_ATTENTION; drops later queued edits to the same expense; a refused create disappears).
  - `receiptId` is accepted as an opaque id; T08 must check the receipt doc and status. Custom categories must exist and not be archived; there is no category command yet.
  - Not in T07: restoring a tombstone ("undo delete"), the balance-change notice when a join changes AUTO splits (T10 UI), the export UI for AT-034 (data is in `listOperations`).
- **T08 outcomes for T09+** (details in ADR-003 "As built"):
  - App flow: `prepareReceipt(pickedUri, receiptId)` (`src/data/receiptFiles.ts`: resize to ≤2000 px, JPEG re-encode which drops EXIF, ≤5 MB, moved into `Paths.document/receipts`, sha256) → `repo.addExpense(..., localReceipt)` with `expense.receiptId` set. Replace photo = `updateExpense` with a new receipt; remove = `updateExpense` with no `receiptId`.
  - Workers: after `syncPass`, run `syncReceipts(db, {uid, transport: createReceiptTransport(cloudCall(), uploadReceiptFile), …})`; at launch also run `sweepReceiptFiles(db, nativeReceiptFiles, now)`. The receipts listener calls `repo.upsertServerReceipt`, and READY deletes the local row (the sweep then removes the file).
  - UI: `ExpenseView.receipt` = `{status: WAITING|READY|FAILED, onThisPhone, reason}`; "Retry" = `retryReceipt`. View via `v2GetReceiptUrl` → `{url, headers, expiresAt}` (headers are only set in the emulator).
  - DB migration v2: `receipt_local` gets queue columns, plus a new `receipts` table.
  - Test harness gotchas: `@google-cloud/storage` loads `node-fetch` (ESM) through a dynamic import, so the emulator Jest config transforms `teeny-request` and maps `node-fetch` to `tests/emulator/nodeFetchShim.js`. `File.save()` goes through `gaxios` and still fails under Jest; seed objects over HTTP instead. Root `tsconfig` maps `firebase-admin/*` to the functions copy.
  - **Owed:** the Android + iOS dev-build PoC against staging (real V4 PUT, `x-goog-if-generation-match` behavior, iOS/Android `File.upload` with PUT, EXIF really gone, picker → app storage survives a relaunch). Needs Blaze + the staging project (owner gates). The retention values need owner sign-off before production.
  - Not in T08: legacy `bills` migration (T12), local caching of READY photos for viewing, a camera/gallery permission UI (T09/T10), the `undo delete` restore.
- **T09 outcomes for T10+:**
  - Entry: `package.json` main = `expo-router/entry`; routes in `src/app/`. V1 `App.js` → `src/legacy/LegacyApp.js`, V1 `src/theme.js` → `src/theme/legacy.js` (the new `src/theme/` folder would otherwise be shadowed). V1 is reachable from Home only when V1 local groups exist.
  - Data wiring: `src/features/app/AppData.tsx` (opens SQLite, restores — never mints — the anonymous uid, runs sync + photo workers every 15 s/foreground, starts listeners). Screens read via `useLive(load, deps)`, which reruns on `app.changed()`.
  - Read path: `src/data/listeners.ts` (collection-group query on own access docs → per-group listeners for group/participants/expenses/receipts). Firestore emulator on 8181 wired in `cloud.ts`.
  - DB migration v3: `memberships (uid, group_id, role, state ACTIVE|REVOKED|REMOVED)`. REMOVED is never undone by a listener, only by create/join on this phone. Store: `src/data/groups.ts` (Home cards, detail, `removeFromPhone` refuses while unsent changes exist unless `discardPending`, last payer per group in `sync_state`).
  - Online actions: `src/data/groupActions.ts` (create with a per-sheet draft so retries replay; redeem invite/legacy code; invite; receipt read URL). Join parsing: `src/domain/joinInput.ts`.
  - Pure UI logic: `src/features/expenses/entryForm.ts` (validation in focus order, builds the expense), `src/features/dashboard/dashboardModel.ts`, `src/features/groups/validateGroupForm.ts`.
  - Component tests: `tests/ui/testApp.tsx` renders real screens over the node:sqlite harness (mocks cloud/native/listeners/expo-router). RNTL v14: `await render`, `userEvent`; back = `fireEvent(modalHost, 'requestClose')`.
  - Not in T09 (left for later tickets): language picker / i18n (T11; Settings says English only), "Try sample trip" (T11), "Paid in another currency", split with chosen people, Add person, custom categories (T10), "Leave group" (needs a self-revoke command), CSV/WhatsApp (T11), undo delete. "Remove from this phone" exists; group deletion doesn't.
  - **Owed (device):** full tap-through on Android + iOS dev builds against the emulator: create → add expense offline → relaunch → synced badge; Join by link; delete/remove flows; AT-032 on a 320 dp screen with large fonts and in landscape. The simulator here has no tap automation (no idb/Maestro), so only screenshots/deep links were checked.

## Internal Android install and startup fix (2026-10-08)

- Owner requested a shareable APK and fresh installation as TrekCents. After the owner removed the existing app, installed `com.trekcents.app` 1.0.0 on Samsung SM-S948U1 / Android 17. APK and signing/hash details are in `BUILD_STATUS.md`; generated native/build outputs are ignored.
- First native startup exposed Hermes Intl.NumberFormat rejecting BigInt. Fixed presentation to format the safe integer whole part as Number while retaining exact fractional strings; added regression coverage for all three languages, negatives, JPY/KWD and maximum safe minor amounts.
- Corrected APK opens Home and the SQLite sample trip with INR 8,500.00. Automated tests: 229 Jest, 11 Node; typecheck passes and lint has zero errors (23 legacy warnings). This is limited Android smoke evidence, not full T13 or iOS certification.
- APK is standalone and test-signed, approximately 61 MB. Cloud is unconfigured: local read-only sample/UI/exports can be tested; friend create/join/sync testing still requires a separate test backend. T14 production work remains deferred.

## Local groups, Settings and app lock (2026-10-08)

- **Groups without a cloud account** (`ca57e51`): when no cloud is configured, `createGroup` stores the group on the phone under `LOCAL_UID` (`local:device`, `src/data/sample.ts`) as owner; `AppData` uses that identity when there is no cloud session. Sync skips `LOCAL_UID`, so nothing is queued for upload. Invite/join still return NOT_CONFIGURED. Local groups are not migrated if a cloud build is later used — an "upload this trip" step is future work.
- **Settings sheet** (`7185b0c`, `src/features/settings/SettingsSheet.tsx`, opened by ⚙ on Home): account status, app lock toggle, language, and "Delete all data on this phone" (two-step confirm; `src/data/wipe.ts` clears every trip table, then receipt files are swept; language and lock settings kept).
- **App lock** (`src/security/`): `expo-local-authentication` (biometric or phone screen lock). Locks on cold start and after 30 s in the background; the system prompt itself does not re-lock. Enabling/disabling requires the phone to confirm; refused if the phone has no screen lock. UI-only protection — data in SQLite is not encrypted. `app.json` has the plugin; Android manifest gains `USE_BIOMETRIC`.
- Tests: 243 Jest pass (new: local group creation, lock logic/gate, wipe). Typecheck passes; lint 0 errors. Hindi/Telugu strings added (still pending native review).
- **Not done / owed:** device checks of the lock prompt, 30 s relock and delete-all on the phone; cloud sign-in, account recovery (AT-038), staging config, invites/sharing (need provider choice + Firebase project).

## Cloudflare backend — C1 scaffold + auth (2026-10-08)

- Google Blaze billing was unavailable (billing account closed / not in good standing), so the backend moves to Cloudflare Workers + D1 + R2. Plan and tickets C1–C8: [CLOUDFLARE_PLAN.md](CLOUDFLARE_PLAN.md). Firestore rules/indexes were deployed to project `trekcents` earlier; functions and storage never were.
- **C1 done (local only):** `worker/` package (vitest 3.2 + `@cloudflare/vitest-pool-workers` ~0.8.71; the 0.2x pool needs vitest 4 and a different config API, so it is pinned). `migrations/0001_init.sql` (full schema), HS256 JWT (WebCrypto, secret rotation via `JWT_SECRET_PREVIOUS`), `POST /v1/auth/register` + `/v1/auth/refresh` (secret stored as SHA-256, per-IP rate limit, identical error for wrong secret vs unknown uid), `GET /v1/me`, `requireAccess` (READ/WRITE/OWNER, same ACCESS_DENIED/REVOKED/ROLE_FORBIDDEN answers as the Firebase version), D1 fixed-window rate limiter, `POST /v1/call/:name` router (empty until C2). 11 tests pass, `tsc` clean.
- **Cloudflare provisioned (2026-10-08):** wrangler logged in as trekcents.contact@gmail.com; D1 `trekcents` created (region ENAM, id in `worker/wrangler.toml`), migration 0001 applied remotely, `JWT_SECRET` set (this also created an empty Worker `trekcents-api`). **Worker code not deployed yet** (C8).

## Cloudflare backend — C2 groups, participants, invites, access (2026-10-08)

- **C2 done (local only, not deployed):** `worker/src/{groups,invites,command,docs}.ts` port v2CreateGroup, v2AddParticipant, v2UpdateParticipant, v2RevokeAccess, v2CreateInvite, v2RevokeInvite, v2RedeemInvite, v2RedeemLegacyCode, registered in `CALLS`. Handlers now receive the caller IP (join rate limits per uid and per IP).
- **Concurrency without transactions:** each command does plain reads, then one `db.batch`. Races abort the whole batch via constraints: `changes (group_id, seq)` PK collision serializes writers per group (every group/participant write takes `groups.next_seq`); `guardedBump` sets a NOT NULL column to NULL when the expected revision/uses no longer matches (revision locks, invite last-slot). `withRetry` re-runs the command from its reads (up to 4 times), so a loser sees the winner's state (replay, taken id, CONFLICT).
- Ledger (`operations`) replays results or gives OPERATION_REUSED; audit rows written in the same batch. Revoke-access and invite events write no `changes` rows (the client learns membership from `/me/groups`, C5).
- Tests: `worker/test/groups.test.ts` (26) ports the groups/invites/legacy/access emulator cases through the real router, plus concurrent adds and a raced last invite slot. 37 worker tests pass, `tsc` clean.

## Cloudflare backend — C3 expenses (2026-10-08)

- `worker/src/expenses.ts`: v2CreateExpense / v2UpdateExpense / v2DeleteExpense. Full `ExpenseDoc` is kept in `doc_json` (timestamps as millis) with promoted columns for payer/date/category/receipt. Group-level serialization uses the same `changes` seq collision as C2, so an expense cannot interleave with a join-date change validated against older state; revision lock via `guardedBump`.
- `worker/test/expenses.test.ts` (9): replay and racing duplicate sends, group validation (payer, converted amount, payer-before-join, custom category, receipt owner), CONFLICT+server, concurrent updates (one wins), delete beats stale edit, EXPENSE_DELETED, and the app's real `createOutboxSend` run against the Worker (ok for create/update/delete, typed conflict). 46 worker tests pass, `tsc` clean.

## Cloudflare backend — C4 categories (2026-10-08)

- `worker/src/categories.ts`: v2CreateCategory / v2UpdateCategory / v2SetCategoryOverride. Every write reads the group's `next_seq` first, then its rows, and takes that seq, so it serializes against expense and other category writes (racing same-label creates: one wins, one gets CATEGORY_DUPLICATE).
- **Archive is set-based:** one `UPDATE expenses ... json_set(doc_json, ...)` moves the category's expenses to `other` (revision+1, `categorySource` USER, stamped with the operation id), then `INSERT ... SELECT` writes the per-expense `changes` rows (seq+1.. via `row_number()`) and `EXPENSE_UPDATED` audit rows, so the batch size does not grow with the trip. A stale pending expense edit then gets CONFLICT.
- Override ids are verified as sha256 of the normalized phrase; clearing keeps a tombstone row.
- Tests: `worker/test/categories.test.ts` (6). 52 worker tests pass, `tsc` clean. Not committed to a deploy (C8).
- Next: C5 (changes feed + client poller).

## Cloudflare backend — C5 changes feed + client poller (2026-10-08)

- **Server** (`worker/src/feed.ts`): `GET /v1/groups/:id/changes?since=&limit=` (READ role; ACCESS_DENIED/ACCESS_REVOKED as elsewhere) returns `{items:[{seq, entityType, doc}], nextSeq, hasMore}`: the current row per touched entity, deduped within the page, `since=0` starts with the group doc (seq 0; groups have no change rows). `GET /v1/me/groups` returns the caller's own access rows including revoked. Receipt entities arrive with C6. 12 new worker tests (`feed.test.ts`), including gap-free seq across every mutation kind, paging, archive effects, and revoked-member behavior. 58 worker tests pass.
- **Client** (`src/data/poller.ts`): `startPoller(api, sink, cursors, timing)` feeds the existing `ListenerSink`, returns `Listeners` plus `poll()`, `setActive(bool)`, `setFocus(groupId|null)`. Serial applies, cursor stored only after a page is applied, focused group every 5 s (feed only), all groups every 30 s, immediate on `poll()`/`refresh()`/`setActive(true)`, silent on network errors, no requests when inactive or stopped. `ListenerSink.error` now takes a structural `ListenerError`. 7 Jest tests (`tests/data/poller.test.ts`); 250 Jest pass.
- **Not wired yet (C7):** AppData still uses `startListeners`; the real `PollApi` (`cloud.ts`), the `sync_cursor` store, AppState/`setFocus`/outbox-ack hooks, and `ACCESS_REVOKED` handling in AppData's `error` callback (it only ignores `permission-denied` today).
- Note: root `npx tsc --noEmit` also type-checks `worker/` tests and reports implicit-any noise there (pre-existing); the worker's own `tsc` is clean.
- Next: C6 (receipts via R2).

## Cloudflare backend — C6 receipts via R2 (2026-10-08)

- `worker/src/receipts.ts`: `v2IssueReceiptUpload` (same decision table as Firebase: expense must name the receipt, READY replays, FAILED can be retried, rate limit), `v2GetReceiptUrl`, `PUT /v1/receipts/upload/:token`, `GET /v1/receipts/read/:token`, and a daily cron `cleanupReceipts` (`[triggers] crons` in wrangler.toml). Tokens are HMAC-SHA256 capabilities (`RECEIPT_SECRET`, upload 10 min / read 5 min, kind-bound, constant-time compare).
- **Upload verifies before storing:** Content-Type, Content-Length == issued size (≤ 5 MB, checked before reading the body), capped body read, JPEG magic and sha256; bad bytes are never written to R2 and the receipt goes FAILED (SIZE/TYPE/HASH) in the same request. Create-only `put` (`etagDoesNotMatch: '*'`) plus a `head` check give the 412-on-second-PUT the client already treats as "exists"; racing uploads: one 200, the rest 412. A pre-flight Content-Length mismatch leaves the receipt PENDING.
- Receipt state changes write `changes` rows; the feed now includes `receipt` docs and `{removed:true,id}` for purged ones.
- Cleanup ports the retention rules (unreferenced > 24 h, deleted expense > 30 d, PENDING > 7 d -> FAILED/EXPIRED, stray R2 objects). Purge deletes bytes only if its guarded `DELETE ... AND revision = ?` removed the row. Known gap vs Firebase: stray-object delete has no generation precondition (R2 has none); a retry landing between list and delete is covered only by the live-metadata check.
- Handlers got a 6th `origin` argument (URL base for capability links).
- 9 new tests (`receipts.test.ts`): full flow with viewer read, hash/type/size rejections, tamper/expiry/wrong-kind tokens, upload race, cleanup incl. 30-day tombstone. 67 worker tests pass (stable over repeated runs).
- Test infra: R2 + vitest isolated storage fails on SQLite `-shm` files, so `isolatedStorage: false` and `fileParallelism: false`; test files now start ids/IPs at a random offset. Cleanup tests assert per-trip state only.
- **OWNER (not done):** `wrangler r2 bucket create trekcents-receipts`, `wrangler secret put RECEIPT_SECRET`. Plan flagged that R2 may need a payment method even on the free plan; unconfirmed. Nothing deployed.
- Client side is unchanged (C7): the `UploadFile` target is a PUT with `Content-Type: image/jpeg`, same shape as before.
- Next: C7 (client cutover + APK).

## Cloudflare backend: C7 client cutover (2026-10-08)

- `src/data/cloud.ts` is now the Worker client: `EXPO_PUBLIC_API_URL` (dev default `http://127.0.0.1:8787`, Android emulator `http://10.0.2.2:8787`; release with no URL stays NOT_CONFIGURED). Identity `{uid, deviceSecret}` lives in AsyncStorage (`trekcents.v2.identity`); register/refresh are single-flight, a 401 refreshes once and retries. Errors keep the old shape (`code` = server status, `details.code`), plus `network-error` / `timeout` (20 s abort), which `session.ts` maps to OFFLINE. `createClient(baseUrl, identityStore)` is exported so tests can run two phones in one process.
- `AppData` runs `startPoller` (cursors in `sync_state` as `cursor:<groupId>`, cleared by `removeFromPhone`), polls right after each outbox pass, pauses/resumes with AppState, and `GroupScreen` calls `focusGroup` (5 s while open, 30 s on Home). Access loss arrives as `revoked` from `/me/groups`.
- `receiptFiles.ts` no longer rewrites emulator hosts: the Worker builds upload URLs from the origin the client called.
- Test: `npm run test:e2e` (`scripts/e2e.sh`, `jest.e2e.config.js`, plain Node because jest-expo stubs `fetch`) starts `wrangler dev` on a temp state and runs the two-device scenario: create, invite+redeem, expense, B sees it by poll, revoke B, B's write gets permission-denied/ACCESS_REVOKED. The offline-then-sync leg is covered by the C3 outbox test. 250 Jest pass, `tsc` clean for `src/`.
- **Not done, on purpose:** the `firebase` dependency, `firebaseConfig`, `firestore.rules`, `functions/` and `listeners.ts` `startListeners` stay: V1 (`src/firebase.js`, legacy screens) still imports Firebase, and `ListenerSink` types live in `listeners.ts`. Remove with V1.
- **OWNER / C8:** deploy the Worker, then build the APK with `EXPO_PUBLIC_API_URL=<worker url>` (set in EAS). The APK was not rebuilt here.
- Next: C8 (deploy).

## Cloudflare backend: C8 deploy (2026-10-08)

- `scripts/smoke.sh <worker url>` (register, createGroup, changes feed) written and verified against a local Worker. Not yet run against production.
- Deploy steps (OWNER, in `worker/`): `npx wrangler r2 bucket create trekcents-receipts`; `npx wrangler secret put JWT_SECRET`; `npx wrangler secret put RECEIPT_SECRET`; `npx wrangler d1 migrations apply trekcents --remote`; `npx wrangler deploy`; `scripts/smoke.sh <url>`; set `EXPO_PUBLIC_API_URL` in EAS and rebuild the APK.
- **Deployed (2026-10-08):** `https://trekcents-api.trekcents-contact.workers.dev` (R2 bucket `trekcents-receipts`, secrets set, D1 migrated, daily cron). `scripts/smoke.sh` passes against it (left one "Smoke" test group in production). `eas.json` preview and production builds now set `EXPO_PUBLIC_API_URL` to that URL. APK not rebuilt yet: `eas build -p android --profile preview`.

## Join notification and "database is locked" fix (2026-10-08)

- **Locked DB:** expo-sqlite runs exclusive transactions on a second connection, so any overlapping write (poller, sync worker, join flow) failed with "database is locked". `serialized()` in `src/data/sql.ts` now runs one statement/transaction at a time, wrapped around the native db in `native.ts`; `busy_timeout = 5000` as a backstop. The test harness already serialized, which hid this.
- **Join notice:** `/v1/me/groups` rows now carry `members` (live access count). The poller passes it to the optional `sink.members`; `createMemberWatch` (`sync_state` key `members:<group>`) turns a rise into a banner (`JoinBanner`, auto-dismiss 15 s, tap opens the group). First sighting of a group is a baseline. Only works while the app is open; push notifications would be a separate step (FCM / expo-notifications).
- Worker redeployed with the additive `members` field; smoke test passes.

## Push notifications via FCM: setup done, build pending (2026-10-08)

- Firebase project `trekcents` now has an Android app (`1:309052036716:android:3f5ca01597d0f5fc1f6a49`, package `com.trekcents.app`); `google-services.json` is committed at the repo root. The web app stays (V1 uses it).
- Worker secret `FCM_SERVICE_ACCOUNT` (service-account JSON, project `trekcents`) is set. The downloaded key file in `~/Downloads` should be deleted.
- **To build:** D1 migration `push_tokens (uid, token, updated_at)`; `POST /v1/push/register` + unregister; FCM HTTP v1 sender in the Worker (JWT from the service account via WebCrypto, token cache, drop tokens FCM reports UNREGISTERED); send on invite redeem to other live members (generic text, no names/amounts); `expo-notifications` + `app.json` `android.googleServicesFile`, permission prompt, send token on change; keep the in-app banner as fallback; tests; native rebuild + install.

## Push notifications via FCM: built (2026-10-09)

- **Worker:** migration `0002_push.sql` (`push_tokens`, applied remotely); `src/push.ts` (service-account JWT via WebCrypto, FCM HTTP v1 send, dead tokens deleted on UNREGISTERED, never throws); calls `v2RegisterPushToken` / `v2UnregisterPushToken`; `redeemInvite` pushes a generic "Someone joined your group." to the other live members after the grant. `FCM_SERVICE_ACCOUNT` is optional in `Env`, so tests and local runs skip pushes. 70 worker tests. Deployed.
- **App:** `expo-notifications` + `googleServicesFile` in `app.json`; `src/data/push.ts` (injectable, 3 tests) registers the token after permission and on token change; `pushNative.ts` wires channel `default`, suppresses system notifications in the foreground (the banner covers that), and opens the group on tap. 259 Jest pass.
- **Build gotcha:** `android/` is generated and git-ignored. After `expo prebuild --platform android --no-install` (needed to apply the google-services plugin) recreate `android/local.properties` with `sdk.dir=/Users/dchavali/Library/Android/sdk`; the first Gradle run after prebuild failed once, the rerun passed.
- **Not yet verified on a device:** the permission prompt, token reaching `push_tokens`, and a real push arriving. Test: open the app (grant notifications), then have the friend join; check `SELECT uid FROM push_tokens`.

## Environments (staging / production)

- Production = top-level `worker/wrangler.toml` (`trekcents-api`, D1 `trekcents`, R2 `trekcents-receipts`); EAS `production` profile.
- Staging = `[env.staging]` (`trekcents-api-staging`, D1 `trekcents-staging`, R2 `trekcents-receipts-staging`); EAS `preview` profile points at `https://trekcents-api-staging.trekcents-contact.workers.dev`. Development uses `wrangler dev` / local Miniflare.
- Bindings and secrets are per environment. OWNER steps for staging (not done): `wrangler d1 create trekcents-staging` and paste the id into `wrangler.toml`; `wrangler r2 bucket create trekcents-receipts-staging`; `wrangler secret put JWT_SECRET --env staging` and `RECEIPT_SECRET --env staging` (use values different from production); `npm run migrate:staging`; `npm run deploy:staging`. Until then preview builds have no reachable backend (fails closed, never production).
- Do not reuse production secrets in staging: a staging-issued token must not validate against production.

## Firebase retired

The Cloudflare Worker is the only backend. Removed: `functions/`, `firestore.rules`, `firestore.indexes.json`, `storage.rules`, `firebase.json`, the emulator and functions test suites (`tests/emulator`, `tests/functions`, their jest configs), the `firebase`, `firebase-tools` and `@firebase/rules-unit-testing` packages, the `/legacy` route with its Firestore-backed V1 screens, and the Home "earlier version" button. CI now runs the app checks plus `worker` vitest (no JDK/emulators). `google-services.json` stays (FCM). Older docs (ADRs, CLOUDFLARE_PLAN, QA_REPORT, PUBLISHING.md) still describe Firebase as history and were not rewritten.
Left for a later cleanup ticket: dead V1 JS (`src/ui.js`, `charts.js`, `bills.js`, `BillPicker.js`, `tabs/`, `theme/legacy.js`, `store.js`) and the Worker/client `redeemLegacyCode` path + `legacy_map` table.
Before deleting production Firebase resources, confirm nothing real is in the live project's Firestore/Storage; deploy of the old rules/functions to the Firebase project is a separate OWNER step (nothing was deployed or deleted remotely).

## Premium UI, first PR (2026-10-09, branch `feat/premium-ui-1`)

Items 1–7 of the "First PR" in `docs/UI_PREMIUM_AUDIT.md`, with no new dependencies.
- **Tokens** (`src/theme/tokens.ts`): `space`, `radius`, `shadow(1-3)`, `surfaceStyle(t)` (shadow in light, hairline border in dark), `display`/`hero` sizes, `leading`, `weight`, `tabularNums`. `RADIUS`/`GUTTER` are aliases now. Added `accent` on `accentSoft` to `CONTRAST_PAIRS` (the new secondary button).
- **Icons:** `src/components/Icon.tsx` (react-native-svg, decorative only; labels stay on the controls). Replaced ⚙ ⋯ ▲▼ ‹ › ✓ ⚠ ↑ ↻ ✕ in chrome. Arrows inside translated sentences (`↑ Includes…`, `↑ Photo waiting…`) and the 📷 chip are still text.
- **Primitives:** Button has press-scale (0.98, skipped under reduce motion), a darker pressed fill, `size="sm"`, an `icon`, and a tinted borderless secondary. `style` now goes on an outer wrapper (layout props only). New `IconButton`. Sheet: grabber, X close (same label/testID), `surface` background, radius 24, darker scrim. Collapsible: animated expand via `LayoutAnimation` (`src/theme/motion.ts`).
- **Screens:** Home puts groups first under a compact New/Join row; the language picker is only in Settings now; the sample trip and cloud notice moved below the list. GroupCard has a hero total and shows the sync badge only when not synced. Group header: Back, a More button (`group-more` → Add person, Share and export, Manage categories), Invite and People.
- i18n keys lost their glyph prefixes (`+ Add expense` → `Add expense`, etc.); translations kept.
- **Not verified on a device yet:** no emulator or phone was attached. Check the shadows on Android, the icon stroke weights, the More sheet, and the hero total with long INR amounts at a large font scale.

## Expense history and accountability (2026-10-09, branch `feat/expense-history`)

Any owner/editor can still edit or delete any expense; every change is now visible and traceable.
- **Full audit snapshots:** `EXPENSE_CREATED/UPDATED/DELETED` audit rows carry the whole expense before/after (minus `clientOperationId`), not just the amount. Rows written before this change only have `revision` + `convertedGroupAmountMinor`; `diffExpense` (`src/domain/history.ts`) shows only the amount for those.
- **Worker:** `v2GetHistory {groupId, expenseId?, beforeId?, limit?}` (READ; newest first, pages of ≤50) reads expense audit rows. `v2RestoreExpense` (WRITE; same body as delete; `expectedRevision` = the deleted version) un-deletes, re-checks payer join date and category, drops a photo that was purged after the delete, audits `EXPENSE_RESTORED`. `v2LinkSelf {operationId, groupId, participantId|null}` (any member, self only) sets `access.linked_participant_id` + `participants.claimed_by_uid`, emits participant changes, audits `ACCESS_LINKED`; a person claimed by another *live* member is `PARTICIPANT_CLAIMED`.
- **Push:** update/delete/restore by someone else notifies the expense's creator and the payer's claimed account (never the actor), generic text, `data.kind = 'expense'`. Deferred via `ctx.waitUntil`.
- **App:** "Edited by X" on changed rows; the expense sheet shows "Added by X · last changed by Y, when" and a **History** sheet with per-field before → after; group **Activity** (button next to People) lists all expense events and offers **Restore expense** to editors. "Which one is you?" card on shared groups until answered or "Not in this list" (per phone, `sync_state` key `whoAsk:`); People rows have "This is me" / "This isn't me". Names resolve via `ParticipantDoc.claimedByUid`; unlinked accounts show "A member".
- Fixed: `createGroup` stored the creator's participant locally without `claimedByUid`, and the server's same-revision doc never replaced it.
- Hindi/Telugu strings for the new UI are pre-release, awaiting native review. `PRIVACY_POLICY.md` updated for history, links and expense pushes.
- **OWNER steps:** no migration needed (the `audit` table already exists); deploy the Worker before shipping an app build with History (older Workers answer "Unknown command"). **Not verified on a device**: the push arriving, and the sheets at large font scale.

## Web V1 (plan: `WEB_PHASE0_PLAN.md`)

| Phase | Branch | Status | Evidence |
|---|---|---|---|
| W1 Shared boundaries | `web/w1-shared` | Done (merged to main, pushed) | `exportModel.ts` no longer imports `data/*` (structural types; optional `complete` flag → "COMPLETE" coverage when a caller can prove it); new `src/domain/apiContract.ts` (me / me-groups / feed types) used by `poller.ts`; architecture test W1 keeps shared modules free of RN/Expo/`data/*`. Jest 282/282 (1 new), Node 9/9, app + worker tsc ✓, lint 0 errors. Worker vitest not re-run (no worker code changed). |
| W2 Web shell | `web/w2-shell` | Done (local) | `web/`: Vite 8 + React 19 + React Router 7. Tokens → CSS variables at build time from `src/theme/tokens.ts` (virtual module → real CSS file, so CSP stays `style-src 'self'`); light/dark/system via `data-theme`. en/hi/te: web-only strings in `web/src/i18n/webResources.json`, falling back to shared `i18n/core`; `<html lang>` updated. Error boundary (generic text, never renders error), offline banner, skip link, routes `/`, `/sign-in`, `/join/:token` (token never rendered), 404. `worker/wrangler.toml` `[assets]` serves `../web/dist` with SPA fallback; `run_worker_first = /v1/*, /join/*, /api/*`; `web/public/_headers` has CSP/nosniff/immutable caching. Root `tsconfig` excludes `web`. One worker test changed: unknown *API* route is `/v1/nope` (non-API paths now fall to the SPA). **Verified:** web vitest 16/16 (routes, i18n, offline, boundary, tokens, axe smoke ×4), web build + `tsc`, worker 91/91, root tsc, architecture jest; `wrangler dev --local` served `/`, `/sign-in` (SPA 200), `/v1/nope` (JSON 404), CSP + immutable asset headers. **Not verified:** 320 px no-scroll in a real browser (extension unavailable; CSS uses `overflow-x:hidden`, wrapping, fluid widths), axe colour-contrast (jsdom; covered by shared `CONTRAST_PAIRS`), hi/te strings need native review (G4). `worker` CI must build `web` before tests/deploy. |
