// Invites and legacy-code redemption (spec 3.4, 9.1 step 7; ADR-004 §6–7).
// Every way a token can fail gives the same INVITE_INVALID answer, so a
// guessed, expired or revoked token reveals nothing about the group.
import { randomBytes, randomUUID } from 'node:crypto';
import { Timestamp, type Firestore, type Transaction } from 'firebase-admin/firestore';
import {
  INVITE_LIMITS,
  parseCreateInvite,
  parseRedeemInvite,
  parseRedeemLegacyCode,
  parseRevokeInvite,
} from '../../src/domain/groupCommands';
import { V2_GROUPS, type AccessDoc, type InviteDoc, type LegacyMapDoc, type Role } from '../../src/domain/schema';
import { WRITE, commandError, requireAccess, requireUid } from './access';
import { RATES, audit, consumeRate, groupDoc, parse, sha256, type CommandContext } from './command';

export interface JoinResult {
  groupId: string;
  role: Role;
  alreadyMember: boolean;
}

const invalid = () => commandError('not-found', 'INVITE_INVALID', 'Invite is not valid.');
const millis = (t: unknown) => (t as Timestamp).toMillis();

export async function createInvite(db: Firestore, ctx: CommandContext, data: unknown) {
  const uid = requireUid(ctx.auth);
  const req = parse(parseCreateInvite, data);
  await consumeRate(db, RATES.createInvite, uid, ctx.now);
  const at = Timestamp.fromDate(ctx.now);
  // 128 bits from a CSPRNG; only its hash is stored.
  const token = randomBytes(16).toString('base64url');

  return db.runTransaction(async (tx) => {
    const access = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const bounds = INVITE_LIMITS[access.role === 'owner' ? 'owner' : 'editor'];
    if (req.maxUses > bounds.maxUses || req.ttlHours > bounds.maxTtlHours) {
      throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Invite exceeds what your role allows.');
    }
    const invite: InviteDoc = {
      inviteId: randomUUID(),
      tokenHash: sha256(token),
      role: req.role,
      createdByUid: uid,
      createdAt: at,
      expiresAt: Timestamp.fromMillis(ctx.now.getTime() + req.ttlHours * 3600_000),
      maxUses: req.maxUses,
      uses: 0,
    };
    tx.create(groupDoc(db, req.groupId, 'invites', invite.inviteId), invite);
    audit(db, tx, req.groupId, {
      type: 'INVITE_CREATED',
      actorUid: uid,
      at,
      subjectId: invite.inviteId,
      after: { role: invite.role, maxUses: invite.maxUses, expiresAt: invite.expiresAt },
    });
    return { inviteId: invite.inviteId, token, role: invite.role, expiresAt: millis(invite.expiresAt) };
  });
}

// Owners may revoke any invite; editors only their own.
export async function revokeInvite(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseRevokeInvite, data);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const access = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const ref = groupDoc(db, req.groupId, 'invites', req.inviteId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown invite.');
    const inv = snap.data() as InviteDoc;
    if (access.role !== 'owner' && inv.createdByUid !== access.uid) {
      throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Only the owner or the inviter can revoke.');
    }
    if (inv.revokedAt == null) {
      tx.update(ref, { revokedAt: at });
      audit(db, tx, req.groupId, { type: 'INVITE_REVOKED', actorUid: access.uid, at, subjectId: req.inviteId });
    }
    return { inviteId: req.inviteId };
  });
}

async function limitJoins(db: Firestore, ctx: CommandContext, uid: string) {
  await consumeRate(db, RATES.joinPerUid, uid, ctx.now);
  if (ctx.ip) await consumeRate(db, RATES.joinPerIp, ctx.ip, ctx.now);
}

function grant(
  db: Firestore,
  tx: Transaction,
  groupId: string,
  uid: string,
  role: Role,
  at: Timestamp,
  prev: AccessDoc | undefined,
  invitedByUid?: string,
) {
  // set(), not create(): a re-admitted user's old doc (with revokedAt) is replaced.
  const access: AccessDoc = {
    uid,
    role,
    joinedAt: at,
    ...(invitedByUid !== undefined && { invitedByUid }),
    revision: (prev?.revision ?? 0) + 1,
    updatedAt: at,
    updatedByUid: uid,
  };
  tx.set(groupDoc(db, groupId, 'access', uid), access);
}

export async function redeemInvite(db: Firestore, ctx: CommandContext, data: unknown): Promise<JoinResult> {
  const uid = requireUid(ctx.auth);
  const { token } = parse(parseRedeemInvite, data);
  await limitJoins(db, ctx, uid);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const found = await tx.get(db.collectionGroup('invites').where('tokenHash', '==', sha256(token)).limit(1));
    const invRef = found.docs[0]?.ref;
    const groupRef = invRef?.parent.parent;
    if (!invRef || !groupRef || groupRef.parent.id !== V2_GROUPS) throw invalid();
    const groupId = groupRef.id;
    const inv = found.docs[0].data() as InviteDoc;
    const [mine, issuer] = await Promise.all([
      tx.get(groupDoc(db, groupId, 'access', uid)),
      tx.get(groupDoc(db, groupId, 'access', inv.createdByUid)),
    ]);
    const prev = mine.data() as AccessDoc | undefined;
    if (prev && prev.revokedAt == null) return { groupId, role: prev.role, alreadyMember: true };

    const issuerAccess = issuer.data() as AccessDoc | undefined;
    const usable =
      inv.revokedAt == null &&
      millis(inv.expiresAt) > ctx.now.getTime() &&
      inv.uses < inv.maxUses &&
      // A removed member's invites stop working with them.
      issuerAccess !== undefined &&
      issuerAccess.revokedAt == null;
    if (!usable) throw invalid();
    // Someone the owner removed comes back only on an owner's newer invite.
    if (prev && !(issuerAccess.role === 'owner' && millis(inv.createdAt) > millis(prev.revokedAt))) {
      throw commandError('permission-denied', 'ACCESS_REVOKED', 'Access was removed.');
    }

    grant(db, tx, groupId, uid, inv.role, at, prev, inv.createdByUid);
    tx.update(invRef, { uses: inv.uses + 1 });
    audit(db, tx, groupId, {
      type: 'ACCESS_GRANTED',
      actorUid: uid,
      at,
      subjectId: uid,
      after: { role: inv.role, inviteId: inv.inviteId },
    });
    return { groupId, role: inv.role, alreadyMember: false };
  });
}

// A V1 code proves only that someone once held a bearer secret, so it gives
// editor access and never ownership (spec 9.1 step 7, AT-043). Ownership is
// assigned through the audited owner-assisted claim (T12).
export async function redeemLegacyCode(db: Firestore, ctx: CommandContext, data: unknown): Promise<JoinResult> {
  const uid = requireUid(ctx.auth);
  const { code } = parse(parseRedeemLegacyCode, data);
  await limitJoins(db, ctx, uid);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const map = (await tx.get(db.doc(`legacyMap/${code}`))).data() as LegacyMapDoc | undefined;
    if (!map || map.revokedAt != null) throw invalid();
    const groupId = map.groupId;
    const [group, mine] = await Promise.all([
      tx.get(groupDoc(db, groupId)),
      tx.get(groupDoc(db, groupId, 'access', uid)),
    ]);
    if (!group.exists) throw invalid();
    const prev = mine.data() as AccessDoc | undefined;
    if (prev && prev.revokedAt == null) return { groupId, role: prev.role, alreadyMember: true };
    if (prev) throw commandError('permission-denied', 'ACCESS_REVOKED', 'Access was removed.');

    grant(db, tx, groupId, uid, 'editor', at, prev);
    audit(db, tx, groupId, { type: 'LEGACY_REDEEMED', actorUid: uid, at, subjectId: uid, after: { role: 'editor' } });
    return { groupId, role: 'editor', alreadyMember: false };
  });
}
