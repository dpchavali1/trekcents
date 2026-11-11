# Project review 2026-11-11 — fix progress

Review: `docs/PROJECT_REVIEW_2026-11-11.md`. All five findings are fixed on branch `review-2026-11-11-fixes`.

| # | Finding | Fix | Tests |
|---|---------|-----|-------|
| 1 | Concurrent admin changes can remove every security admin | `runAdminAction` (`worker/src/admin/actions.ts`) rechecks the actor's live role on every attempt, and puts an actor guard plus a "≥1 active security admin" guard (`admins.ts`) inside the same D1 batch as the role or disable change. A lost race rolls back and retries, and the retry refuses with ACCESS_DENIED. The role update is optimistic (aborts if the target's role changed). | `worker/test/admin.test.ts` "admin actions commit atomically": mutual demote, demote vs. disable, disable vs. disable, stale early check |
| 2 | Admin mutations commit without audit/replay record | Every keyed admin action commits mutation + audit row (`auditStmt`) + idempotency row in one batch. Support-case writes use `commitWithAudit` (`audit.ts`). | injected audit-insert failure leaves no lock, no revoke, no key, no audit |
| 3 | Admin deploy publishes stale/missing dashboard | `scripts/deploy-admin.sh` installs all four projects, runs worker + dashboard tests, rebuilds `admin/public/app`, asserts `index.html` and every referenced asset exist, and backs up D1 before migrating. CI runs `admin/ui` tests + build. | asset check verified locally against a removed asset |
| 4 | Admin idempotency not bound to target/request | Migration `0025` adds `request_hash`, a canonical hash of action + every request field except key/confirm. A mismatch is refused. The key is inserted in the mutation batch (plain INSERT), so a simultaneous same-key call rolls back and replays. The dashboard (`admin/ui/src/api.ts` `idempotencyKeyFor`) keeps one key per identical action until the server gives a definite answer, and `act` returns the response body. | key reuse for another target/reason refused; twin same-key calls run once; expired key gives way; `admin/ui/src/api.test.ts` |
| 5 | iOS share-store erase failures suppressed | Swift `clearAll` throws if the store still exists after removal (an absent store or missing App Group counts as success). `clearShareState` no longer swallows the bridge rejection. The switch cleanup runs it in its `allSettled` set (→ `SwitchCleanupError`, journal kept), and Settings "delete data" fails and can be retried. | `tests/share/clearShareState.test.ts`, `tests/data/switchCleanup.test.ts` share-store case |

Verified locally 2026-11-11: worker 590/590, app jest 1203 passed / 1 skipped, admin/ui 6/6 + build, app tsc + lint clean.

## Pending

- Deploy: admin staging deployed (e611b7b1). Admin production deployed 2026-11-11 from fd1b75c (version b22a0824) with `ALLOW_UNVERIFIED_CI=1`, because Actions billing still blocks CI (runs fail in 3s). The script's local gates passed: worker 590/590, admin/ui 6/6 + build. Prod D1 backed up (`backups/trekcents-20261111T170801Z.sql`), then migration 0025 applied to the shared prod D1. The consumer Worker needs no separate migration step.
- iOS: the Swift change is not compiled yet. Build with `scripts/build-ios.sh`, then device-check that reset/switch removes the App Group `MoniSplitShare` folder.
- Live dashboard smoke after deploy: sign in and load `/app/`. The script cannot curl it because Cloudflare Access is in front.
- Not done (out of scope): consumer `groupDeletion.ts` still writes its audit row after the delete batch. Review improvements 3–6 are also not done.
