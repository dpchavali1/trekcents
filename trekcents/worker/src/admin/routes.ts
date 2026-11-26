import { sha256Hex } from '../crypto';
import { rateLimit } from '../ratelimit';
import type { Fetch } from '../webauth/googleOidc';
import { trafficRange, websiteTraffic } from './traffic';
import { commandError } from '../errors';
import { accountGroups, listAccounts, lookupAccount } from './accounts';
import { lookupGroup } from './groups';
import { readBody } from './actions';
import { addNote, createCase, getCase, listCases, setStatus } from './cases';
import { checkGroup, integritySummary } from './integrity';
import { inviteAdmin, setAdminDisabled, setAdminRole } from './admins';
import { groupDirectory } from './insights';
import { evaluateAlerts, metricsCsv, verifyAuditChain } from './ops';
import { overview, recentJobs, timeseries } from './metrics';
import { clearPushTokens, previewInvites, previewSessions, revokeInvite, revokeSessions } from './support';
import { auditLog, deniedAdminLogins, lockedAccounts, retentionCohorts } from './security';
import { syncSnapshot } from './sync';
import { featureOverview, migrationStatus } from './release';
import { cancelGroupDeletion, cleanOrphans, listGroupDeletions, lockAccount, previewGroupDeletion, previewOrphans, runPurgeNow, scheduleGroupDeletion, unlockAccount } from './maintenance';
import { purgeExpired } from './retention';
import { healthSnapshot } from './health';
import { writeAudit } from './audit';
import { clearCookie } from '../webauth/cookies';
import { ADMIN_SESSION_COOKIE, csrfToken, endSession, type AdminRole, type AdminSession } from './auth';
import { adminEnvName, type AdminEnv } from './env';

export interface RouteCtx { env: AdminEnv; request: Request; url: URL; now: number; requestId: string; session: AdminSession; fetch: Fetch }

export interface Route {
  method: 'GET' | 'POST';
  path: string;
  /** Lowest role that may call it. Every route here needs a session; the unauthenticated login routes live in index.ts. */
  minRole: AdminRole;
  /** Changes state: needs Origin + CSRF, and must leave an admin_audit row (asserted for the whole table in admin.test.ts). */
  mutating: boolean;
  /** Require the Access JWT and allowlisted admin session to identify the same person. */
  matchAccessIdentity?: boolean;
  handler(ctx: RouteCtx): Promise<Response>;
}

// Phase 3 is read-only apart from logging out; Phase 4 adds support operations (revoke, cases) behind SUPPORT_OPERATOR. Lookups are GETs but each leaves an admin_audit row (who looked up what, never the result). No SQL passthrough and no generic dispatcher: add a route here or it does not exist.
export const ROUTES: Route[] = [
  {
    method: 'GET', path: '/admin-api/v1/session', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, session }) {
      return Response.json({ admin: { id: session.adminId, email: session.email, role: session.role }, environment: adminEnvName(env), csrf: await csrfToken(env, session.sessionHash), expiresAt: session.expiresAt });
    },
  },
  {
    method: 'POST', path: '/admin-api/v1/auth/logout', minRole: 'SUPPORT_READONLY', mutating: true,
    async handler({ env, session, now, requestId }) {
      await endSession(env, session);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'auth.logout', requestId }, now);
      return new Response(null, { status: 204, headers: { 'Set-Cookie': clearCookie(ADMIN_SESSION_COOKIE) } });
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/health', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, now }) { return Response.json(await healthSnapshot(env, now)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/accounts/lookup', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const out = await lookupAccount(env, url, now);
      // The query is an email or uid: audit only a digest of it.
      const q = url.searchParams.get('email') ?? url.searchParams.get('uid') ?? '';
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'lookup.account', targetType: 'account_query', targetId: (await sha256Hex(q.trim().toLowerCase())).slice(0, 16), requestId }, now);
      return Response.json(out);
    },
  },
  {
    // Full emails: security admin, same person as the Access sign-in, and every page viewed is audited.
    method: 'GET', path: '/admin-api/v1/accounts/list', minRole: 'SECURITY_ADMIN', mutating: false, matchAccessIdentity: true,
    async handler({ env, url, now, requestId, session }) {
      const out = await listAccounts(env, url);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'list.accounts', targetType: 'page', targetId: String(out.page), requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/accounts/groups', minRole: 'SECURITY_ADMIN', mutating: false, matchAccessIdentity: true,
    async handler({ env, url, now, requestId, session }) {
      const out = await accountGroups(env, url);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'list.account_groups', targetType: 'account', targetId: (await sha256Hex(out.uid)).slice(0, 16), requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/groups/lookup', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const out = await lookupGroup(env, url, now);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'lookup.group', targetType: 'group', targetId: out.groupId, requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/accounts/sessions', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const uid = url.searchParams.get('uid') ?? '';
      const out = await previewSessions(env, uid, now);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'preview.sessions', targetType: 'account', targetId: (await sha256Hex(uid)).slice(0, 16), requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'POST', path: '/admin-api/v1/accounts/sessions/revoke', minRole: 'SUPPORT_OPERATOR', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await revokeSessions(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/accounts/push/clear', minRole: 'SUPPORT_OPERATOR', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await clearPushTokens(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/accounts/sync', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const uid = url.searchParams.get('uid') ?? '';
      const out = await syncSnapshot(env, uid, now);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'diagnose.sync', targetType: 'account', targetId: (await sha256Hex(uid)).slice(0, 16), requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/groups/invites', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const groupId = url.searchParams.get('id') ?? '';
      const out = await previewInvites(env, groupId, now);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'preview.invites', targetType: 'group', targetId: groupId, requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'POST', path: '/admin-api/v1/groups/invites/revoke', minRole: 'SUPPORT_OPERATOR', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await revokeInvite(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/groups/integrity', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const groupId = url.searchParams.get('id') ?? '';
      const out = await checkGroup(env, groupId);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'diagnose.integrity', targetType: 'group', targetId: groupId, after: { result: out.result, issues: out.issues.length }, requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/cases', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url }) { return Response.json(await listCases(env, url)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/cases/get', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url }) { return Response.json(await getCase(env, url)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/cases/create', minRole: 'SUPPORT_OPERATOR', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await createCase(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/cases/note', minRole: 'SUPPORT_OPERATOR', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await addNote(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/cases/status', minRole: 'SUPPORT_OPERATOR', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await setStatus(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/features', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env }) { return Response.json(featureOverview(env)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/migrations', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env }) { return Response.json(await migrationStatus(env)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/groups/deletion/preview', minRole: 'OPERATIONS_ADMIN', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const groupId = url.searchParams.get('id') ?? '';
      const out = await previewGroupDeletion(env, groupId, now);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'preview.group-deletion', targetType: 'group', targetId: groupId, requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/groups/deletions', minRole: 'OPERATIONS_ADMIN', mutating: false,
    async handler({ env }) { return Response.json(await listGroupDeletions(env)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/groups/deletion/schedule', minRole: 'OPERATIONS_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await scheduleGroupDeletion(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/groups/deletion/cancel', minRole: 'OPERATIONS_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await cancelGroupDeletion(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/accounts/lock', minRole: 'SECURITY_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await lockAccount(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/accounts/unlock', minRole: 'SECURITY_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await unlockAccount(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/maintenance/dry-run', minRole: 'OPERATIONS_ADMIN', mutating: false,
    async handler({ env, now, requestId, session }) {
      const out = await purgeExpired(env, now, true);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'preview.maintenance', requestId }, now);
      return Response.json({ wouldRemove: out });
    },
  },
  {
    method: 'POST', path: '/admin-api/v1/maintenance/purge/run', minRole: 'OPERATIONS_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await runPurgeNow(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/maintenance/orphans', minRole: 'OPERATIONS_ADMIN', mutating: false,
    async handler({ env, now, requestId, session }) {
      const out = await previewOrphans(env);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'preview.orphans', requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'POST', path: '/admin-api/v1/maintenance/orphans/clean', minRole: 'OPERATIONS_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await cleanOrphans(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/insights/website', minRole: 'OPERATIONS_ADMIN', mutating: false, matchAccessIdentity: true,
    async handler({ env, url, now, session, fetch }) {
      const days = trafficRange(url);
      await rateLimit(env.DB, `admin-website:${await sha256Hex(session.adminId)}`, 20, 60_000, now);
      return Response.json(await websiteTraffic(env, days, fetch, now));
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/insights/overview', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, now }) { return Response.json(await overview(env, now)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/insights/timeseries', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now }) {
      const metric = url.searchParams.get('metric') ?? '';
      if (!/^[a-z0-9_]{1,48}$/.test(metric)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid metric.');
      const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 30));
      return Response.json(await timeseries(env, metric, days, now, url.searchParams.get('complete') === '1'));
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/insights/groups', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const out = await groupDirectory(env, url);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'list.groups', requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/insights/export', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const metrics = (url.searchParams.get('metrics') ?? '').split(',').filter(Boolean);
      if (metrics.length === 0 || metrics.length > 20 || !metrics.every((m) => /^[a-z0-9_]{1,48}$/.test(m))) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid metrics.');
      const days = Math.min(365, Math.max(1, Number(url.searchParams.get('days')) || 30));
      const csv = await metricsCsv(env, metrics, days, now);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'export.metrics', requestId }, now);
      return new Response(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="monisplit-metrics.csv"' } });
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/ops/alerts', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, now }) { return Response.json(await evaluateAlerts(env, now)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/ops/audit-verify', minRole: 'SECURITY_ADMIN', mutating: false,
    async handler({ env, now, requestId, session }) {
      const out = await verifyAuditChain(env);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'verify.audit-chain', requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/ops/jobs', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env }) { return Response.json(await recentJobs(env)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/ops/integrity-summary', minRole: 'OPERATIONS_ADMIN', mutating: false,
    async handler({ env, now, requestId, session }) {
      const out = await integritySummary(env);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'diagnose.fleet-integrity', requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'POST', path: '/admin-api/v1/admins/invite', minRole: 'SECURITY_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await inviteAdmin(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/admins/role', minRole: 'SECURITY_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await setAdminRole(env, session, await readBody(request), now, requestId)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/admins/disable', minRole: 'SECURITY_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await setAdminDisabled(env, session, await readBody(request), now, requestId, true)); },
  },
  {
    method: 'POST', path: '/admin-api/v1/admins/enable', minRole: 'SECURITY_ADMIN', mutating: true,
    async handler({ env, request, session, now, requestId }) { return Response.json(await setAdminDisabled(env, session, await readBody(request), now, requestId, false)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/insights/retention', minRole: 'SUPPORT_READONLY', mutating: false,
    async handler({ env, now }) { return Response.json(await retentionCohorts(env, now)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/security/sign-in-denials', minRole: 'SECURITY_ADMIN', mutating: false, matchAccessIdentity: true,
    async handler({ env, now }) { return Response.json(await deniedAdminLogins(env, now)); },
  },
  {
    method: 'GET', path: '/admin-api/v1/security/audit', minRole: 'SECURITY_ADMIN', mutating: false,
    async handler({ env, url, now, requestId, session }) {
      const out = await auditLog(env, url);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'view.audit-log', requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/security/locks', minRole: 'SECURITY_ADMIN', mutating: false,
    async handler({ env, now, requestId, session }) {
      const out = await lockedAccounts(env);
      await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action: 'list.locks', requestId }, now);
      return Response.json(out);
    },
  },
  {
    method: 'GET', path: '/admin-api/v1/admins', minRole: 'SECURITY_ADMIN', mutating: false,
    async handler({ env }) {
      const { results } = await env.DB.prepare('SELECT admin_id, email, role, disabled_at, google_sub IS NOT NULL AS bound FROM admin_users ORDER BY created_at').all<{ admin_id: string; email: string; role: string; disabled_at: number | null; bound: number }>();
      return Response.json({ admins: results.map((r) => ({ id: r.admin_id, email: r.email, role: r.role, disabled: r.disabled_at !== null, bound: !!r.bound })) });
    },
  },
];

export const findRoute = (method: string, path: string) => ROUTES.find((r) => r.method === method && r.path === path);
export const forbidden = () => commandError('permission-denied', 'ROLE_FORBIDDEN', 'Your role cannot do this.');
