import { commandError } from '../errors';
import { sha256Hex } from '../crypto';
import { parseAction, requireRecentAuth, withIdempotency, type ActionBody } from './actions';
import { writeAudit } from './audit';
import type { AdminSession } from './auth';
import type { AdminEnv } from './env';

const UID = /^[A-Za-z0-9_-]{8,64}$/;
const GROUP_ID = /^[A-Za-z0-9_-]{4,64}$/;
const REF = /^[A-Za-z0-9_-]{6,64}$/;

const uidParam = (v: unknown) => {
  if (typeof v !== 'string' || !UID.test(v)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid uid.');
  return v;
};

/** Opaque handle for one session: a prefix of its stored id/hash, enough to pick it from a list, useless as a credential. */
const handle = (stored: string) => stored.slice(0, 10);

/** What a session revoke would hit. Ids are never full: only handles, timestamps and counts. */
export async function previewSessions(env: AdminEnv, uid: string, now: number) {
  uidParam(uid);
  const db = env.DB;
  const [web, native, push] = await Promise.all([
    db.prepare('SELECT session_id_hash AS id, created_at, last_seen_at AS last FROM web_sessions WHERE uid = ?1 AND revoked_at IS NULL AND expires_at > ?2 AND absolute_expires_at > ?2 ORDER BY last_seen_at DESC LIMIT 20').bind(uid, now)
      .all<{ id: string; created_at: number; last: number }>(),
    db.prepare('SELECT session_id AS id, created_at, last_used_at AS last FROM native_sessions WHERE uid = ?1 AND revoked_at IS NULL AND idle_expires_at > ?2 ORDER BY last_used_at DESC LIMIT 20').bind(uid, now)
      .all<{ id: string; created_at: number; last: number }>(),
    db.prepare('SELECT COUNT(*) AS n FROM push_tokens WHERE uid = ?').bind(uid).first<{ n: number }>(),
  ]);
  const shape = (kind: 'web' | 'native') => (r: { id: string; created_at: number; last: number }) => ({ kind, ref: handle(r.id), createdAt: r.created_at, lastUsedAt: r.last });
  return {
    uid,
    sessions: [...web.results.map(shape('web')), ...native.results.map(shape('native'))],
    pushTokens: push?.n ?? 0,
    note: 'Access tokens already issued stay valid until they expire. Push tokens are not removed by a session revoke.',
  };
}

async function audit(env: AdminEnv, session: AdminSession, a: ActionBody, now: number, requestId: string, action: string, targetType: string, targetId: string, after: unknown) {
  await writeAudit(env.DB, { adminId: session.adminId, role: session.role, action, targetType, targetId, reasonCode: a.reasonCode, reasonText: a.reasonText, after, requestId }, now);
}

/** scope "all" revokes every live session of the uid (needs a recent sign-in); scope "one" revokes the session matching `ref`. */
export async function revokeSessions(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'REVOKE');
  const uid = uidParam(body.uid);
  const scope = body.scope;
  if (scope !== 'all' && scope !== 'one') throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'scope must be all or one.');
  if (scope === 'all') requireRecentAuth(session, now);
  const action = `session.revoke.${scope}`;
  const { result } = await withIdempotency(env, session, a.idempotencyKey, action, now, async () => {
    const db = env.DB;
    let web = 0, native = 0;
    if (scope === 'all') {
      const w = await db.prepare('UPDATE web_sessions SET revoked_at = ?1 WHERE uid = ?2 AND revoked_at IS NULL').bind(now, uid).run();
      const n = await db.prepare('UPDATE native_sessions SET revoked_at = ?1 WHERE uid = ?2 AND revoked_at IS NULL').bind(now, uid).run();
      web = w.meta.changes ?? 0; native = n.meta.changes ?? 0;
    } else {
      const ref = body.ref;
      if (typeof ref !== 'string' || !REF.test(ref) || ref.length > 10) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid session ref.');
      // The prefix must pick exactly one live session of this uid, so a short ref can never revoke a neighbour.
      const hits = await db.prepare(`SELECT 'web' AS kind, session_id_hash AS id FROM web_sessions WHERE uid = ?1 AND revoked_at IS NULL AND substr(session_id_hash, 1, ?3) = ?2
        UNION ALL SELECT 'native', session_id FROM native_sessions WHERE uid = ?1 AND revoked_at IS NULL AND substr(session_id, 1, ?3) = ?2`).bind(uid, ref, ref.length).all<{ kind: string; id: string }>();
      if (hits.results.length !== 1) throw commandError('not-found', 'INVALID_ARGUMENT', 'No single matching session.');
      const hit = hits.results[0];
      if (hit.kind === 'web') await db.prepare('UPDATE web_sessions SET revoked_at = ?1 WHERE session_id_hash = ?2 AND uid = ?3').bind(now, hit.id, uid).run();
      else await db.prepare('UPDATE native_sessions SET revoked_at = ?1 WHERE session_id = ?2 AND uid = ?3').bind(now, hit.id, uid).run();
      web = hit.kind === 'web' ? 1 : 0; native = hit.kind === 'native' ? 1 : 0;
    }
    const out = { uid, scope, revoked: { web, native } };
    await audit(env, session, a, now, requestId, action, 'account', (await sha256Hex(uid)).slice(0, 16), out.revoked);
    return out;
  });
  return result;
}

/** Push cleanup: deletes the uid's stored push tokens. They re-register the next time the app opens. */
export async function clearPushTokens(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'CLEAR');
  const uid = uidParam(body.uid);
  const { result } = await withIdempotency(env, session, a.idempotencyKey, 'push.clear', now, async () => {
    const r = await env.DB.prepare('DELETE FROM push_tokens WHERE uid = ?').bind(uid).run();
    const out = { uid, removed: r.meta.changes ?? 0 };
    await audit(env, session, a, now, requestId, 'push.clear', 'account', (await sha256Hex(uid)).slice(0, 16), { removed: out.removed });
    return out;
  });
  return result;
}

export async function previewInvites(env: AdminEnv, groupId: string, now: number) {
  if (!GROUP_ID.test(groupId)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid group id.');
  const { results } = await env.DB.prepare('SELECT invite_id, role, created_at, expires_at, max_uses, uses, revoked_at FROM invites WHERE group_id = ? ORDER BY created_at DESC LIMIT 50')
    .bind(groupId).all<{ invite_id: string; role: string; created_at: number; expires_at: number; max_uses: number; uses: number; revoked_at: number | null }>();
  // token_hash is never selected: an invite is identified by its id only.
  return {
    groupId,
    invites: results.map((i) => ({
      inviteId: i.invite_id, role: i.role, createdAt: i.created_at, expiresAt: i.expires_at, uses: i.uses, maxUses: i.max_uses,
      state: i.revoked_at !== null ? 'revoked' : i.expires_at <= now ? 'expired' : i.uses >= i.max_uses ? 'used up' : 'active',
    })),
  };
}

export async function revokeInvite(env: AdminEnv, session: AdminSession, body: Record<string, unknown>, now: number, requestId: string) {
  const a = parseAction(body, 'REVOKE');
  const groupId = body.groupId, inviteId = body.inviteId;
  if (typeof groupId !== 'string' || !GROUP_ID.test(groupId)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid group id.');
  if (typeof inviteId !== 'string' || !REF.test(inviteId)) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid invite id.');
  const { result } = await withIdempotency(env, session, a.idempotencyKey, 'invite.revoke', now, async () => {
    const inv = await env.DB.prepare('SELECT revoked_at FROM invites WHERE invite_id = ? AND group_id = ?').bind(inviteId, groupId).first<{ revoked_at: number | null }>();
    if (!inv) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown invite.');
    const already = inv.revoked_at !== null;
    if (!already) await env.DB.prepare('UPDATE invites SET revoked_at = ? WHERE invite_id = ? AND group_id = ? AND revoked_at IS NULL').bind(now, inviteId, groupId).run();
    const out = { groupId, inviteId, alreadyRevoked: already };
    await audit(env, session, a, now, requestId, 'invite.revoke', 'invite', inviteId, { groupId, alreadyRevoked: already });
    return out;
  });
  return result;
}
