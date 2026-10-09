// Group, participant and access commands (spec 3.1–3.3, 3.5), ported from functions/src/groups.ts.
import { effectiveFrom } from '../../src/domain/allocate';
import { currencyExponent } from '../../src/domain/currencies';
import { compareDates } from '../../src/domain/dates';
import {
  LIMITS, nextEffectiveFrom, parseAddParticipant, parseCreateGroup, parseLinkSelf, parseRevokeAccess, parseUpdateParticipant,
} from '../../src/domain/groupCommands';
import type { AccessDoc, GroupDoc, ParticipantDoc } from '../../src/domain/schema';
import { OWNER, READ, WRITE, accessGuard, requireAccess } from './access';
import {
  RATES, auditStmt, beginOperation, changeStmts, consumeRate, guardedBump, parse, recordOperation, withRetry, type Versioned,
} from './command';
import { accessDoc, groupDoc, participantDoc, type AccessRow, type GroupRow, type ParticipantRow } from './docs';
import type { Env } from './env';
import { commandError } from './errors';

export async function createGroup(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<GroupDoc>> {
  const db = env.DB;
  const req = parse(parseCreateGroup, data);
  await consumeRate(db, RATES.createGroup, uid, now);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'createGroup', request: req };

  return withRetry(async () => {
    const begun = await beginOperation<Versioned<GroupDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    // A taken id looks like any group you can't see.
    if (await db.prepare('SELECT 1 AS x FROM groups WHERE group_id = ?').bind(req.groupId).first()) {
      throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
    }
    const group: GroupDoc = {
      schemaVersion: 2, name: req.name, ...(req.description !== undefined && { description: req.description }),
      groupCurrencyCode: req.groupCurrencyCode, currencyExponent: currencyExponent(req.groupCurrencyCode),
      accountingTimeZone: req.accountingTimeZone, accountingStartDate: req.accountingStartDate,
      createdAt: now, createdByUid: uid, revision: 1, updatedAt: now, updatedByUid: uid,
    };
    const result: Versioned<GroupDoc> = { revision: 1, doc: group };
    const n = req.participants.length;
    const seq0 = 1; // group = seq 1, participants follow
    await db.batch([
      db.prepare(`INSERT INTO groups (group_id, name, description, currency_code, currency_exponent, tz, start_date, created_at, created_by,
          revision, updated_at, updated_by, next_seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
        .bind(req.groupId, group.name, req.description ?? null, group.groupCurrencyCode, group.currencyExponent, group.accountingTimeZone,
          group.accountingStartDate, now, uid, now, uid, seq0 + n + 1),
      ...req.participants.map((p) => db.prepare(`INSERT INTO participants (group_id, participant_id, display_name, effective_from, joining_policy,
          is_active, claimed_by_uid, added_at, added_by, revision, updated_at, updated_by) VALUES (?, ?, ?, ?, 'PROSPECTIVE', 1, ?, ?, ?, 1, ?, ?)`)
        .bind(req.groupId, p.participantId, p.displayName, req.accountingStartDate,
          p.participantId === req.creatorParticipantId ? uid : null, now, uid, now, uid)),
      db.prepare(`INSERT INTO access (group_id, uid, role, linked_participant_id, joined_at, revision, updated_at, updated_by)
          VALUES (?, ?, 'owner', ?, ?, 1, ?, ?)`).bind(req.groupId, uid, req.creatorParticipantId ?? null, now, now, uid),
      db.prepare('INSERT INTO changes (group_id, seq, entity_type, entity_id, revision) VALUES (?, ?, ?, ?, 1)')
        .bind(req.groupId, seq0, 'group', req.groupId),
      ...req.participants.map((p, i) => db.prepare('INSERT INTO changes (group_id, seq, entity_type, entity_id, revision) VALUES (?, ?, ?, ?, 1)')
        .bind(req.groupId, seq0 + 1 + i, 'participant', p.participantId)),
      auditStmt(db, { groupId: req.groupId, type: 'GROUP_CREATED', actorUid: uid, at: now, subjectId: req.groupId }, seq0),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}

async function loadGroup(db: D1Database, groupId: string): Promise<GroupRow> {
  const g = await db.prepare('SELECT * FROM groups WHERE group_id = ?').bind(groupId).first<GroupRow>();
  if (!g) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  return g;
}

export async function addParticipant(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<ParticipantDoc>> {
  const db = env.DB;
  const req = parse(parseAddParticipant, data);
  await requireAccess(db, uid, req.groupId, WRITE);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'addParticipant', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<ParticipantDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const group = await loadGroup(db, req.groupId);
    const { results } = await db.prepare('SELECT participant_id FROM participants WHERE group_id = ?').bind(req.groupId)
      .all<{ participant_id: string }>();
    if (results.some((r) => r.participant_id === req.participantId)) {
      throw commandError('already-exists', 'INVALID_ARGUMENT', 'Participant id already used.');
    }
    if (results.length >= LIMITS.participants) throw commandError('resource-exhausted', 'LIMIT_REACHED', 'Too many participants.');
    const eff = nextEffectiveFrom(req.joiningPolicy, req.effectiveFromDate, group.start_date);
    if (eff === null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Join date is before the trip starts.');

    const row: ParticipantRow = {
      group_id: req.groupId, participant_id: req.participantId, display_name: req.displayName, effective_from: eff,
      joining_policy: req.joiningPolicy, is_active: 1, claimed_by_uid: null, added_at: now, added_by: uid,
      revision: 1, updated_at: now, updated_by: uid,
    };
    const result: Versioned<ParticipantDoc> = { revision: 1, doc: participantDoc(row) };
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      db.prepare(`INSERT INTO participants (group_id, participant_id, display_name, effective_from, joining_policy, is_active, claimed_by_uid,
          added_at, added_by, revision, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, 1, NULL, ?, ?, 1, ?, ?)`)
        .bind(req.groupId, req.participantId, req.displayName, eff, req.joiningPolicy, now, uid, now, uid),
      ...changeStmts(db, req.groupId, group.next_seq, [{ entityType: 'participant', entityId: req.participantId, revision: 1 }]),
      auditStmt(db, { groupId: req.groupId, type: 'PARTICIPANT_ADDED', actorUid: uid, at: now, subjectId: req.participantId,
        after: { joiningPolicy: req.joiningPolicy, effectiveFromDate: eff } }, group.next_seq),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}

// Rename, or change when automatic sharing starts. Explicit splits are stored per expense, so they are untouched.
export async function updateParticipant(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<ParticipantDoc>> {
  const db = env.DB;
  const req = parse(parseUpdateParticipant, data);
  await requireAccess(db, uid, req.groupId, WRITE);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'updateParticipant', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<ParticipantDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const group = await loadGroup(db, req.groupId);
    const cur = await db.prepare('SELECT * FROM participants WHERE group_id = ? AND participant_id = ?')
      .bind(req.groupId, req.participantId).first<ParticipantRow>();
    if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown participant.');
    if (cur.revision !== req.expectedRevision) {
      throw commandError('aborted', 'CONFLICT', 'Participant changed.', { server: { revision: cur.revision, doc: participantDoc(cur) } });
    }
    const start = group.start_date;
    const curDoc = participantDoc(cur);
    const policy = req.joiningPolicy ?? curDoc.joiningPolicy;
    const eff = nextEffectiveFrom(policy, req.effectiveFromDate ?? curDoc.effectiveFromDate, start);
    if (eff === null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Join date is before the trip starts.');

    // Payer-date invariant (AT-007): moving the join date later must not strand an expense this person paid.
    if (compareDates(eff, effectiveFrom(curDoc, start)) > 0) {
      const blocking = await db.prepare(`SELECT expense_date FROM expenses WHERE group_id = ? AND payer_participant_id = ?
          AND expense_date < ? AND deleted_at IS NULL ORDER BY expense_date LIMIT 1`)
        .bind(req.groupId, req.participantId, eff).first<{ expense_date: string }>();
      if (blocking) throw commandError('failed-precondition', 'PAYER_BEFORE_JOIN', 'Paid before the new join date.', { date: blocking.expense_date });
    }

    const name = req.displayName ?? cur.display_name;
    const revision = cur.revision + 1;
    const next: ParticipantRow = { ...cur, display_name: name, joining_policy: policy, effective_from: eff, revision, updated_at: now, updated_by: uid };
    const result: Versioned<ParticipantDoc> = { revision, doc: participantDoc(next) };
    const audits = [];
    if (name !== cur.display_name) {
      audits.push(auditStmt(db, { groupId: req.groupId, type: 'PARTICIPANT_RENAMED', actorUid: uid, at: now, subjectId: req.participantId,
        before: { displayName: cur.display_name }, after: { displayName: name } }, group.next_seq));
    }
    if (policy !== cur.joining_policy || eff !== cur.effective_from) {
      audits.push(auditStmt(db, { groupId: req.groupId, type: 'PARTICIPANT_JOIN_CHANGED', actorUid: uid, at: now, subjectId: req.participantId,
        before: { joiningPolicy: cur.joining_policy, effectiveFromDate: cur.effective_from },
        after: { joiningPolicy: policy, effectiveFromDate: eff } }, group.next_seq));
    }
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', cur.revision, revision,
        [req.groupId, req.participantId], 'display_name = ?, joining_policy = ?, effective_from = ?, updated_at = ?, updated_by = ?',
        [name, policy, eff, now, uid]),
      ...changeStmts(db, req.groupId, group.next_seq, [{ entityType: 'participant', entityId: req.participantId, revision }]),
      ...audits,
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}

// "This is me": links the caller's account to one person so history and the cards can name who changed what.
// Any member may link themselves (viewers too), never someone else. A person already linked to another live
// member is taken; one whose account was removed from the group can be claimed again.
export async function linkSelf(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<AccessDoc>> {
  const db = env.DB;
  const req = parse(parseLinkSelf, data);
  await requireAccess(db, uid, req.groupId, READ);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'linkSelf', request: req };

  return withRetry(async () => {
    await requireAccess(db, uid, req.groupId, READ);
    const begun = await beginOperation<Versioned<AccessDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const me = (await db.prepare('SELECT * FROM access WHERE group_id = ? AND uid = ?').bind(req.groupId, uid).first<AccessRow>())!;
    const from = me.linked_participant_id;
    if (from === req.participantId) {
      const same = { revision: me.revision, doc: accessDoc(me) };
      await recordOperation(db, op, begun.requestHash, same, now).run();
      return same;
    }
    const people = async (pid: string) => db.prepare('SELECT * FROM participants WHERE group_id = ? AND participant_id = ?')
      .bind(req.groupId, pid).first<ParticipantRow>();
    const target = req.participantId === null ? null : await people(req.participantId);
    if (req.participantId !== null && !target) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown participant.');
    if (target?.claimed_by_uid != null && target.claimed_by_uid !== uid) {
      const holder = await db.prepare('SELECT revoked_at FROM access WHERE group_id = ? AND uid = ?')
        .bind(req.groupId, target.claimed_by_uid).first<{ revoked_at: number | null }>();
      if (holder && holder.revoked_at == null) throw commandError('failed-precondition', 'PARTICIPANT_CLAIMED', 'Someone else is this person.');
    }
    const old = from === null ? null : await people(from);
    const group = await loadGroup(db, req.groupId);

    const revision = me.revision + 1;
    const next: AccessRow = { ...me, linked_participant_id: req.participantId, revision, updated_at: now, updated_by: uid };
    const result: Versioned<AccessDoc> = { revision, doc: accessDoc(next) };
    const claim = (p: ParticipantRow, claimer: string | null) =>
      guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', p.revision, p.revision + 1,
        [req.groupId, p.participant_id], 'claimed_by_uid = ?, updated_at = ?, updated_by = ?', [claimer, now, uid]);
    // Only drop our own claim on the old person; a takeover may already have moved it to someone else.
    const touched = [...(old?.claimed_by_uid === uid ? [old] : []), ...(target ? [target] : [])];
    await db.batch([
      guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', me.revision, revision, [req.groupId, uid],
        'linked_participant_id = ?, updated_at = ?, updated_by = ?', [req.participantId, now, uid]),
      ...touched.map((p) => claim(p, p === target ? uid : null)),
      ...changeStmts(db, req.groupId, group.next_seq, touched.map((p) => ({ entityType: 'participant', entityId: p.participant_id, revision: p.revision + 1 }))),
      auditStmt(db, { groupId: req.groupId, type: 'ACCESS_LINKED', actorUid: uid, at: now, subjectId: uid,
        before: { participantId: from }, after: { participantId: req.participantId } }, group.next_seq),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}

// Owner-only (spec 3.5). An owner can't be removed this way (spec 3.4).
export async function revokeAccess(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<AccessDoc>> {
  const db = env.DB;
  const req = parse(parseRevokeAccess, data);
  await requireAccess(db, uid, req.groupId, OWNER);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'revokeAccess', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, OWNER);
    const begun = await beginOperation<Versioned<AccessDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const cur = await db.prepare('SELECT * FROM access WHERE group_id = ? AND uid = ?').bind(req.groupId, req.targetUid).first<AccessRow>();
    if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not a member.');
    if (cur.role === 'owner') throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Owners cannot be removed.');
    if (cur.revoked_at != null) {
      const result = { revision: cur.revision, doc: accessDoc(cur) };
      await recordOperation(db, op, begun.requestHash, result, now).run();
      return result;
    }
    const revision = cur.revision + 1;
    const next: AccessRow = { ...cur, revoked_at: now, revision, updated_at: now, updated_by: uid };
    const result: Versioned<AccessDoc> = { revision, doc: accessDoc(next) };
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', cur.revision, revision, [req.groupId, req.targetUid],
        'revoked_at = ?, updated_at = ?, updated_by = ?', [now, now, uid]),
      auditStmt(db, { groupId: req.groupId, type: 'ACCESS_REVOKED', actorUid: uid, at: now, subjectId: req.targetUid, before: { role: cur.role } }),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}
