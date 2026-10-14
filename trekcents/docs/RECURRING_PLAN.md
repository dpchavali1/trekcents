# Recurring expenses (roadmap G): design and file map

## Design (decision 4: synced templates)
- New group entity `recurring` (D1 table, change feed, outbox like `category`). Owners and editors write; viewers read.
- `RecurringDoc`: `recurringId` (UUID, at most 55 chars), `description`, `originalAmountMinor`, `originalCurrencyCode`,
  `payerParticipantId`, `splitMode` (`AUTO_ELIGIBLE` / `EXPLICIT_EQUAL` only in V1: amounts may change between
  occurrences, so fixed shares don't fit), `explicitParticipantIds`, `categoryId`, rule (`frequency`, `interval`,
  `startDate`, `endDate`), `doneThrough` (null or a date), `archivedAt`, `createdByUid` + `Revisioned`.
- **Due occurrences** = schedule dates after `doneThrough`, up to today in the group's `accountingTimeZone`, whose
  deterministic expense id `<recurringId>-<YYYYMMDD>` is not in the group (deleted expenses count as present).
  - **Add** opens the normal add-expense form prefilled, with that expense id. It writes no template, so two members
    adding the same occurrence collide only on the expense (the Worker answers CONFLICT "Expense exists").
  - **Skip** moves `doneThrough` to that date (a revisioned template update).
  - **Stop** sets `endDate`; **Remove** archives the template.
- Gate: client flag `recurringExpenses`, plus Worker `FEATURES_ON` naming `recurringExpenses` (as with `advancedSplits`). Old clients
  ignore the unknown feed type (phone poller, web store).
- No notifications in V1; a "due" banner on the group screen.

## Steps
G1 pure `src/domain/recurrence.ts` (done) → G2 Worker + shared commands (done) → G3 phone SQLite v8 + sync (done) → G4 phone UI (done) →
G5 web.

## File map (modelled on `category`)
**Worker:** `worker/migrations/0010_recurring.sql`; `worker/src/recurring.ts` (pattern: `worker/src/categories.ts`:
`parse`, `requireAccess(WRITE)`, `withRetry`, `beginOperation`, `groupSeq`, INSERT or `guardedBump`, `changeStmts`,
`auditStmt`, `recordOperation` in one `db.batch`; CONFLICT carries `{server:{revision,doc}}`); `CALLS` in
`worker/src/index.ts:34`; `TABLES` in `worker/src/feed.ts:13-34` (unknown types are skipped); tests modelled on
`worker/test/categories.test.ts` and `feed.test.ts`. The Worker sets `groups.tz`.

**Shared:** `src/domain/schema.ts` (`RecurringDoc`, `AuditType`); `src/domain/recurringCommands.ts` (primitives in
`groupCommands.ts`: `record`, `id`, `text`, `int`, `date`, `oneOf`); `src/domain/commandErrors.ts`.

**Phone:** `src/data/db.ts` (append v8 to `MIGRATIONS`; server cache + per-uid `_local` overlay, like v5
`category_settings` / `category_local`); `src/data/wipe.ts` TABLES; `src/data/groups.ts:190,198` (remove from
phone); a `recurringStore.ts` like `categoryStore.ts`; `src/data/repo.ts` (`EntityType` :22, add/update/read/upsert,
retry rebase :634, `useLatest` :668); `src/data/sync.ts` (`applyServerVersion` :174, `clearOverlayIfSettled` :191,
blocking rules :88-118); `src/data/expenseTransport.ts` (request builder, `createOutboxSend` :147 branch,
`syncReason`); `src/data/listeners.ts` sink; `src/data/poller.ts:50-61`; `src/features/app/AppData.tsx:179`; UI in
`src/features/recurring/`, loaded from `GroupScreen.tsx:83-99`.

**Web:** `web/src/groups/store.ts` (map, snapshot field, `apply` case, `reset`); `web/src/groups/mutations.ts`.
