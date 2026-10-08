// Group, participant and access commands (spec 3.1–3.3, 3.5; TC-GRP-001..003).
// Each runs in one transaction: access check, idempotency ledger, reads,
// then writes, so a revocation or a concurrent edit can't slip in between.
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { effectiveFrom } from '../../src/domain/allocate';
import { currencyExponent } from '../../src/domain/currencies';
import { compareDates } from '../../src/domain/dates';
import {
  LIMITS,
  nextEffectiveFrom,
  parseAddParticipant,
  parseCreateGroup,
  parseRevokeAccess,
  parseUpdateParticipant,
} from '../../src/domain/groupCommands';
import type { AccessDoc, ExpenseDoc, GroupDoc, ParticipantDoc } from '../../src/domain/schema';
import { OWNER, WRITE, commandError, requireAccess, requireUid } from './access';
import { RATES, audit, beginOperation, consumeRate, groupDoc, parse, wire, type CommandContext } from './command';

export interface Versioned<T> {
  revision: number;
  doc: T;
}

export async function createGroup(db: Firestore, ctx: CommandContext, data: unknown) {
  const uid = requireUid(ctx.auth);
  const req = parse(parseCreateGroup, data);
  await consumeRate(db, RATES.createGroup, uid, ctx.now);
  const at = Timestamp.fromDate(ctx.now);
  const stamp = { revision: 1, updatedAt: at, updatedByUid: uid };

  return db.runTransaction(async (tx) => {
    const op = await beginOperation<Versioned<GroupDoc>>(db, tx, {
      groupId: req.groupId,
      operationId: req.operationId,
      uid,
      type: 'createGroup',
      request: req,
    });
    if ('replay' in op) return op.replay;
    const groupRef = groupDoc(db, req.groupId);
    // A taken id looks like any group you can't see.
    if ((await tx.get(groupRef)).exists) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');

    const group: GroupDoc = {
      schemaVersion: 2,
      name: req.name,
      ...(req.description !== undefined && { description: req.description }),
      groupCurrencyCode: req.groupCurrencyCode,
      currencyExponent: currencyExponent(req.groupCurrencyCode),
      accountingTimeZone: req.accountingTimeZone,
      accountingStartDate: req.accountingStartDate,
      createdAt: at,
      createdByUid: uid,
      ...stamp,
    };
    tx.create(groupRef, group);
    for (const p of req.participants) {
      const doc: ParticipantDoc = {
        participantId: p.participantId,
        displayName: p.displayName,
        effectiveFromDate: req.accountingStartDate,
        joiningPolicy: 'PROSPECTIVE',
        addedAt: at,
        addedByUid: uid,
        isActive: true,
        ...(p.participantId === req.creatorParticipantId && { claimedByUid: uid }),
        ...stamp,
      };
      tx.create(groupDoc(db, req.groupId, 'participants', p.participantId), doc);
    }
    const access: AccessDoc = {
      uid,
      role: 'owner',
      joinedAt: at,
      ...(req.creatorParticipantId !== undefined && { linkedParticipantId: req.creatorParticipantId }),
      ...stamp,
    };
    tx.create(groupDoc(db, req.groupId, 'access', uid), access);
    audit(db, tx, req.groupId, { type: 'GROUP_CREATED', actorUid: uid, at, subjectId: req.groupId });
    return op.commit({ revision: 1, doc: wire(group) }, 1);
  });
}

export async function addParticipant(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseAddParticipant, data);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const op = await beginOperation<Versioned<ParticipantDoc>>(db, tx, {
      groupId: req.groupId,
      operationId: req.operationId,
      uid,
      type: 'addParticipant',
      request: req,
    });
    if ('replay' in op) return op.replay;
    const group = (await tx.get(groupDoc(db, req.groupId))).data() as GroupDoc;
    const existing = await tx.get(groupDoc(db, req.groupId).collection('participants'));
    if (existing.docs.some((d) => d.id === req.participantId)) {
      throw commandError('already-exists', 'INVALID_ARGUMENT', 'Participant id already used.');
    }
    if (existing.size >= LIMITS.participants) {
      throw commandError('resource-exhausted', 'LIMIT_REACHED', 'Too many participants.');
    }
    const eff = nextEffectiveFrom(req.joiningPolicy, req.effectiveFromDate, group.accountingStartDate);
    if (eff === null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Join date is before the trip starts.');

    const doc: ParticipantDoc = {
      participantId: req.participantId,
      displayName: req.displayName,
      effectiveFromDate: eff,
      joiningPolicy: req.joiningPolicy,
      addedAt: at,
      addedByUid: uid,
      isActive: true,
      revision: 1,
      updatedAt: at,
      updatedByUid: uid,
    };
    tx.create(groupDoc(db, req.groupId, 'participants', req.participantId), doc);
    audit(db, tx, req.groupId, {
      type: 'PARTICIPANT_ADDED',
      actorUid: uid,
      at,
      subjectId: req.participantId,
      after: { joiningPolicy: doc.joiningPolicy, effectiveFromDate: eff },
    });
    return op.commit({ revision: 1, doc: wire(doc) }, 1);
  });
}

// Rename, or change when automatic sharing starts ("Share earlier costs
// too", spec 3.3). Explicit splits are stored per expense, so they are
// untouched by construction (AT-006, AT-008).
export async function updateParticipant(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseUpdateParticipant, data);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const op = await beginOperation<Versioned<ParticipantDoc>>(db, tx, {
      groupId: req.groupId,
      operationId: req.operationId,
      uid,
      type: 'updateParticipant',
      request: req,
    });
    if ('replay' in op) return op.replay;
    const group = (await tx.get(groupDoc(db, req.groupId))).data() as GroupDoc;
    const ref = groupDoc(db, req.groupId, 'participants', req.participantId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown participant.');
    const cur = snap.data() as ParticipantDoc;
    if (cur.revision !== req.expectedRevision) {
      throw commandError('aborted', 'CONFLICT', 'Participant changed.', {
        server: { revision: cur.revision, doc: wire(cur) },
      });
    }

    const start = group.accountingStartDate;
    const policy = req.joiningPolicy ?? cur.joiningPolicy;
    const eff = nextEffectiveFrom(policy, req.effectiveFromDate ?? cur.effectiveFromDate, start);
    if (eff === null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Join date is before the trip starts.');

    // Payer-date invariant (spec 3.3, AT-007): moving the join date later
    // must not strand an expense this person already paid for.
    if (compareDates(eff, effectiveFrom(cur, start)) > 0) {
      const paid = await tx.get(
        groupDoc(db, req.groupId)
          .collection('expenses')
          .where('payerParticipantId', '==', req.participantId)
          .where('expenseDate', '<', eff)
          .orderBy('expenseDate'),
      );
      const blocking = paid.docs.map((d) => d.data() as ExpenseDoc).find((e) => e.deletedAt == null);
      if (blocking) {
        throw commandError('failed-precondition', 'PAYER_BEFORE_JOIN', 'Paid before the new join date.', {
          date: blocking.expenseDate,
        });
      }
    }

    const next: ParticipantDoc = {
      ...cur,
      displayName: req.displayName ?? cur.displayName,
      joiningPolicy: policy,
      effectiveFromDate: eff,
      revision: cur.revision + 1,
      updatedAt: at,
      updatedByUid: uid,
    };
    tx.set(ref, next);
    if (next.displayName !== cur.displayName) {
      audit(db, tx, req.groupId, {
        type: 'PARTICIPANT_RENAMED',
        actorUid: uid,
        at,
        subjectId: req.participantId,
        before: { displayName: cur.displayName },
        after: { displayName: next.displayName },
      });
    }
    if (next.joiningPolicy !== cur.joiningPolicy || next.effectiveFromDate !== cur.effectiveFromDate) {
      audit(db, tx, req.groupId, {
        type: 'PARTICIPANT_JOIN_CHANGED',
        actorUid: uid,
        at,
        subjectId: req.participantId,
        before: { joiningPolicy: cur.joiningPolicy, effectiveFromDate: cur.effectiveFromDate },
        after: { joiningPolicy: next.joiningPolicy, effectiveFromDate: next.effectiveFromDate },
      });
    }
    return op.commit({ revision: next.revision, doc: wire(next) }, next.revision);
  });
}

// Owner-only (spec 3.5). An owner can't be removed this way (spec 3.4).
export async function revokeAccess(db: Firestore, ctx: CommandContext, data: unknown) {
  const req = parse(parseRevokeAccess, data);
  const at = Timestamp.fromDate(ctx.now);

  return db.runTransaction(async (tx) => {
    const { uid } = await requireAccess(db, ctx.auth, req.groupId, OWNER, tx);
    const op = await beginOperation<Versioned<AccessDoc>>(db, tx, {
      groupId: req.groupId,
      operationId: req.operationId,
      uid,
      type: 'revokeAccess',
      request: req,
    });
    if ('replay' in op) return op.replay;
    const ref = groupDoc(db, req.groupId, 'access', req.targetUid);
    const snap = await tx.get(ref);
    if (!snap.exists) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not a member.');
    const cur = snap.data() as AccessDoc;
    if (cur.role === 'owner') throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Owners cannot be removed.');
    if (cur.revokedAt != null) return op.commit({ revision: cur.revision, doc: wire(cur) }, cur.revision);

    const next: AccessDoc = { ...cur, revokedAt: at, revision: cur.revision + 1, updatedAt: at, updatedByUid: uid };
    tx.set(ref, next);
    audit(db, tx, req.groupId, {
      type: 'ACCESS_REVOKED',
      actorUid: uid,
      at,
      subjectId: req.targetUid,
      before: { role: cur.role },
    });
    return op.commit({ revision: next.revision, doc: wire(next) }, next.revision);
  });
}
