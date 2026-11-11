# Admin housekeeping plan (2026-11-11)

Trigger: the Operations alert "55 rows belong to groups that no longer exist" had no action behind it.

## What already runs on its own

| Job | Where | What it removes |
| --- | --- | --- |
| `cleanupExpiredAuth` | consumer cron 03:17 UTC | expired/revoked sessions, auth flows, email/link/recovery codes, rate-limit rows, stale push tokens |
| `cleanupReceipts` | consumer cron | unreferenced/expired receipt rows and stray photo bytes in R2 |
| `executeDueGroupDeletions` | consumer cron | groups whose scheduled deletion is due (all `GROUP_TABLES` rows, atomically) |
| `purgeExpired` | admin cron 03:37 UTC | audit rows > 730 days, closed cases > 365 days, expired admin sessions + idempotency keys |

## Gaps and what this change adds

1. **Orphaned group data** (the alert). Rows in any `GROUP_TABLES` table (plus `change_request_votes`) whose `groups` row is gone. Nothing removes them, and orphan receipt rows also keep their photo bytes alive (the receipt sweep skips a group with no `next_seq`).
   - Operations → Housekeeping card: per-table counts (`GET /maintenance/orphans`, audited read).
   - "Clean up" (`POST /maintenance/orphans/clean`): OPERATIONS_ADMIN, recent sign-in, reason code, typed `CLEAN`, idempotent, one atomic batch, audited with the counts. Photo bytes go on the next daily receipt sweep (the rows naming them are gone).
   - The alert and the integrity card count every group table, not only `access`.
   - Deliberately **manual**, not in the cron: current deletion paths are atomic, so a new orphan means a bug; a silent auto-clean would hide it.
2. **Retention purge failed or overdue** had no recovery short of wrangler. "Run purge now" (`POST /maintenance/purge/run`): OPERATIONS_ADMIN, reason code, typed `PURGE`; recorded in job history as `admin.purge`, so the failed/overdue alert clears; audited as `maintenance.purge.manual`.

## Considered and not added

- Admin-triggered auth or receipt cleanup: both are consumer-cron jobs; the receipt sweep needs the R2 binding the admin Worker deliberately lacks. The existing alerts already say when they stop running.
- Deleting idle accounts/devices with no group: retention policy decision (DATA_INVENTORY G5), not housekeeping.
- Bulk group deletion: single scheduled deletion with a 7-day grace stays the only path.

## Status

- [x] Plan
- [x] Worker: `orphanGroupCounts` / `deleteOrphanGroupRows` in `groupData.ts`, routes, alert, tests
- [x] Admin UI: Housekeeping card on Operations
- [x] Merged 26abce6 (#168); admin prod deployed 2026-11-11 (64ecfdbc), staging skipped by owner
- [ ] Owner: click through Operations on prod, clean the 55 orphaned rows
