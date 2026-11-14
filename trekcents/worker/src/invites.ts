// Invites and legacy-code redemption (spec 3.4, 9.1 step 7; ADR-004 §6–7), ported from functions/src/invites.ts.
// Every way a token can fail gives the same INVITE_INVALID answer.
import {
  INVITE_LIMITS, parseCreateInvite, parseListInvites, parseRedeemInvite, parseRedeemLegacyCode, parseRevokeInvite,
} from '../../src/domain/groupCommands';
import type { Role } from '../../src/domain/schema';
import { WRITE, accessGuard, requireAccess } from './access';
import { RATES, auditStmt, consumeRate, guardedBump, parse, withRetry } from './command';
import { randomToken, sha256Hex } from './crypto';
import type { AccessRow, ParticipantRow } from './docs';
import { assertFree, linkOnJoinStmts } from './groups';
import type { Env } from './env';
import { memberTokens, sendPush } from './push';
import { commandError } from './errors';
import { requireSignInMethod } from './webauth/enroll';

type Defer = (p: Promise<unknown>) => void;
// `linkedParticipantId` is present only when a bound invite linked the joiner to that person.
export interface JoinResult { groupId: string; role: Role; alreadyMember: boolean; linkedParticipantId?: string }

const invalid = () => commandError('not-found', 'INVITE_INVALID', 'Invite is not valid.');
// Invites for one person link on join without approval, so the window that bounds forwarding is short (per-person invites design).
const BOUND_TTL_HOURS = 72;

interface InviteRow {
  invite_id: string; group_id: string; role: 'editor' | 'viewer'; created_by: string; created_at: number;
  expires_at: number; max_uses: number; uses: number; revoked_at: number | null; participant_id: string | null;
}

export async function createInvite(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseCreateInvite, data);
  await consumeRate(db, RATES.createInvite, uid, now);
  return withRetry(async () => {
    const access = await requireAccess(db, uid, req.groupId, WRITE);
    const bounds = INVITE_LIMITS[access.role === 'owner' ? 'owner' : 'editor'];
    if (req.maxUses > bounds.maxUses || req.ttlHours > bounds.maxTtlHours) {
      throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Invite exceeds what your role allows.', { reason: 'INVITE_ROLE_TOO_HIGH' });
    }
    // Binding an invite to a person is a trust decision, so only owners make one; it admits exactly one account.
    let bound: ParticipantRow | null = null;
    if (req.participantId !== undefined) {
      if (access.role !== 'owner') throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Only an owner can invite for a specific person.', { reason: 'OWNER_INVITES_FOR_PERSON' });
      bound = await db.prepare('SELECT * FROM participants WHERE group_id = ? AND participant_id = ? AND is_active = 1')
        .bind(req.groupId, req.participantId).first<ParticipantRow>();
      if (!bound) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown participant.');
      assertFree(bound, ''); // nobody is exempt: a held person can't be offered
    }
    if (bound && req.ttlHours > BOUND_TTL_HOURS) {
      throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'An invite for a specific person lasts at most 72 hours.');
    }
    const maxUses = bound ? 1 : req.maxUses;
    // 128 bits from a CSPRNG; only its hash is stored.
    const token = randomToken(16);
    const inviteId = crypto.randomUUID();
    const expiresAt = now + req.ttlHours * 3600_000;
    await db.batch([
      accessGuard(db, req.groupId, uid, access.revision),
      // Only the newest personal link works: a bound link that is still unused must not outlive its replacement.
      ...(bound ? [db.prepare(`UPDATE invites SET revoked_at = ? WHERE group_id = ? AND participant_id = ? AND revoked_at IS NULL AND uses = 0 AND expires_at > ?`)
        .bind(now, req.groupId, bound.participant_id, now)] : []),
      db.prepare(`INSERT INTO invites (invite_id, group_id, token_hash, role, created_by, created_at, expires_at, max_uses, uses, participant_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`).bind(inviteId, req.groupId, await sha256Hex(token), req.role, uid, now, expiresAt, maxUses, bound?.participant_id ?? null),
      auditStmt(db, { groupId: req.groupId, type: 'INVITE_CREATED', actorUid: uid, at: now, subjectId: inviteId,
        after: { role: req.role, maxUses, expiresAt, ...(bound && { participantId: bound.participant_id }) } }),
    ]);
    return { inviteId, token, role: req.role, expiresAt, ...(bound && { participantId: bound.participant_id }) };
  });
}

// Owners see every invite of the group, editors only their own. Never returns a token or its hash
// (only the creator saw the token, once, at creation).
export async function listInvites(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseListInvites, data);
  const access = await requireAccess(db, uid, req.groupId, WRITE);
  const owner = access.role === 'owner';
  const base = `SELECT i.invite_id, i.role, i.created_by, i.created_at, i.expires_at, i.max_uses, i.uses, i.revoked_at, i.participant_id, p.display_name AS participant_name
     FROM invites i LEFT JOIN participants p ON p.group_id = i.group_id AND p.participant_id = i.participant_id
     WHERE i.group_id = ?1 ${owner ? '' : 'AND i.created_by = ?3'}`;
  const usable = 'i.revoked_at IS NULL AND i.expires_at > ?2 AND i.uses < i.max_uses';
  const order = 'ORDER BY i.created_at DESC, i.invite_id DESC';
  const args = owner ? [req.groupId, now] : [req.groupId, now, uid];
  const [live, history] = await db.batch<InviteRow & { participant_name: string | null }>([
    db.prepare(`${base} AND (${usable}) ${order}`).bind(...args),
    db.prepare(`${base} AND NOT (${usable}) ${order} LIMIT 100`).bind(...args),
  ]);
  return [...live.results, ...history.results].map((r) => ({
    inviteId: r.invite_id, role: r.role, mine: r.created_by === uid, createdAt: r.created_at,
    expiresAt: r.expires_at, maxUses: r.max_uses, uses: r.uses, revokedAt: r.revoked_at,
    participantId: r.participant_id, participantName: r.participant_name,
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
      throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Only the owner or the inviter can revoke.', { reason: 'ONLY_OWNER_OR_CREATOR_REVOKES' });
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

// An invite carries its issuer's authority, so it works only while that issuer may still invite: live access as owner or
// editor, in the same membership the invite was made in. A removed editor readmitted (as a viewer, or even as an editor
// again) doesn't revive invites from before (review 2026-11-06 #2; departure also revokes them, membership.ts).
const issuerCanInvite = (issuer: AccessRow | null, inv: InviteRow): issuer is AccessRow =>
  issuer != null && issuer.revoked_at == null && (issuer.role === 'owner' || issuer.role === 'editor') && inv.created_at >= issuer.joined_at;

const accessOf = (db: D1Database, groupId: string, uid: string) =>
  db.prepare('SELECT * FROM access WHERE group_id = ? AND uid = ?').bind(groupId, uid).first<AccessRow>();

// Best effort and after the join committed. Generic text only: lock screens show it.
async function notifyJoin(env: Env, groupId: string, uid: string, now: number) {
  await sendPush(env, await memberTokens(env, groupId, uid).catch(() => []),
    { body: 'Someone joined your group.', kind: 'joined', groupId, topic: 'joined' }, now);
}

// `defer` hands the push to the runtime (ctx.waitUntil) so it never delays the response; without one it is awaited.
async function pushJoin(res: JoinResult, env: Env, uid: string, now: number, defer?: Defer) {
  if (res.alreadyMember) return;
  const task = notifyJoin(env, res.groupId, uid, now);
  if (defer) defer(task); else await task;
}

export interface InvitePreview {
  groupName: string; peopleCount: number; invitedBy: string | null; role: Role; expiresAt: number; alreadyMember: boolean;
  /** Set when the link is for one specific person; joining links you to them. */
  participantName?: string;
  /** What the group is for, when the owner wrote one. Only signed-in people see a preview. */
  description?: string;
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
  const [prev, issuer, group, people, inviter, bound] = await Promise.all([
    accessOf(db, inv.group_id, uid),
    accessOf(db, inv.group_id, inv.created_by),
    db.prepare('SELECT name, description FROM groups WHERE group_id = ?').bind(inv.group_id).first<{ name: string; description: string | null }>(),
    db.prepare('SELECT COUNT(*) AS n FROM participants WHERE group_id = ? AND is_active = 1').bind(inv.group_id).first<{ n: number }>(),
    db.prepare(`SELECT p.display_name FROM access a JOIN participants p ON p.group_id = a.group_id AND p.participant_id = a.linked_participant_id
        WHERE a.group_id = ? AND a.uid = ?`).bind(inv.group_id, inv.created_by).first<{ display_name: string }>(),
    inv.participant_id == null ? null
      : db.prepare('SELECT display_name FROM participants WHERE group_id = ? AND participant_id = ? AND is_active = 1')
        .bind(inv.group_id, inv.participant_id).first<{ display_name: string }>(),
  ]);
  if (!group) throw invalid();
  const alreadyMember = prev != null && prev.revoked_at == null;
  const usable = inv.revoked_at == null && inv.expires_at > now && inv.uses < inv.max_uses && issuerCanInvite(issuer, inv);
  if (!alreadyMember && !usable) throw invalid();
  if (!alreadyMember && inv.participant_id != null && (!bound || issuer!.role !== 'owner')) throw invalid();
  return {
    groupName: group.name, peopleCount: people?.n ?? 0, invitedBy: inviter?.display_name ?? null,
    role: alreadyMember ? (prev.role as Role) : inv.role, expiresAt: inv.expires_at, alreadyMember,
    ...(!alreadyMember && bound && { participantName: bound.display_name }),
    ...(group.description && { description: group.description }),
  };
}

// The signed-out form of the preview: only the group's name, so the sign-in screen can say which group an invite is
// for before asking for an email. The token already lets its holder join (after signing in) and then see the name,
// so this reveals nothing more; no inviter, member count, role or person. It is null exactly when the signed-in
// preview would fail for a non-member (INVITE_INVALID), and the caller shows the same response either way.
export async function inviteGroupName(env: Env, token: string, now: number, ip: string): Promise<string | null> {
  const db = env.DB;
  await consumeRate(db, RATES.inviteNameIp, ip, now);
  const inv = await db.prepare('SELECT * FROM invites WHERE token_hash = ?').bind(await sha256Hex(token)).first<InviteRow>();
  if (!inv) return null;
  const [issuer, group, bound] = await Promise.all([
    accessOf(db, inv.group_id, inv.created_by),
    db.prepare('SELECT name FROM groups WHERE group_id = ?').bind(inv.group_id).first<{ name: string }>(),
    inv.participant_id == null ? null
      : db.prepare('SELECT 1 AS ok FROM participants WHERE group_id = ? AND participant_id = ? AND is_active = 1')
        .bind(inv.group_id, inv.participant_id).first<{ ok: number }>(),
  ]);
  if (!group) return null;
  if (inv.revoked_at != null || inv.expires_at <= now || inv.uses >= inv.max_uses || !issuerCanInvite(issuer, inv)) return null;
  if (inv.participant_id != null && (!bound || issuer.role !== 'owner')) return null;
  return group.name;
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
    await requireSignInMethod(env, uid);

    const usable = inv.revoked_at == null && inv.expires_at > now && inv.uses < inv.max_uses
      // A removed member's invites stop working with them, and don't come back if they are readmitted.
      && issuerCanInvite(issuer, inv);
    if (!usable) throw invalid();
    // Someone the owner removed comes back only on an owner's newer invite.
    if (prev && !(issuer.role === 'owner' && inv.created_at > (prev.revoked_at ?? 0))) {
      throw commandError('permission-denied', 'ACCESS_REVOKED', 'Access was removed.');
    }
    // A bound invite links the joiner to its person in the same batch, with no owner approval (per-person invites design).
    // The single use pins it to this account, and a person already taken fails the join without using the invite up.
    const bound = inv.participant_id == null ? null
      : await db.prepare('SELECT * FROM participants WHERE group_id = ? AND participant_id = ? AND is_active = 1').bind(groupId, inv.participant_id).first<ParticipantRow>();
    if (inv.participant_id != null) {
      // Only an owner may offer a person, so the invite ends when its inviter stops being one.
      if (!bound || issuer.role !== 'owner') throw invalid();
      assertFree(bound, uid);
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
      ...(bound ? [
        ...await linkOnJoinStmts(db, groupId, uid, bound, prev ? prev.revision + 1 : 1, inv.invite_id, now),
      ] : []),
    ]);
    return { groupId, role: inv.role, alreadyMember: false, ...(bound && { linkedParticipantId: bound.participant_id }) };
  });
  await pushJoin(res, env, uid, now, defer);
  return res;
}

// A V1 code proves only that someone once held a bearer secret, so it gives editor access, never ownership (AT-043).
export async function redeemLegacyCode(env: Env, uid: string, data: unknown, now: number, ip = '', _origin = '', defer?: Defer): Promise<JoinResult> {
  const db = env.DB;
  const { code } = parse(parseRedeemLegacyCode, data);
  await limitJoins(db, uid, ip, now);
  // Decided before any lookup so a caller without a sign-in method gets this answer for a valid and an invalid code alike
  // (no oracle for legacy codes). A caller already in the code's group still gets alreadyMember, as before.
  const noSignIn = await requireSignInMethod(env, uid).then(() => null, (e: unknown) => e);

  const res = await withRetry(async () => {
    const map = await db.prepare('SELECT group_id, revoked_at FROM legacy_map WHERE code = ?').bind(code)
      .first<{ group_id: string; revoked_at: number | null }>();
    if (!map || map.revoked_at != null) throw noSignIn ?? invalid();
    const groupId = map.group_id;
    const [group, prev] = await Promise.all([
      db.prepare('SELECT 1 AS x FROM groups WHERE group_id = ?').bind(groupId).first(),
      accessOf(db, groupId, uid),
    ]);
    if (!group) throw noSignIn ?? invalid();
    if (prev && prev.revoked_at == null) return { groupId, role: prev.role as Role, alreadyMember: true };
    if (noSignIn) throw noSignIn;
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
