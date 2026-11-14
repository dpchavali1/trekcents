// Group, participant and access commands (spec 3.1–3.3, 3.5), ported from functions/src/groups.ts.
import { changedAllocations, effectiveFrom, participationBoundary, type Expense, type JoiningPolicy } from '../../src/domain/allocate';
import { currencyExponent } from '../../src/domain/currencies';
import { compareDates, todayIn } from '../../src/domain/dates';
import {
  LIMITS, nextEffectiveFrom, parseAddParticipant, parseCreateGroup, parseLinkSelf, parseListInvites, parseResolveClaim, parseRevokeAccess,
  parseSetClaimApproval, parseSetLink, parseUpdateParticipant,
} from '../../src/domain/groupCommands';
import type { AccessDoc, GroupDoc, ParticipantDoc } from '../../src/domain/schema';
import { OWNER, READ, WRITE, accessGuard, requireAccess } from './access';
import { approvalOn, assertBound, participantBalance, participantImpact, participantUsed } from './approvals';
import {
  RATES, auditStmt, beginOperation, changeStmts, consumeRate, guardedBump, parse, recordOperation, withRetry, type Finalize, type Versioned,
} from './command';
import { accessDoc, groupDoc, participantDoc, type AccessRow, type GroupRow, type ParticipantRow } from './docs';
import type { Env } from './env';
import { commandError } from './errors';
import { requireSignInMethod } from './webauth/enroll';

export async function createGroup(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<GroupDoc>> {
  const db = env.DB;
  const req = parse(parseCreateGroup, data);
  await requireSignInMethod(env, uid);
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

// A new person who shares earlier automatic costs changes saved splits, so a group that asks first asks here too.
// `approved`/`bound`: the request that everyone agreed to (membership.ts), re-checked against the state it was reviewed on.
async function assertParticipantChangeAllowed(db: D1Database, groupId: string, after: ParticipantRow[], uid: string, newPid: string | null,
  approved: boolean, bound: string | undefined) {
  if (!approved && !(await approvalOn(db, groupId))) return;
  const impact = await participantImpact(db, groupId, after, uid, newPid);
  if (approved) return assertBound(bound, impact.binding);
  if (impact.changed > 0 && impact.voters.length > 0) throw commandError('failed-precondition', 'APPROVAL_REQUIRED', 'Everyone affected has to agree to this change.');
}

const newRow = (groupId: string, req: { participantId: string; displayName: string; joiningPolicy: JoiningPolicy }, eff: string, uid: string, now: number): ParticipantRow => ({
  group_id: groupId, participant_id: req.participantId, display_name: req.displayName, effective_from: eff,
  joining_policy: req.joiningPolicy, is_active: 1, claimed_by_uid: null, added_at: now, added_by: uid,
  revision: 1, updated_at: now, updated_by: uid,
});

export async function addParticipant(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', _defer?: unknown, approved = false, bound?: string, fin?: Finalize): Promise<Versioned<ParticipantDoc>> {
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
    if (results.length >= LIMITS.participants) throw commandError('resource-exhausted', 'LIMIT_REACHED', 'Too many participants.', { reason: 'PARTICIPANT_LIMIT' });
    const eff = nextEffectiveFrom(req.joiningPolicy, req.effectiveFromDate, group.start_date);
    if (eff === null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Join date is before the group starts.', { reason: 'BEFORE_GROUP_START' });

    const row = newRow(req.groupId, req, eff, uid, now);
    const everyone = (await db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(req.groupId).all<ParticipantRow>()).results;
    await assertParticipantChangeAllowed(db, req.groupId, [...everyone, row], uid, req.participantId, approved, bound);
    await fin?.recheck();
    const result: Versioned<ParticipantDoc> = { revision: 1, doc: participantDoc(row) };
    await db.batch([
      ...(fin?.pre ?? []),
      accessGuard(db, req.groupId, uid, me.revision),
      db.prepare(`INSERT INTO participants (group_id, participant_id, display_name, effective_from, joining_policy, is_active, claimed_by_uid,
          added_at, added_by, revision, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, 1, NULL, ?, ?, 1, ?, ?)`)
        .bind(req.groupId, req.participantId, req.displayName, eff, req.joiningPolicy, now, uid, now, uid),
      ...changeStmts(db, req.groupId, group.next_seq, [{ entityType: 'participant', entityId: req.participantId, revision: 1 }]),
      auditStmt(db, { groupId: req.groupId, type: 'PARTICIPANT_ADDED', actorUid: uid, at: now, subjectId: req.participantId,
        after: { joiningPolicy: req.joiningPolicy, effectiveFromDate: eff } }, group.next_seq),
      recordOperation(db, op, begun.requestHash, result, now),
      ...(fin?.post ?? []),
    ]);
    return result;
  });
}

// Rename, or change when automatic sharing starts. Explicit splits are stored per expense, so they are untouched.
export async function updateParticipant(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', _defer?: unknown, approved = false, bound?: string, fin?: Finalize): Promise<Versioned<ParticipantDoc>> {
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
    if (req.isActive === false) {
      if (me.role !== 'owner') throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Only the owner can remove people.', { reason: 'ONLY_OWNER_REMOVES_PEOPLE' });
      if (cur.claimed_by_uid != null || cur.left_date != null) {
        throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'Use remove from group for people with an account.', { reason: 'HAS_ACCOUNT_USE_REMOVE' });
      }
    }
    const start = group.start_date;
    const curDoc = participantDoc(cur);
    const policy = req.joiningPolicy ?? curDoc.joiningPolicy;
    const eff = nextEffectiveFrom(policy, req.effectiveFromDate ?? curDoc.effectiveFromDate, start);
    if (eff === null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Join date is before the group starts.', { reason: 'BEFORE_GROUP_START' });

    // Payer-date invariant (AT-007): moving the join date later must not strand an expense this person paid.
    if (compareDates(eff, effectiveFrom(curDoc, start)) > 0) {
      // Several payers: the column names only the largest contributor, so every positive contribution is checked too.
      const blocking = await db.prepare(`SELECT expense_date FROM expenses WHERE group_id = ?1 AND expense_date < ?3 AND deleted_at IS NULL
          AND (payer_participant_id = ?2 OR EXISTS (SELECT 1 FROM json_each(COALESCE(json_extract(doc_json, '$.payerContributions'), '[]')) c
            WHERE json_extract(c.value, '$.participantId') = ?2 AND json_extract(c.value, '$.amountMinor') > 0))
          ORDER BY expense_date LIMIT 1`)
        .bind(req.groupId, req.participantId, eff).first<{ expense_date: string }>();
      if (blocking) throw commandError('failed-precondition', 'PAYER_BEFORE_JOIN', 'Paid before the new join date.', { date: blocking.expense_date });
    }

    const name = req.displayName ?? cur.display_name;
    const revision = cur.revision + 1;
    const active = req.isActive === false ? 0 : cur.is_active;
    let left = cur.left_date ?? null;
    const everyone = (await db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(req.groupId).all<ParticipantRow>()).results;
    if (policy !== cur.joining_policy || eff !== cur.effective_from) {
      await assertParticipantChangeAllowed(db, req.groupId, everyone.map((p) => (p.participant_id === cur.participant_id ? { ...p, joining_policy: policy, effective_from: eff } : p)),
        uid, null, approved, bound);
    }
    if (active !== cur.is_active) {
      // Removing someone stops new automatic shares from a dated boundary; saved expenses keep their allocations.
      const expenses = (await db.prepare('SELECT doc_json FROM expenses WHERE group_id = ?').bind(req.groupId).all<{ doc_json: string }>()).results
        .map((r) => JSON.parse(r.doc_json) as Expense);
      const docs = everyone.map(participantDoc);
      left = participationBoundary(cur.participant_id, expenses, docs, start, todayIn(group.tz, new Date(now)));
      if (changedAllocations(expenses, docs, docs.map((p) => (p.participantId === cur.participant_id ? { ...p, leftDate: left! } : p)), start).length) {
        throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'Removing them would change saved costs.', { reason: 'CHANGES_SAVED_COSTS' });
      }
    }
    const next: ParticipantRow = { ...cur, display_name: name, joining_policy: policy, effective_from: eff, is_active: active, left_date: left, revision, updated_at: now, updated_by: uid };
    await fin?.recheck();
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
    if (active !== cur.is_active) {
      audits.push(auditStmt(db, { groupId: req.groupId, type: 'PARTICIPANT_REMOVED', actorUid: uid, at: now, subjectId: req.participantId,
        before: { isActive: true }, after: { isActive: false } }, group.next_seq));
    }
    await db.batch([
      ...(fin?.pre ?? []),
      accessGuard(db, req.groupId, uid, me.revision),
      guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', cur.revision, revision,
        [req.groupId, req.participantId], 'display_name = ?, joining_policy = ?, effective_from = ?, is_active = ?, left_date = ?, updated_at = ?, updated_by = ?',
        [name, policy, eff, active, left, now, uid]),
      ...changeStmts(db, req.groupId, group.next_seq, [{ entityType: 'participant', entityId: req.participantId, revision }]),
      ...audits,
      recordOperation(db, op, begun.requestHash, result, now),
      ...(fin?.post ?? []),
    ]);
    return result;
  });
}

// What a participant change would be, for filing it as an approval request: the person, and who it affects.
export async function previewParticipantChange(db: D1Database, groupId: string, kind: 'add' | 'update', body: Record<string, unknown>, uid: string, now: number) {
  const group = await loadGroup(db, groupId);
  const { results } = await db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>();
  const pid = body.participantId as string;
  const cur = results.find((p) => p.participant_id === pid);
  if (kind === 'add') {
    if (cur) throw commandError('already-exists', 'INVALID_ARGUMENT', 'Participant id already used.');
    const policy = body.joiningPolicy as JoiningPolicy;
    const eff = nextEffectiveFrom(policy, body.effectiveFromDate as string, group.start_date);
    if (eff === null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Join date is before the group starts.', { reason: 'BEFORE_GROUP_START' });
    const row = newRow(groupId, { participantId: pid, displayName: body.displayName as string, joiningPolicy: policy }, eff, uid, now);
    return { pid, name: row.display_name, impact: await participantImpact(db, groupId, [...results, row], uid, pid) };
  }
  if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown participant.');
  if (cur.revision !== body.expectedRevision) throw commandError('aborted', 'CONFLICT', 'Participant changed.', { server: { revision: cur.revision, doc: participantDoc(cur) } });
  const policy = (body.joiningPolicy as JoiningPolicy | undefined) ?? (cur.joining_policy as JoiningPolicy);
  const eff = nextEffectiveFrom(policy, (body.effectiveFromDate as string | undefined) ?? cur.effective_from, group.start_date);
  if (eff === null) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Join date is before the group starts.', { reason: 'BEFORE_GROUP_START' });
  const after = results.map((p) => (p.participant_id === pid ? { ...p, joining_policy: policy, effective_from: eff } : p));
  return { pid, name: cur.display_name, impact: await participantImpact(db, groupId, after, uid, null) };
}

const accessRow = (db: D1Database, groupId: string, uid: string) =>
  db.prepare('SELECT * FROM access WHERE group_id = ? AND uid = ?').bind(groupId, uid).first<AccessRow>();
const personRow = (db: D1Database, groupId: string, pid: string) =>
  db.prepare('SELECT * FROM participants WHERE group_id = ? AND participant_id = ?').bind(groupId, pid).first<ParticipantRow>();

// A person held, or once held, by another account is taken: leaving or being removed never frees an accounting
// identity. Only the same account may come back to it.
export function assertFree(target: ParticipantRow, forUid: string) {
  const holder = target.claimed_by_uid ?? target.last_claimed_by_uid ?? null;
  if (holder != null && holder !== forUid) throw commandError('failed-precondition', 'PARTICIPANT_CLAIMED', 'Someone else is this person.');
}

type Op = Parameters<typeof beginOperation>[1];

// Links `me` (a live access row) to one person, or unlinks (null), clearing any pending claim or proposal. Shared by
// "this is me", accepting an owner's proposal, the owner's unlink and the owner approving a claim; `actor` is who did it.
async function applyLink(db: D1Database, op: Op, requestHash: string, me: AccessRow, participantId: string | null, actor: string, now: number,
  audit: string, groupId: string, actorGuard: D1PreparedStatement[] = []): Promise<Versioned<AccessDoc>> {
  const from = me.linked_participant_id;
  if (from === participantId && me.pending_participant_id == null) {
    const same = { revision: me.revision, doc: accessDoc(me) };
    // Even a no-op is recorded only if the acting owner still holds the access that authorised it.
    await db.batch([...actorGuard, recordOperation(db, op, requestHash, same, now)]);
    return same;
  }
  const target = participantId === null ? null : await personRow(db, groupId, participantId);
  if (participantId !== null && !target) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown participant.');
  if (target) assertFree(target, me.uid);
  const old = from === null ? null : await personRow(db, groupId, from);
  const group = await loadGroup(db, groupId);
  // Whoever is behind a balance stays tied to it: unlinking or reassigning would strand the debt on an unclaimed person
  // and skip the settle/transfer/write-off process. At zero (a mistaken identity) the link is freely corrected.
  if (from !== null && from !== participantId) {
    const balanceMinor = await participantBalance(db, groupId, from);
    if (balanceMinor !== 0) throw commandError('failed-precondition', 'BALANCE_NOT_ZERO', 'Settle the balance first.', { balanceMinor });
  }
  // Undoing a link to a person with no history forgets it entirely (a mistaken pick); after any history it stays theirs.
  const forget = old !== null && old.participant_id !== participantId && !(await participantUsed(db, groupId, old.participant_id));
  const revision = me.revision + 1;
  const next: AccessRow = { ...me, linked_participant_id: participantId, pending_participant_id: null, pending_proposed_by: null, revision, updated_at: now, updated_by: actor };
  const result: Versioned<AccessDoc> = { revision, doc: accessDoc(next) };
  const claim = (p: ParticipantRow, claimer: string | null) =>
    guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', p.revision, p.revision + 1,
      [groupId, p.participant_id], `claimed_by_uid = ?, ${claimer === null && forget ? 'last_claimed_by_uid = NULL, ' : ''}updated_at = ?, updated_by = ?`,
      [claimer, now, actor]);
  // Only drop the account's own claim on the old person; a takeover may already have moved it to someone else.
  const touched = [...(old && old.participant_id !== target?.participant_id && old.claimed_by_uid === me.uid ? [old] : []), ...(target ? [target] : [])];
  await db.batch([
    ...actorGuard,
    guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', me.revision, revision, [groupId, me.uid],
      'linked_participant_id = ?, pending_participant_id = NULL, pending_proposed_by = NULL, updated_at = ?, updated_by = ?', [participantId, now, actor]),
    ...touched.map((p) => claim(p, p === target ? me.uid : null)),
    ...changeStmts(db, groupId, group.next_seq, touched.map((p) => ({ entityType: 'participant', entityId: p.participant_id, revision: p.revision + 1 }))),
    auditStmt(db, { groupId, type: audit, actorUid: actor, at: now, subjectId: me.uid,
      before: { participantId: from }, after: { participantId } }, group.next_seq),
    recordOperation(db, op, requestHash, result, now),
  ]);
  return result;
}

// The statements that link a just-granted access row (at `revision`) to `target` when a person-bound invite is redeemed:
// the same effect as an owner approving a claim (claimed_by_uid, change feed, audit), but in the redeem's own batch.
export async function linkOnJoinStmts(db: D1Database, groupId: string, uid: string, target: ParticipantRow, revision: number, inviteId: string, now: number) {
  const group = await loadGroup(db, groupId);
  return [
    guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', revision, revision + 1, [groupId, uid],
      'linked_participant_id = ?, pending_participant_id = NULL, pending_proposed_by = NULL, updated_at = ?, updated_by = ?', [target.participant_id, now, uid]),
    guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', target.revision, target.revision + 1,
      [groupId, target.participant_id], 'claimed_by_uid = ?, updated_at = ?, updated_by = ?', [uid, now, uid]),
    ...changeStmts(db, groupId, group.next_seq, [{ entityType: 'participant', entityId: target.participant_id, revision: target.revision + 1 }]),
    auditStmt(db, { groupId, type: 'INVITE_LINKED', actorUid: uid, at: now, subjectId: uid,
      before: { participantId: null }, after: { participantId: target.participant_id, inviteId } }, group.next_seq),
  ];
}

// "This is me": links the caller's account to one person so history and the cards can name who changed what, never
// someone else. A non-owner's pick only becomes a pending request until an owner approves it, whatever the group's old
// claim-approval setting; viewers can't claim at all. The owner links at once, but only to a person with no history.
// Unlinking is always immediate. Picking the person an owner proposed accepts that proposal, which links at once.
export async function linkSelf(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<AccessDoc>> {
  const db = env.DB;
  const req = parse(parseLinkSelf, data);
  await requireAccess(db, uid, req.groupId, READ);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'linkSelf', request: req };

  return withRetry(async () => {
    await requireAccess(db, uid, req.groupId, READ);
    const begun = await beginOperation<Versioned<AccessDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const me = (await accessRow(db, req.groupId, uid))!;
    if (req.participantId !== null && req.participantId === me.pending_participant_id && me.pending_proposed_by != null) {
      // Both sides now agree, provided whoever proposed it can still assign people; the guard holds that to the write.
      const proposer = await accessRow(db, req.groupId, me.pending_proposed_by);
      if (!proposer || proposer.revoked_at != null || proposer.role !== 'owner') {
        throw commandError('failed-precondition', 'REQUEST_CLOSED', 'Whoever suggested this is no longer an owner.');
      }
      return applyLink(db, op, begun.requestHash, me, req.participantId, uid, now, 'LINK_ACCEPTED', req.groupId,
        [accessGuard(db, req.groupId, proposer.uid, proposer.revision)]);
    }
    const claiming = req.participantId !== null && req.participantId !== me.linked_participant_id;
    if (claiming && me.role === 'viewer') throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Viewers can\'t claim a person.', { reason: 'VIEWER_CANNOT_CLAIM' });
    if (claiming && me.role === 'owner') {
      // Nobody else could approve it, so an owner never takes over a person with a ledger unless it was already theirs.
      const target = await personRow(db, req.groupId, req.participantId!);
      if (target && target.last_claimed_by_uid !== uid && (await participantUsed(db, req.groupId, target.participant_id))) {
        throw commandError('failed-precondition', 'PARTICIPANT_HAS_HISTORY', 'This person already has expenses; add yourself as a new person.');
      }
    }
    if (claiming && me.role !== 'owner') {
      if (me.pending_participant_id === req.participantId) {
        const same = { revision: me.revision, doc: accessDoc(me) };
        await recordOperation(db, op, begun.requestHash, same, now).run();
        return same;
      }
      const target = await personRow(db, req.groupId, req.participantId!);
      if (!target) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown participant.');
      assertFree(target, uid);
      // A claim that moves away from an unsettled person could never be approved; say so now.
      const balanceMinor = await participantBalance(db, req.groupId, me.linked_participant_id);
      if (balanceMinor !== 0) throw commandError('failed-precondition', 'BALANCE_NOT_ZERO', 'Settle the balance first.', { balanceMinor });
      const revision = me.revision + 1;
      // Replaces any owner's proposal: the member's own pick now waits for an owner instead.
      const result: Versioned<AccessDoc> = { revision, doc: accessDoc({ ...me, pending_participant_id: req.participantId, pending_proposed_by: null, revision, updated_at: now, updated_by: uid }) };
      await db.batch([
        guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', me.revision, revision, [req.groupId, uid],
          'pending_participant_id = ?, pending_proposed_by = NULL, updated_at = ?, updated_by = ?', [req.participantId, now, uid]),
        auditStmt(db, { groupId: req.groupId, type: 'CLAIM_REQUESTED', actorUid: uid, at: now, subjectId: uid, after: { participantId: req.participantId } }),
        recordOperation(db, op, begun.requestHash, result, now),
      ]);
      return result;
    }
    return applyLink(db, op, begun.requestHash, me, req.participantId, uid, now, 'ACCESS_LINKED', req.groupId);
  });
}

// Owner-only: propose that another live member is a person, or unlink them. The proposal links nothing until that member
// accepts it with "this is me" (identity isolation item 3), so a wrong pick of account binds no one; naming the person the
// member already asked for approves their claim instead. A person held by a different live member is refused
// (PARTICIPANT_CLAIMED); unlink the holder first so a takeover is always two explicit steps.
export async function setLink(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<AccessDoc>> {
  const db = env.DB;
  const req = parse(parseSetLink, data);
  await requireAccess(db, uid, req.groupId, OWNER);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'setLink', request: req };

  return withRetry(async () => {
    // The owner access this read is asserted again inside the write: a demotion or revocation in between aborts it.
    const owner = await requireAccess(db, uid, req.groupId, OWNER);
    const begun = await beginOperation<Versioned<AccessDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    // The owner's own link goes through "this is me", which checks the person has no history.
    if (req.targetUid === uid) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Use "this is me" for yourself.');
    const member = await accessRow(db, req.groupId, req.targetUid);
    if (!member || member.revoked_at != null) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not a member.');
    const guard = [accessGuard(db, req.groupId, uid, owner.revision)];
    const pid = req.participantId;
    if (pid === null || pid === member.linked_participant_id) {
      return applyLink(db, op, begun.requestHash, member, pid, uid, now, 'ACCESS_LINKED', req.groupId, guard);
    }
    if (pid === member.pending_participant_id && member.pending_proposed_by == null) {
      return applyLink(db, op, begun.requestHash, member, pid, uid, now, 'CLAIM_APPROVED', req.groupId, guard);
    }
    if (pid === member.pending_participant_id) {
      const same = { revision: member.revision, doc: accessDoc(member) };
      await db.batch([...guard, recordOperation(db, op, begun.requestHash, same, now)]);
      return same;
    }
    const target = await personRow(db, req.groupId, pid);
    if (!target) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown participant.');
    assertFree(target, member.uid);
    // Accepting would move them off an unsettled person, which applyLink refuses; say so now.
    const balanceMinor = await participantBalance(db, req.groupId, member.linked_participant_id);
    if (balanceMinor !== 0) throw commandError('failed-precondition', 'BALANCE_NOT_ZERO', 'Settle the balance first.', { balanceMinor });
    const revision = member.revision + 1;
    const result: Versioned<AccessDoc> = { revision, doc: accessDoc({ ...member, pending_participant_id: pid, pending_proposed_by: uid, revision, updated_at: now, updated_by: uid }) };
    await db.batch([
      ...guard,
      guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', member.revision, revision, [req.groupId, member.uid],
        'pending_participant_id = ?, pending_proposed_by = ?, updated_at = ?, updated_by = ?', [pid, uid, now, uid]),
      auditStmt(db, { groupId: req.groupId, type: 'LINK_PROPOSED', actorUid: uid, at: now, subjectId: member.uid,
        before: { participantId: member.linked_participant_id }, after: { participantId: pid } }),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}

// Owner-only: approve (links the requested person) or reject a member's pending claim. An owner's own proposal can
// only be withdrawn here (approve: false); accepting it is the member's to do.
export async function resolveClaim(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<AccessDoc>> {
  const db = env.DB;
  const req = parse(parseResolveClaim, data);
  await requireAccess(db, uid, req.groupId, OWNER);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'resolveClaim', request: req };

  return withRetry(async () => {
    const owner = await requireAccess(db, uid, req.groupId, OWNER);
    const guard = [accessGuard(db, req.groupId, uid, owner.revision)];
    const begun = await beginOperation<Versioned<AccessDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const member = await accessRow(db, req.groupId, req.targetUid);
    if (!member || member.revoked_at != null) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not a member.');
    const pending = member.pending_participant_id;
    if (pending == null) throw commandError('failed-precondition', 'CONFLICT', 'No claim is waiting.', { reason: 'NO_CLAIM_WAITING' });
    const proposal = member.pending_proposed_by != null;
    if (req.approve && proposal) throw commandError('failed-precondition', 'NOT_ELIGIBLE', 'Only that member can accept this.', { reason: 'ONLY_THAT_MEMBER_ACCEPTS' });
    if (req.approve) return applyLink(db, op, begun.requestHash, member, pending, uid, now, 'CLAIM_APPROVED', req.groupId, guard);
    const revision = member.revision + 1;
    const result: Versioned<AccessDoc> = { revision, doc: accessDoc({ ...member, pending_participant_id: null, pending_proposed_by: null, revision, updated_at: now, updated_by: uid }) };
    await db.batch([
      ...guard,
      guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', member.revision, revision, [req.groupId, req.targetUid],
        'pending_participant_id = NULL, pending_proposed_by = NULL, updated_at = ?, updated_by = ?', [now, uid]),
      auditStmt(db, { groupId: req.groupId, type: proposal ? 'LINK_PROPOSAL_WITHDRAWN' : 'CLAIM_REJECTED', actorUid: uid, at: now, subjectId: req.targetUid, before: { participantId: pending } }),
      recordOperation(db, op, begun.requestHash, result, now),
    ]);
    return result;
  });
}

// Who has access and what they are linked to or waiting for, plus the approval setting. Owners see every member;
// anyone else sees only their own row, which is how a member learns their claim was approved or rejected.
export async function listMembers(env: Env, uid: string, data: unknown, _now: number) {
  const db = env.DB;
  const req = parse(parseListInvites, data);
  const me = await requireAccess(db, uid, req.groupId, READ);
  const sql = 'SELECT * FROM access WHERE group_id = ? AND revoked_at IS NULL' + (me.role === 'owner' ? '' : ' AND uid = ?') + ' ORDER BY joined_at, uid';
  const binds = me.role === 'owner' ? [req.groupId] : [req.groupId, uid];
  const rows = await db.prepare(sql).bind(...binds).all<AccessRow>();
  // Every member may know who the owners are (the people they are linked to), so they know whom to ask.
  const owners = await db.prepare("SELECT linked_participant_id p FROM access WHERE group_id = ? AND role = 'owner' AND revoked_at IS NULL AND linked_participant_id IS NOT NULL")
    .bind(req.groupId).all<{ p: string }>();
  return {
    claimApproval: true, // always on (identity isolation item 2); still reported for older clients
    ownerParticipantIds: owners.results.map((r) => r.p),

    members: rows.results.map((r) => ({
      uid: r.uid, role: r.role, joinedAt: r.joined_at, linkedParticipantId: r.linked_participant_id, pendingParticipantId: r.pending_participant_id,
      pendingProposedBy: r.pending_proposed_by ?? null,
    })),
  };
}

// Owner-only. Idempotent by nature (sets a value), so it carries no operationId. Approval can only be switched on:
// an owner can't weaken the claim baseline for everyone, so turning it off is refused and claims ignore the column.
export async function setClaimApproval(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseSetClaimApproval, data);
  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, OWNER);
    if (!req.enabled) throw commandError('failed-precondition', 'CLAIM_APPROVAL_REQUIRED', 'Claim approval is always on.');
    const group = await loadGroup(db, req.groupId);
    if ((group.claim_approval === 1) !== req.enabled) {
      await db.batch([
        accessGuard(db, req.groupId, uid, me.revision),
        db.prepare('UPDATE groups SET claim_approval = ? WHERE group_id = ?').bind(req.enabled ? 1 : 0, req.groupId),
        auditStmt(db, { groupId: req.groupId, type: 'CLAIM_APPROVAL_SET', actorUid: uid, at: now, after: { enabled: req.enabled } }),
      ]);
    }
    return { claimApproval: req.enabled };
  });
}
