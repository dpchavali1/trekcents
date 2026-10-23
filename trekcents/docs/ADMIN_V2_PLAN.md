# Admin V2 plan: insights dashboard

Status: Phases 1, 2 and 3 built; remaining work is rollout (see below). Update the checklist at the bottom as work lands.

## Where things stand (2026-10-22)

- Merged to `main` (checked 2026-10-22: `aee79e8` and the production deploy commit `eb5909f` are ancestors of `main`); branch `admin-v2-metrics` deleted. Still open: owner click-through under lower roles, production sign-in check, confirming the first cron run.
- Staging: migration 0023 applied to `trekcents-staging`; admin Worker deployed as `monisplit-admin-staging` (version `270f6835`) with the dashboard at `/app/`. Nothing seen against a real Access/Google session yet; the metrics cron first runs 03:37 UTC and backfills history.
- Production (2026-10-22): migration 0023 applied to `trekcents`; admin Worker `monisplit-admin` deployed (version `e3cc216a`, `admin.monisplit.com`). The Worker went out minutes before the migration, so the dashboard briefly errored. Branch pushed to origin, not merged to main. Privacy policy reworded in `05447f6`; confirm it is published wherever it is hosted. Not yet checked: signing in to the production dashboard, and the first cron run (03:37 UTC, backfills history; see Operations > jobs). `metrics_daily` and `job_runs` are never purged (the policy says so).
- Worker suite: 476 tests green. Dashboard: `admin/ui` (React + Vite, hash routes, inline-SVG charts); `npm --prefix admin/ui run build` writes gitignored `admin/public/app/`, so build before every deploy.
- Pages built: Overview (KPIs, trends, alerts, CSV link), Groups, Operations (jobs, integrity, audit chain), Admins.

## Next up: rollout

All Phase 2 pages exist and are deployed to staging (`monisplit-admin-staging`, version `d3d1ee94`). On 2026-10-22 the owner clicked through every page on staging and all worked (one role only; other roles not yet checked). Next: check the pages under the lower roles, add Playwright role-gating tests, then production rollout (migration 0023 on `trekcents`, `npm --prefix admin/ui run build`, `wrangler deploy --config wrangler.admin.toml` with no `--env`) once the privacy policy covers admin retention.
New routes this round: `/insights/retention` (aggregate), `/security/audit` and `/security/locks` (SECURITY_ADMIN, audited).
Authoritative privacy rules: `docs/ADRs/ADR-005-admin.md` (decisions 8 and 12).

## Constraints

1. **Privacy.** Admins see ids, counts, timestamps, statuses and masked identifiers only. No expense
   text, amounts, participant names, full emails or receipts. No client telemetry. Insights are
   aggregate and operational. `PRIVACY_POLICY.md` ("no analytics") must be reworded to
   "aggregate operational counts, no tracking" before production use.
2. **CSP.** Admin pages run under `default-src 'none'; script-src 'self'; style-src 'self'`. No CDN
   charting libraries, no inline script or style. Charts are hand-rolled inline SVG.
3. **No history.** Session, rate-limit and auth-flow rows are purged after about 24 hours, and cron
   results exist only in logs. Trends need a daily rollup table.
4. **Data quality.** `devices` is not a user count (every reinstall registers a new uid), and
   `access` holds orphan rows for deleted groups. Metrics must join through live `groups`.

## Phase 1: metrics foundation (worker)

- Migration `metrics_daily(day, metric, value)`, filled by the existing admin cron (`37 3 * * *`).
  Counts only. Backfill what `created_at` columns allow.
- Migration `job_runs`: persist each cron job's counts so job health is queryable.
- Metric definitions:
  - Active users: distinct uids with a non-revoked `access` row in a live group, or an `operations`
    row in the window. Never `devices`.
  - Groups: total, active in 7 and 30 days, created per day, size distribution.
  - Expenses: count and added per day. No amounts.
  - Auth: new identities by provider, logins per day, locked accounts.
  - Receipts by status and failure code; push tokens registered and cleared.
  - Invites created, used, expired; change-request approval rates; settlement requests by status.
- Read-only routes (READONLY role, audited, no content): `/insights/overview`,
  `/insights/timeseries?metric=&window=`, `/insights/groups`, `/insights/accounts` (masked),
  `/ops/jobs`, `/ops/integrity-summary`.
- Fleet-wide integrity summary using the existing INTEGRITY checks (first finding: orphan access rows).

## Phase 2: admin UI

- React + Vite + TypeScript in `admin/`, inline-SVG charts, brand accent #1330D4, light and dark.
- Pages: Overview, Growth, Groups, Accounts, Operations, Integrity, Support, Security and audit,
  Danger zone.
- Preserve: textContent-style rendering, `data-min` role gating, CSRF, typed confirm, idempotency
  keys, 15-minute re-auth on destructive actions.

## Phase 3: roadmap gaps

Admin role management and SUPERADMIN; in-place re-auth; staging vs production comparison (needs a
second D1 binding); `audit_checkpoint`; threshold alerts; aggregate-only CSV export.

## Phase 4: tests and rollout

No-content assertions on every new endpoint; audit row per route; Playwright for role gating.
Staging (`monisplit-admin-staging`) first, then production behind Cloudflare Access, after the
privacy policy covers admin retention.

## Checklist

- [x] Phase 1 migrations: `0023_admin_metrics.sql` (`metrics_daily`, `job_runs`), uncommitted, not yet applied to staging or prod
- [x] Phase 1 metric rollup + backfill: `worker/src/admin/metrics.ts`, wired into the admin cron (`index.ts`)
- [x] Phase 1 routes + tests: `/insights/overview`, `/insights/timeseries`, `/ops/jobs`, `/ops/integrity-summary`; 6 tests in `admin.test.ts`, full worker suite green (463)
- [x] `/insights/groups` paged directory (ids and counts, audited). No accounts list on purpose: audit 2.5 allows exact-match account lookup only.
- [ ] Phase 1 left: apply migration 0023 on staging and verify the cron backfill
- Note: INTEGRITY-011 means an access row whose linked participant is missing, not an access row for a deleted group. Orphan-group access rows are reported separately as `orphanAccessRows` / `access_rows_orphaned`.
- [x] Phase 2 UI first cut: `admin/ui` (React + Vite, hash routes, inline-SVG charts) with Overview, Groups, Operations. Build: `npm --prefix admin/ui run build` writes `admin/public/app/` (gitignored), run it before deploying the admin Worker. Not yet seen against a real Access/Google session, so no visual check done.
- [x] Phase 2 remaining pages: Growth (retention by first-seen device week), Accounts (exact lookup), Support (cases board), Security and audit (audit log, locks), Danger zone (deletion schedule/cancel). Shared `ConfirmPanel` in `ui.tsx`. 478 worker tests green.
- [x] Phase 3 (part): threshold alerts (`/ops/alerts`, banner on Overview; dashboard-only, nothing pushed), aggregate CSV export (`/insights/export`, audited), audit hash-chain verification plus daily `admin.audit-checkpoint` (`/ops/audit-verify`, SECURITY_ADMIN). 468 worker tests green.
- [x] Phase 3 (part 2): admin management (`/admins/invite|role|disable|enable`, SECURITY_ADMIN, recent auth, typed confirm, audited, no address in audit rows; guards: not yourself, not the last active security admin) and in-place re-auth (`/auth/reauth`, Google `prompt=login`, must be the same account, only moves `reauth_at`). Admins page in the dashboard. 473 worker tests green.
- Decision: no SUPERADMIN. SECURITY_ADMIN is already the top role and the `role` CHECK constraint would need a table rebuild.
- [ ] Phase 3 left: staging vs production comparison (blocked by one D1 per admin Worker); pushing alerts to email or push (external service)
- [x] Phase 4 (part): table-driven worker test that every route refuses the role one rank below its `minRole` (`admin.test.ts`, 74 tests in file). Decision: no Playwright; it would need a real Access/Google session and the server is the gate, the UI only hides nav.
- [x] Privacy policy wording and production rollout (see Where things stand)
- [ ] Phase 4 left: owner click-through under the lower roles; production sign-in check; confirm first cron run; merge to main
