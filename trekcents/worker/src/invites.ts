// Invites and legacy-code redemption (spec 3.4, 9.1 step 7; ADR-004 §6–7), ported from functions/src/invites.ts.
// Every way a token can fail gives the same INVITE_INVALID answer.
import {
  INVITE_LIMITS, parseCreateInvite, parseListInvites, parseRedeemInvite, parseRedeemLegacyCode, parseRevokeInvite,
} from '../../src/domain/groupCommands';
import type { Role } from '../../src/domain/schema';
import { WRITE, accessGuard, requireAccess } from './access';
import { RATES, auditStmt, consumeRate, guardedBump, parse, withRetry } from './command';
import { randomToken, sha256Hex } from './crypto';
import type { AccessRow } from './docs';
import type { Env } from './env';
import { memberTokens, sendPush } from './push';
import { commandError } from './errors';

type Defer = (p: Promise<unknown>) => void;
export interface JoinResult { groupId: string; role: Role; alreadyMember: boolean }

const invalid = () => commandError('not-found', 'INVITE_INVALID', 'Invite is not valid.');

interface InviteRow {
  invite_id: string; group_id: string; role: 'editor' | 'viewer'; created_by: string; created_at: number;
  expires_at: number; max_uses: number; uses: number; revoked_at: number | null;
}

export async function createInvite(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseCreateInvite, data);
  await consumeRate(db, RATES.createInvite, uid, now);
  return withRetry(async () => {
    const access = await requireAccess(db, uid, req.groupId, WRITE);
    const bounds = INVITE_LIMITS[access.role === 'owner' ? 'owner' : 'editor'];
    if (req.maxUses > bounds.maxUses || req.ttlHours > bounds.maxTtlHours) {
      throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Invite exceeds what your role allows.');
    }
    // 128 bits from a CSPRNG; only its hash is stored.
    const token = randomToken(16);
    const inviteId = crypto.randomUUID();
    const expiresAt = now + req.ttlHours * 3600_000;
    await db.batch([
      accessGuard(db, req.groupId, uid, access.revision),
      db.prepare(`INSERT INTO invites (invite_id, group_id, token_hash, role, created_by, created_at, expires_at, max_uses, uses)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)`).bind(inviteId, req.groupId, await sha256Hex(token), req.role, uid, now, expiresAt, req.maxUses),
      auditStmt(db, { groupId: req.groupId, type: 'INVITE_CREATED', actorUid: uid, at: now, subjectId: inviteId,
        after: { role: req.role, maxUses: req.maxUses, expiresAt } }),
    ]);
    return { inviteId, token, role: req.role, expiresAt };
  });
}

// Owners see every invite of the group, editors only their own. Never returns a token or its hash
// (only the creator saw the token, once, at creation).
export async function listInvites(env: Env, uid: string, data: unknown, _now: number) {
  const db = env.DB;
  const req = parse(parseListInvites, data);
  const access = await requireAccess(db, uid, req.groupId, WRITE);
  const rows = await db.prepare(
    `SELECT invite_id, role, created_by, created_at, expires_at, max_uses, uses, revoked_at FROM invites
     WHERE group_id = ? ${access.role === 'owner' ? '' : 'AND created_by = ?'} ORDER BY created_at DESC LIMIT 100`,
  ).bind(...(access.role === 'owner' ? [req.groupId] : [req.groupId, uid])).all<InviteRow>();
  return rows.results.map((r) => ({
    inviteId: r.invite_id, role: r.role, mine: r.created_by === uid, createdAt: r.created_at,
    expiresAt: r.expires_at, maxUses: r.max_uses, uses: r.uses, revokedAt: r.revoked_at,
  }));
}

// Owners may revoke any invite; editors only their own.
export async function revokeInvite(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseRevokeInvite, data);
  return withRetry(async () => {
    const access = await requireAccess(db, uid, req.groupId, WRITE);
    const inv = await db.prepare('SELECT * FROM invites WHERE invite_id = ? AND group_id = ?').bind(req.inviteId, req.groupId).first<InviteRow>();
    if (!inv) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown invite.');
    if (access.role !== 'owner' && inv.created_by !== uid) {
      throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Only the owner or the inviter can revoke.');
    }
    if (inv.revoked_at == null) {
      await db.batch([
        accessGuard(db, req.groupId, uid, access.revision),
        db.prepare('UPDATE invites SET revoked_at = ? WHERE invite_id = ? AND revoked_at IS NULL').bind(now, req.inviteId),
        auditStmt(db, { groupId: req.groupId, type: 'INVITE_REVOKED', actorUid: uid, at: now, subjectId: req.inviteId }),
      ]);
    }
    return { inviteId: req.inviteId };
  });
}

async function limitJoins(db: D1Database, uid: string, ip: string, now: number) {
  await consumeRate(db, RATES.joinPerUid, uid, now);
  if (ip) await consumeRate(db, RATES.joinPerIp, ip, now);
}

// Insert, or replace a revoked row (the re-admitted user's old row loses revokedAt and its participant link).
function grant(db: D1Database, groupId: string, uid: string, role: Role, now: number, prev: AccessRow | null, invitedBy: string | null) {
  if (!prev) {
    return db.prepare(`INSERT INTO access (group_id, uid, role, joined_at, invited_by, revision, updated_at, updated_by)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?)`).bind(groupId, uid, role, now, invitedBy, now, uid);
  }
  return guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', prev.revision, prev.revision + 1, [groupId, uid],
    'role = ?, joined_at = ?, invited_by = ?, revoked_at = NULL, linked_participant_id = NULL, updated_at = ?, updated_by = ?',
    [role, now, invitedBy, now, uid]);
}

const accessOf = (db: D1Database, groupId: string, uid: string) =>
  db.prepare('SELECT * FROM access WHERE group_id = ? AND uid = ?').bind(groupId, uid).first<AccessRow>();

// Best effort and after the join committed. Generic text only: lock screens show it.
async function notifyJoin(env: Env, groupId: string, uid: string, now: number) {
  await sendPush(env, await memberTokens(env, groupId, uid).catch(() => []),
    { title: 'MoniSplit', body: 'Someone joined your group.', data: { groupId, kind: 'joined' } }, now);
}

// `defer` hands the push to the runtime (ctx.waitUntil) so it never delays the response; without one it is awaited.
async function pushJoin(res: JoinResult, env: Env, uid: string, now: number, defer?: Defer) {
  if (res.alreadyMember) return;
  const task = notifyJoin(env, res.groupId, uid, now);
  if (defer) defer(task); else await task;
}

export interface InvitePreview {
  groupName: string; peopleCount: number; invitedBy: string | null; role: Role; expiresAt: number; alreadyMember: boolean;
}

// What a link is for, before joining: holding the token already lets you join, so showing the
// group's name to its holder reveals nothing more. Fails exactly when redeeming would (INVITE_INVALID).
export async function previewInvite(env: Env, uid: string, data: unknown, now: number, ip = ''): Promise<InvitePreview> {
  const db = env.DB;
  const { token } = parse(parseRedeemInvite, data);
  await consumeRate(db, RATES.previewPerUid, uid, now);
  if (ip) await consumeRate(db, RATES.previewPerIp, ip, now);
  const inv = await db.prepare('SELECT * FROM invites WHERE token_hash = ?').bind(await sha256Hex(token)).first<InviteRow>();
  if (!inv) throw invalid();
  const [prev, issuer, group, people, inviter] = await Promise.all([
    accessOf(db, inv.group_id, uid),
    accessOf(db, inv.group_id, inv.created_by),
    db.prepare('SELECT name FROM groups WHERE group_id = ?').bind(inv.group_id).first<{ name: string }>(),
    db.prepare('SELECT COUNT(*) AS n FROM participants WHERE group_id = ? AND is_active = 1').bind(inv.group_id).first<{ n: number }>(),
    db.prepare(`SELECT p.display_name FROM access a JOIN participants p ON p.group_id = a.group_id AND p.participant_id = a.linked_participant_id
        WHERE a.group_id = ? AND a.uid = ?`).bind(inv.group_id, inv.created_by).first<{ display_name: string }>(),
  ]);
  if (!group) throw invalid();
  const alreadyMember = prev != null && prev.revoked_at == null;
  const usable = inv.revoked_at == null && inv.expires_at > now && inv.uses < inv.max_uses && issuer != null && issuer.revoked_at == null;
  if (!alreadyMember && !usable) throw invalid();
  return {
    groupName: group.name, peopleCount: people?.n ?? 0, invitedBy: inviter?.display_name ?? null,
    role: alreadyMember ? (prev.role as Role) : inv.role, expiresAt: inv.expires_at, alreadyMember,
  };
}

export async function redeemInvite(env: Env, uid: string, data: unknown, now: number, ip = '', _origin = '', defer?: Defer): Promise<JoinResult> {
  const db = env.DB;
  const { token } = parse(parseRedeemInvite, data);
  await limitJoins(db, uid, ip, now);
  const hash = await sha256Hex(token);

  const res = await withRetry(async () => {
    const inv = await db.prepare('SELECT * FROM invites WHERE token_hash = ?').bind(hash).first<InviteRow>();
    if (!inv) throw invalid();
    const groupId = inv.group_id;
    const [prev, issuer] = await Promise.all([accessOf(db, groupId, uid), accessOf(db, groupId, inv.created_by)]);
    if (prev && prev.revoked_at == null) return { groupId, role: prev.role as Role, alreadyMember: true };

    const usable = inv.revoked_at == null && inv.expires_at > now && inv.uses < inv.max_uses
      // A removed member's invites stop working with them.
      && issuer != null && issuer.revoked_at == null;
    if (!usable) throw invalid();
    // Someone the owner removed comes back only on an owner's newer invite.
    if (prev && !(issuer.role === 'owner' && inv.created_at > (prev.revoked_at ?? 0))) {
      throw commandError('permission-denied', 'ACCESS_REVOKED', 'Access was removed.');
    }
    await db.batch([
      // The inviter's removal ends their invites, even one being redeemed right now.
      accessGuard(db, groupId, inv.created_by, issuer.revision),
      grant(db, groupId, uid, inv.role, now, prev, inv.created_by),
      // Takes the slot only from the invite as checked: another redeem or a revoke since then aborts the batch,
      // and the retry's reads see why.
      db.prepare('UPDATE invites SET uses = CASE WHEN uses = ? AND revoked_at IS NULL THEN ? ELSE NULL END WHERE invite_id = ?')
        .bind(inv.uses, inv.uses + 1, inv.invite_id),
      auditStmt(db, { groupId, type: 'ACCESS_GRANTED', actorUid: uid, at: now, subjectId: uid, after: { role: inv.role, inviteId: inv.invite_id } }),
    ]);
    return { groupId, role: inv.role, alreadyMember: false };
  });
  await pushJoin(res, env, uid, now, defer);
  return res;
}

// A V1 code proves only that someone once held a bearer secret, so it gives editor access, never ownership (AT-043).
export async function redeemLegacyCode(env: Env, uid: string, data: unknown, now: number, ip = '', _origin = '', defer?: Defer): Promise<JoinResult> {
  const db = env.DB;
  const { code } = parse(parseRedeemLegacyCode, data);
  await limitJoins(db, uid, ip, now);

  const res = await withRetry(async () => {
    const map = await db.prepare('SELECT group_id, revoked_at FROM legacy_map WHERE code = ?').bind(code)
      .first<{ group_id: string; revoked_at: number | null }>();
    if (!map || map.revoked_at != null) throw invalid();
    const groupId = map.group_id;
    const [group, prev] = await Promise.all([
      db.prepare('SELECT 1 AS x FROM groups WHERE group_id = ?').bind(groupId).first(),
      accessOf(db, groupId, uid),
    ]);
    if (!group) throw invalid();
    if (prev && prev.revoked_at == null) return { groupId, role: prev.role as Role, alreadyMember: true };
    if (prev) throw commandError('permission-denied', 'ACCESS_REVOKED', 'Access was removed.');
    await db.batch([
      grant(db, groupId, uid, 'editor', now, null, null),
      auditStmt(db, { groupId, type: 'LEGACY_REDEEMED', actorUid: uid, at: now, subjectId: uid, after: { role: 'editor' } }),
    ]);
    return { groupId, role: 'editor' as Role, alreadyMember: false };
  });
  await pushJoin(res, env, uid, now, defer);
  return res;
}
