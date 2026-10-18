# ADR-005: Admin console architecture, auth, roles, audit and retention

**Status:** ACCEPTED by the owner on 2026-10-17 (all defaults, gate P3 cleared) · **Date:** 2026-10-17 · **Spec:** `MoniSplit_UX_9Plus_Admin_Master_Design.md` 8-12, 23-26 · **Audit:** `UX_9PLUS_PHASE0_AUDIT.md` 2.3-2.5, 4.2

Every item marked **[Q#]** is an owner question from the audit (4.2) answered with the audit's recommended default. Change any of them before accepting; nothing below is built yet.

## Context
Support and operations are manual today. The admin console needs to read account and group metadata and, later, run destructive actions (session revoke, invite revoke, lock, group deletion). The consumer Worker `trekcents-api` serves real users; D1 has no per-table permissions; `audit` is per-group and not immutable.

## Decision
1. **Separate Worker `monisplit-admin` (+ `-staging`)** with its own `wrangler.admin.toml`, serving the admin SPA from `admin/` as assets. It binds the same D1 database as the matching consumer environment and imports shared modules from `worker/src` (crypto, ratelimit, log, Google verifier, cleanup functions). The consumer Worker is not changed except for the later, separately flagged account-lock and feature-override edits.
2. **Hosts [Q10]:** `admin.monisplit.com` (production) and `admin.staging.monisplit.com` (staging). Staging admin binds only the staging D1, production admin only production D1. The session claim carries `ENVIRONMENT`, checked like the consumer tokens.
3. **Auth [Q1, Q2]:** Cloudflare Access in front of each admin host as the MFA, allowlist and IP/country gate. The Worker also verifies the Access JWT (`Cf-Access-Jwt-Assertion`: team domain and AUD) and requires its own Google OIDC login bound to a stored Google `sub`. Assumes personal Gmail, so `hd` is not required and the allowlist is by `sub`. Google ID tokens carry no reliable `amr`, so MFA enforcement is Access plus Google 2SV, not server-visible.
4. **Admin session:** `__Host-` cookie, hashed id in `admin_sessions`, short TTL, CSRF token on mutations, Origin check, `reauth_at` for step-up. Consumer cookies and bearer tokens are rejected on the admin host by construction (different host, different secrets).
5. **Roles:** one row per admin in `admin_users` with role in `SUPPORT_READONLY`, `SUPPORT_OPERATOR`, `OPERATIONS_ADMIN`, `SECURITY_ADMIN` (spec 9.1). `SUPERADMIN` is not built. Role changes are audited. Initial admins: the owner only, as `SECURITY_ADMIN` [Q10]. No admin role is added to the group `access` table.
6. **Audit:** new `admin_audit` table, append-only via `BEFORE UPDATE`/`BEFORE DELETE` triggers that `RAISE(ABORT)`, with `prev_hash`/`row_hash` so tampering is detectable. The triggers stop bugs, not a hostile deploy. Every mutating route writes one row; a test asserts this for the whole route table. The existing per-group `audit` stays as group history and is not reused.
7. **Routes:** a fixed route table under `/admin-api/v1/*`. No SQL passthrough and no free-form dispatcher. Destructive routes (Phases 4-6) need preview, confirm, reason code, idempotency key (`admin_idempotency`), audit, and re-auth where the audit marks R.
8. **Data exposure:** responses contain ids, counts, timestamps, statuses and masked identifiers only. No expense descriptions, amounts, participant names, emails or receipt images. Enforced by no-content tests on every response shape.
9. **Headers:** admin `_headers` per audit 2.3 (`default-src 'none'`, `frame-ancestors 'none'`, `no-store`, `X-Robots-Tag: noindex`). Nothing in `web/` links to the admin host; a test asserts it.
10. **Kill switch [Q5]:** deploy-only for now. Admin shows feature flags read-only. A D1 `feature_overrides` read by `/v1/config` is deferred until after 1.0 and needs a consumer-path test.
11. **Retention [Q11]:** `admin_audit` 2 years, closed `support_cases` 12 months after close. The privacy policy is updated before the first admin write route ships.
12. **Support diagnostics [Q9]:** user-pasted diagnostics are the only client-state source. No server-side client telemetry.

## Migrations
`0018_admin_foundation.sql` (this phase): `admin_users`, `admin_sessions`, `admin_audit` (+ triggers), `admin_idempotency`. Later: `0019_support.sql`, `0020` (release registry, maintenance, deletion). Next free number is `0018` (last is `0017_auth_flow_uid`).

## Phase 3 slices
3a this ADR · 3b extract the Google verifier with consumer behaviour unchanged (existing `webauth.test.ts` and `shared-login.test.ts` pass untouched) · 3c shell, Worker, migration, login, session, CSRF, role gate, audit writer · 3d health dashboard and exact-id masked lookup. Read-only; no destructive controls.

## Phase 4 slice (support operations)
`0019_support.sql` adds `support_cases` and `support_case_events`. New routes (fixed table, all audited): session preview/revoke (one or all), push-token clear, invite preview/revoke, support cases (create, note, status, list, get), group integrity check, push/sync snapshot. Destructive routes take reason code, typed confirm word and idempotency key; "revoke all sessions" also needs a sign-in within the last 15 minutes (there is no in-place step-up flow yet: sign out and in again). Revoking a session does not invalidate access tokens already issued. Integrity check covers payer/split references, ownerless group, orphan access, duplicate claims, receipt references and feed sequence; it does not yet check zero-sum balances, split shapes or recurring references. The user-facing "Copy support diagnostics" button (spec 28) is a client feature and is not built.

## Phase 4/5 follow-ups built
`0020_admin_retention.sql` turns the audit delete-trigger into an age gate (only rows older than 730 days can be deleted); a daily cron (`retention.ts`) purges audit rows after 2 years, closed cases after 12 months, and expired admin sessions and idempotency keys. Phase 5 read-only slice: `/features` (server-accepts and kill state from display-only copies of FEATURES_ON/OFF in `wrangler.admin.toml`, a test keeps them equal to `wrangler.toml`) and `/migrations` (wrangler's `d1_migrations`). Not built: release registry, deployment status and staging/production comparison (each admin Worker binds only its own database by design, so a comparison needs either a second binding or a manual registry).

## Phase 6 slice (maintenance and deletion)
`0021_admin_maintenance.sql` adds `account_locks` and `group_deletions`. Admin routes (OPERATIONS_ADMIN): group deletion dry run (`/groups/deletion/preview`, row counts per table, no content), schedule (typed confirm is the group id, sign-in within 15 minutes, executes after 7 days), cancel, list, and a retention-purge dry run (`/maintenance/dry-run`). SECURITY_ADMIN: account lock (sign-in within 15 minutes; revokes all sessions) and unlock. The admin Worker has no R2 binding, so it only schedules: the consumer Worker's daily cron (`groupDeletion.ts`) deletes receipt objects first, then every row of the group in one batch (`groupData.ts` is the single table list; a test fails if a migration adds a table with a `group_id` that is not in it), then writes a `maintenance.group-delete` audit row. If the bucket fails the group stays scheduled and is retried. This is the second consumer change the ADR flagged: `resolvePrincipal` refuses a locked uid with `ACCESS_DENIED` ("This account is locked", reusing an existing code so the clients need no change). Not built: group writes are not frozen while a deletion is pending; a locked account can still complete a sign-in (it just gets nothing from the API); no grace-period setting (fixed at 7 days); lock does not invalidate access tokens' remaining lifetime beyond the per-request lock check, which is immediate.

## Alternatives rejected
- **One Worker with a host check:** feasible, but one routing mistake serves admin to consumers or the reverse. Rejected for blast radius.
- **Consumer email OTP for admin:** spec 10 forbids it alone; no MFA.
- **Reusing the group `audit` table:** `group_id NOT NULL`, mutable, not admin-scoped.

## Consequences
- The admin Worker can write every table. Mitigation is the fixed route table, no SQL passthrough and the audit-per-mutation test.
- Cloudflare Access and two OAuth clients (staging, production) must be created by the owner before 3c can be deployed.
- Phase 3 starts only after the 1.0 store launch is not at risk (audit 4.3).

## Owner actions needed
1. Accept or change each [Q#] default above.
2. Confirm the admin hostnames exist or can be created on `monisplit.com`.
3. Create Cloudflare Access applications and Google OAuth clients (staging first) when 3c is ready.
