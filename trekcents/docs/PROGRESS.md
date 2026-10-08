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
| T10… | — | Not started | |

## Notes for next session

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
