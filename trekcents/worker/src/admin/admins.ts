import { randomToken } from '../crypto';
import { commandError } from '../errors';
import { parseAction, requireRecentAuth, runAdminAction } from './actions';
import { ADMIN_ROLES, type AdminRole, type AdminSession } from './auth';
import type { AdminEnv } from './env';

// Admin management (SECURITY_ADMIN only). No SUPERADMIN: SECURITY_ADMIN is already the top role, and the role column's CHECK constraint would need a table rebuild.
// Guards: never yourself, never the last active SECURITY_ADMIN, e-mail is the allow-list entry and binds to a Google account on first sign-in.
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}$/;
const ADMIN_ID = /^[A-Za-z0-9_-]{8,64}$/;

const roleParam = (v: unknown): AdminRole => {
  if (typeof v !== 'string' || !(ADMIN_ROLES as readonly string[]).includes(v)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid role.');
  return v as AdminRole;
};
const idParam = (v: unknown) => {
  if (typeof v !== 'string' || !ADMIN_ID.test(v)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid admin id.');
  return v;
};
const refuse = (msg: string) => commandError('failed-precondition', 'INVALID_ARGUMENT', msg);

const ACTIVE_SECURITY = "role = 'SECURITY_ADMIN' AND disabled_at IS NULL AND google_sub IS NOT NULL";
const activeSecurityAdmins = async (env: AdminEnv) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM admin_users WHERE ${ACTIVE_SECURITY}`).first<{ n: number }>())?.n ?? 0;

/**
 * Runs after the change in the same batch: aborts it (NULL into the NOT NULL role) unless at least one active, bound
 * SECURITY_ADMIN remains. D1 runs batches one at a time, so of two admins demoting or disabling each other at once, the
 * second batch sees the first's result and rolls back; its retry then fails the actor's live-role check.
 */
const securityRemainsGuard = (env: AdminEnv, session: AdminSession) =>
  env.DB.prepare(`UPDATE admin_users SET role = CASE WHEN (SELECT COUNT(*) FROM admin_users WHERE ${ACTIVE_SECURITY}) >= 1 THEN role ELSE NULL END WHERE admin_id = ?`)
    .bind(session.adminId);

interface Target { admin_id: string; role: AdminRole; disabled_at: number | null; google_sub: string | null }
async function loadTarget(env: AdminEnv, id: string, session: AdminSession): Promise<Target> {
  if (id === session.adminId) throw refuse('You cannot change your own access.');
  const t = await env.DB.prepare('SELECT admin_id, role, disabled_at, google_sub FROM admin_users WHERE admin_id = ?').bind(id).first<Target>();
  if (!t) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
  return t;
}
/** The early, readable refusal. The batch guard above is what actually holds under concurrency. */
async function assertNotLastSecurity(env: AdminEnv, t: Target) {
  if (t.role === 'SECURITY_ADMIN' && t.disabled_at === null && t.google_sub !== null && (await activeSecurityAdmins(env)) <= 1) throw refuse('That is the last active security admin.');
}

export async function inviteAdmin(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'INVITE');
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL.test(email)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid email.');
  const role = roleParam(body.role);
  requireRecentAuth(session, now);
  return runAdminAction(env, session, a, 'admin.invite', now, requestId, async () => {
    // A concurrent invite of the same e-mail fails the batch on UNIQUE(email); the retry lands here and refuses.
    if (await env.DB.prepare('SELECT 1 AS x FROM admin_users WHERE email = ?').bind(email).first()) throw refuse('That email is already an admin.');
    const id = randomToken(12);
    return {
      statements: [env.DB.prepare('INSERT INTO admin_users (admin_id, email, role, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, email, role, session.adminId, now)],
      // The e-mail is a person's address: the audit row keeps the id and role, never the address.
      audit: { targetType: 'admin', targetId: id, after: { role } },
      result: { adminId: id, role, pendingFirstSignIn: true },
    };
  });
}

export async function setAdminRole(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'CHANGE');
  const id = idParam(body.adminId), role = roleParam(body.role);
  requireRecentAuth(session, now);
  return runAdminAction(env, session, a, 'admin.role', now, requestId, async () => {
    const t = await loadTarget(env, id, session);
    if (t.role === role) return { statements: [], audit: null, result: { adminId: id, role, changed: false } };
    if (role !== 'SECURITY_ADMIN') await assertNotLastSecurity(env, t);
    return {
      statements: [
        // Optimistic: aborts if the role changed since it was read, so the audit's "from" is what was replaced. Sessions read the role live.
        env.DB.prepare('UPDATE admin_users SET role = CASE WHEN role = ?2 THEN ?3 ELSE NULL END WHERE admin_id = ?1').bind(id, t.role, role),
        securityRemainsGuard(env, session),
      ],
      audit: { targetType: 'admin', targetId: id, after: { from: t.role, to: role } },
      result: { adminId: id, role, changed: true },
    };
  });
}

export async function setAdminDisabled(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string, disable: boolean) {
  const a = parseAction(body, disable ? 'DISABLE' : 'ENABLE');
  const id = idParam(body.adminId);
  requireRecentAuth(session, now);
  return runAdminAction(env, session, a, disable ? 'admin.disable' : 'admin.enable', now, requestId, async () => {
    const t = await loadTarget(env, id, session);
    if (disable) await assertNotLastSecurity(env, t);
    const statements = disable
      ? [
          env.DB.prepare('UPDATE admin_users SET disabled_at = ?1 WHERE admin_id = ?2 AND disabled_at IS NULL').bind(now, id),
          env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id = ?').bind(id),
          securityRemainsGuard(env, session),
        ]
      : [env.DB.prepare('UPDATE admin_users SET disabled_at = NULL WHERE admin_id = ?').bind(id)];
    return { statements, audit: { targetType: 'admin', targetId: id, after: { role: t.role } }, result: { adminId: id, disabled: disable } };
  });
}
