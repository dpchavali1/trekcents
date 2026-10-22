import { randomToken } from '../crypto';
import { commandError } from '../errors';
import { parseAction, requireRecentAuth, withIdempotency } from './actions';
import { writeAudit } from './audit';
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

const audit = (env: AdminEnv, session: AdminSession, a: { reasonCode: string; reasonText?: string }, now: number, requestId: string, action: string, targetId: string, after: unknown) =>
  writeAudit(env.DB, { adminId: session.adminId, role: session.role, action, targetType: 'admin', targetId, reasonCode: a.reasonCode, reasonText: a.reasonText, after, requestId }, now);

const activeSecurityAdmins = async (env: AdminEnv) =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'SECURITY_ADMIN' AND disabled_at IS NULL AND google_sub IS NOT NULL").first<{ n: number }>())?.n ?? 0;

interface Target { admin_id: string; role: AdminRole; disabled_at: number | null; google_sub: string | null }
async function loadTarget(env: AdminEnv, id: string, session: AdminSession): Promise<Target> {
  if (id === session.adminId) throw refuse('You cannot change your own access.');
  const t = await env.DB.prepare('SELECT admin_id, role, disabled_at, google_sub FROM admin_users WHERE admin_id = ?').bind(id).first<Target>();
  if (!t) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not found.');
  return t;
}
/** Would removing this admin's SECURITY_ADMIN standing leave nobody able to manage admins? */
async function assertNotLastSecurity(env: AdminEnv, t: Target) {
  if (t.role === 'SECURITY_ADMIN' && t.disabled_at === null && t.google_sub !== null && (await activeSecurityAdmins(env)) <= 1) throw refuse('That is the last active security admin.');
}

export async function inviteAdmin(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'INVITE');
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL.test(email)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid email.');
  const role = roleParam(body.role);
  requireRecentAuth(session, now);
  const { result } = await withIdempotency(env, session, a.idempotencyKey, 'admin.invite', now, async () => {
    const id = randomToken(12);
    try {
      await env.DB.prepare('INSERT INTO admin_users (admin_id, email, role, created_by, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(id, email, role, session.adminId, now).run();
    } catch (e) {
      if (/UNIQUE/i.test(String(e))) throw refuse('That email is already an admin.');
      throw e;
    }
    // The e-mail is a person's address: the audit row keeps the id and role, never the address.
    await audit(env, session, a, now, requestId, 'admin.invite', id, { role });
    return { adminId: id, role, pendingFirstSignIn: true };
  });
  return result;
}

export async function setAdminRole(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'CHANGE');
  const id = idParam(body.adminId), role = roleParam(body.role);
  requireRecentAuth(session, now);
  const { result } = await withIdempotency(env, session, a.idempotencyKey, 'admin.role', now, async () => {
    const t = await loadTarget(env, id, session);
    if (t.role === role) return { adminId: id, role, changed: false };
    if (role !== 'SECURITY_ADMIN') await assertNotLastSecurity(env, t);
    await env.DB.prepare('UPDATE admin_users SET role = ? WHERE admin_id = ?').bind(role, id).run(); // sessions read the role live, so this applies at once
    await audit(env, session, a, now, requestId, 'admin.role', id, { from: t.role, to: role });
    return { adminId: id, role, changed: true };
  });
  return result;
}

export async function setAdminDisabled(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string, disable: boolean) {
  const a = parseAction(body, disable ? 'DISABLE' : 'ENABLE');
  const id = idParam(body.adminId);
  requireRecentAuth(session, now);
  const { result } = await withIdempotency(env, session, a.idempotencyKey, disable ? 'admin.disable' : 'admin.enable', now, async () => {
    const t = await loadTarget(env, id, session);
    if (disable) {
      await assertNotLastSecurity(env, t);
      await env.DB.batch([
        env.DB.prepare('UPDATE admin_users SET disabled_at = ?1 WHERE admin_id = ?2 AND disabled_at IS NULL').bind(now, id),
        env.DB.prepare('DELETE FROM admin_sessions WHERE admin_id = ?').bind(id),
      ]);
    } else {
      await env.DB.prepare('UPDATE admin_users SET disabled_at = NULL WHERE admin_id = ?').bind(id).run();
    }
    await audit(env, session, a, now, requestId, disable ? 'admin.disable' : 'admin.enable', id, { role: t.role });
    return { adminId: id, disabled: disable };
  });
  return result;
}
