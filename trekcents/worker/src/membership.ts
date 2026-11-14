import { resolvedSignal, SYNC_REQUEST_KINDS } from './requestSignals';
// Leaving, removal with a balance, ownership changes, expense approval and account deletion
// (docs/MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md). Money never moves without consent: anything that changes a balance
// becomes a change request that every affected person approves; nothing is destroyed, it is all soft state plus audit rows.
import { todayIn } from '../../src/domain/dates';
import { changedAllocations, participationBoundary, type Expense } from '../../src/domain/allocate';
import { parseRevokeAccess } from '../../src/domain/groupCommands';
import {
  OWNER_CONFIRM_AFTER_MS, OWNER_INACTIVE_MS, REMINDER_AFTER_MS, REQUEST_EXPIRY_MS, parseCancel, parseDeleteAccount, parseGroupOnly,
  parseLeaveGroup, parsePreviewMembership, parseProposeResolution, parseRenameGroup, parseSetGroupDescription, parseRequestExpenseChange, parseRequestParticipantChange, parseRespond, parseSetApprovalRequired,
  parseTransferOwnership, resolutionEntries, type AdjustmentEntry, type RequestKind, type RequestStatus, type ResolutionMethod,
} from '../../src/domain/membershipCommands';
import { repaymentFields } from '../../src/domain/repayment';
import type { AccessDoc, ExpenseDoc } from '../../src/domain/schema';
import { summarize, type PersonTotals } from '../../src/domain/settle';
import { OWNER, READ, accessGuard, requireAccess } from './access';
import { consentFor, createRequestStmts, expenseBinding, expenseReview, isRepayment, participantImpact, pendingSubjectRequest, votersForParticipants, type FiledKind, type NewRequest } from './approvals';
import { decide } from './policy';
import {
  auditStmt, beginOperation, changeStmts, guardedBump, parse, recordOperation, withRetry, type ChangeRef, type Finalize, type Versioned,
} from './command';
import { sha256Hex } from './crypto';
import { accessDoc, participantDoc, type AccessRow, type GroupRow, type ParticipantRow } from './docs';
import type { Env } from './env';
import { commandError } from './errors';
import { addParticipant, previewParticipantChange, updateParticipant } from './groups';
import { assertShapeAccepted, buildDoc, createExpense, deleteExpense, insertExpenseStmt, restoreExpense, snapshot, updateExpense } from './expenses';
import { errorName, log } from './log';
import { memberTokens, sendPush, uidTokens, type Recipient } from './push';

type Defer = (p: Promise<unknown>) => void;

// ---------------------------------------------------------------- shared state

interface Ctx {
  group: GroupRow;
  participants: ParticipantRow[];
  access: AccessRow[]; // live members only
  people: Map<string, PersonTotals>;
  expenses: Expense[]; // every saved expense, deleted ones included (they can be restored)
}

async function loadCtx(db: D1Database, groupId: string): Promise<Ctx> {
  const group = await db.prepare('SELECT * FROM groups WHERE group_id = ?').bind(groupId).first<GroupRow>();
  if (!group) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  const [participants, access, expenses] = await Promise.all([
    db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>(),
    db.prepare('SELECT * FROM access WHERE group_id = ? AND revoked_at IS NULL ORDER BY joined_at, uid').bind(groupId).all<AccessRow>(),
    db.prepare('SELECT doc_json FROM expenses WHERE group_id = ?').bind(groupId).all<{ doc_json: string }>(),
  ]);
  const docs = participants.results.map(participantDoc);
  const all = expenses.results.map((r) => JSON.parse(r.doc_json) as Expense);
  const people = summarize(all.filter((e) => e.deletedAt == null), docs, group.start_date).people;
  return { group, participants: participants.results, access: access.results, people, expenses: all };
}

const balanceOf = (ctx: Ctx, pid: string | null) => (pid == null ? 0 : ctx.people.get(pid)?.balanceMinor ?? 0);
const nameOf = (ctx: Ctx, pid: string) => ctx.participants.find((p) => p.participant_id === pid)?.display_name ?? pid;
const today = (group: GroupRow, now: number) => todayIn(group.tz, new Date(now));

interface Payload { [k: string]: unknown }
interface RequestRow {
  request_id: string; group_id: string; kind: RequestKind; subject_id: string | null; requested_by: string; status: RequestStatus;
  expires_at: number; payload_json: string; created_at: number; resolved_at: number | null; reminders: number;
}
interface VoteRow { request_id: string; uid: string; vote: 'approve' | 'reject' | null; voted_at: number | null }

const getRequest = (db: D1Database, requestId: string) =>
  db.prepare('SELECT * FROM change_requests WHERE request_id = ?').bind(requestId).first<RequestRow>();
const getVotes = async (db: D1Database, requestId: string) =>
  (await db.prepare('SELECT * FROM change_request_votes WHERE request_id = ? ORDER BY uid').bind(requestId).all<VoteRow>()).results;

function requestView(r: RequestRow, votes: VoteRow[]) {
  return {
    requestId: r.request_id, groupId: r.group_id, kind: r.kind, subjectId: r.subject_id, requestedBy: r.requested_by, status: r.status,
    createdAt: r.created_at, expiresAt: r.expires_at, resolvedAt: r.resolved_at, payload: JSON.parse(r.payload_json) as Payload,
    votes: votes.map((v) => ({ uid: v.uid, vote: v.vote, votedAt: v.voted_at })),
  };
}
type RequestView = ReturnType<typeof requestView>;
const viewOf = async (db: D1Database, requestId: string) => requestView((await getRequest(db, requestId))!, await getVotes(db, requestId));

// ---------------------------------------------------------------- notifications

const COPY: Record<string, string> = {
  created: 'A change in your group needs your approval.',
  approved: 'A change you were part of was approved.',
  rejected: 'A change you were part of was declined.',
  expired: 'A change request expired without enough approvals.',
  reminder: 'A change in your group is still waiting for your approval.',
  confirmedByOwner: 'A group owner confirmed a payment made to you.',
  // Says nothing about whose access ended: a phone reset since may now belong to someone else.
  removed: 'Open MoniSplit to check for updates.',
  owner: 'Group ownership changed.',
};
// A request waiting for someone's vote (and its reminders) is never muted: a muted voter would leave payments
// unrecorded and all-vote removals stuck until they expire. Only the results are a Settings > Notifications choice.
const ALWAYS_SENT = new Set<keyof typeof COPY>(['created', 'reminder']);
export function requestPushTopic(kind: keyof typeof COPY) {
  if (ALWAYS_SENT.has(kind)) return undefined;
  return kind === 'confirmedByOwner' ? 'payments' as const : 'requests' as const;
}
async function notify(env: Env, groupId: string, uids: string[], kind: keyof typeof COPY, now: number, defer?: Defer) {
  const task = (async () => {
    await sendPush(env, await uidTokens(env, groupId, uids), { body: COPY[kind], kind: 'request', groupId, topic: requestPushTopic(kind) }, now);
  })().catch((e) => log('request-push-failed', { name: errorName(e) }));
  if (defer) defer(task); else await task;
}

// ---------------------------------------------------------------- departure (leave / remove / delete account)

// The day `person` stops sharing, never a day that already has costs they take part in: saved allocations stay as they
// were and only later expenses leave them out. `changesSavedCosts` when no such day exists (checked against the whole
// ledger), which blocks the departure; the preview reports it before anyone taps Leave.
function departureBoundary(ctx: Ctx, person: ParticipantRow, date: string, extraDates: string[]) {
  const { group } = ctx;
  const boundary = person.left_date ?? participationBoundary(person.participant_id, ctx.expenses, ctx.participants.map(participantDoc), group.start_date,
    date, extraDates);
  if (person.left_date != null) return { date: boundary, changesSavedCosts: false };
  const before = ctx.participants.map(participantDoc);
  const after = before.map((p) => (p.participantId === person.participant_id ? { ...p, leftDate: boundary } : p));
  return { date: boundary, changesSavedCosts: changedAllocations(ctx.expenses, before, after, group.start_date).length > 0 };
}

const tag = async (s: string) => (await sha256Hex(s)).slice(0, 24);
const ADJUSTMENT_NOTE: Record<ResolutionMethod, string> = {
  SETTLE: 'Settled before leaving', TRANSFER: 'Balance transferred', WRITE_OFF: 'Balance written off',
};

// Everything that makes `member` a former member in one go: optional ledger entries first, then access, the person
// they were, and any request still waiting on them. Returns statements plus the changes the sync feed must carry.
async function departure(env: Env, ctx: Ctx, member: AccessRow, how: { by: string; mode: 'leave' | 'remove' | 'delete'; now: number },
  entries: { list: AdjustmentEntry[]; method: ResolutionMethod; tagSource: string; actor: string } | null) {
  const db = env.DB;
  const { group } = ctx;
  const stmts: D1PreparedStatement[] = [];
  const refs: ChangeRef[] = [];
  const date = today(group, how.now);

  if (entries) {
    const key = await tag(entries.tagSource);
    for (const [i, e] of entries.list.entries()) {
      const fields = { expenseId: `adj-${key}-${i}`, ...repaymentFields({
        from: e.from, to: e.to, amountMinor: e.amountMinor, currencyCode: group.currency_code, date, note: ADJUSTMENT_NOTE[entries.method], now: how.now }) };
      const doc = buildDoc(group.group_id, fields, { createdByUid: entries.actor, createdAt: how.now },
        { operationId: `adj-${key}-${i}`, revision: 1, at: how.now, uid: entries.actor });
      stmts.push(insertExpenseStmt(db, doc, how.now, entries.actor, doc.clientOperationId as string),
        auditStmt(db, { groupId: group.group_id, type: 'EXPENSE_CREATED', actorUid: entries.actor, at: how.now, subjectId: doc.expenseId, after: snapshot(doc) }));
      refs.push({ entityType: 'expense', entityId: doc.expenseId, revision: 1 });
    }
  }

  const person = member.linked_participant_id ? ctx.participants.find((p) => p.participant_id === member.linked_participant_id) : undefined;
  if (person) {
    const boundary = departureBoundary(ctx, person, date, entries ? [date] : []);
    if (boundary.changesSavedCosts) {
      throw commandError('failed-precondition', 'INVALID_ARGUMENT', 'Leaving would change saved costs.', { reason: 'CHANGES_SAVED_COSTS' });
    }
    const anonymize = how.mode === 'delete';
    stmts.push(guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', person.revision, person.revision + 1,
      [group.group_id, person.participant_id],
      `claimed_by_uid = NULL, left_date = COALESCE(left_date, ?), ${anonymize ? "display_name = 'Former member', " : ''}updated_at = ?, updated_by = ?`,
      [boundary.date, how.now, how.by]));
    refs.push({ entityType: 'participant', entityId: person.participant_id, revision: person.revision + 1 });
  }
  // Payment requests that are about to be cancelled below ride the feed too (the requester may still be a member).
  const closing = (await db.prepare(`SELECT request_id FROM change_requests WHERE group_id = ? AND status = 'pending' AND kind IN ${SYNC_REQUEST_KINDS}
      AND (requested_by = ? OR request_id IN (SELECT request_id FROM change_request_votes WHERE uid = ? AND vote IS NULL))`)
    .bind(group.group_id, member.uid, member.uid).all<{ request_id: string }>()).results;
  for (const c of closing) refs.push({ entityType: 'request', entityId: c.request_id, revision: 1 });
  stmts.push(
    guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', member.revision, member.revision + 1, [group.group_id, member.uid],
      'revoked_at = ?, left_at = ?, removed_by = ?, linked_participant_id = NULL, pending_participant_id = NULL, pending_proposed_by = NULL, updated_at = ?, updated_by = ?',
      [how.now, how.mode === 'remove' ? null : how.now, how.mode === 'remove' ? how.by : null, how.now, how.by]),
    // Their view-only links already stop opening with their access; revoke them so they stop counting toward the
    // group's limit and don't come back if the member is invited again.
    db.prepare('UPDATE guest_links SET revoked_at = ? WHERE group_id = ? AND created_by = ? AND revoked_at IS NULL')
      .bind(how.now, group.group_id, member.uid),
    // Their join invites too: an invite carries its issuer's role, so it must not outlive their membership.
    db.prepare('UPDATE invites SET revoked_at = ? WHERE group_id = ? AND created_by = ? AND revoked_at IS NULL')
      .bind(how.now, group.group_id, member.uid),
    // A request that member started, or was still to answer, can't be completed any more (status quo wins).
    db.prepare(`UPDATE change_requests SET status = 'cancelled', resolved_at = ? WHERE group_id = ? AND status = 'pending'
        AND (requested_by = ? OR request_id IN (SELECT request_id FROM change_request_votes WHERE uid = ? AND vote IS NULL))`)
      .bind(how.now, group.group_id, member.uid, member.uid),
    // Settlement requests they sent, or that ask them (or the person they were) to pay, can't be acted on any more: dismiss
    // them so they leave the other side's inbox and the group's cap, and don't come back if the member is invited again.
    db.prepare(`UPDATE settlement_requests SET status = 'DISMISSED', updated_at = ? WHERE group_id = ? AND status = 'OPEN'
        AND (requester_uid = ? OR recipient_uid = ? OR from_participant_id = ? OR to_participant_id = ?)`)
      .bind(how.now, group.group_id, member.uid, member.uid, person?.participant_id ?? null, person?.participant_id ?? null),
    auditStmt(db, { groupId: group.group_id, type: how.mode === 'remove' ? 'MEMBER_REMOVED' : 'MEMBER_LEFT', actorUid: how.by, at: how.now,
      subjectId: member.uid, before: { role: member.role }, after: { mode: how.mode } }),
  );
  return { stmts, refs };
}

const finish = (db: D1Database, group: GroupRow, refs: ChangeRef[]) => (refs.length ? changeStmts(db, group.group_id, group.next_seq, refs) : []);

// ---------------------------------------------------------------- previews

// What would it take for this member to leave, and what could the owner do about it?
export async function previewMembership(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parsePreviewMembership, data);
  const me = await requireAccess(db, uid, req.groupId, READ);
  const targetUid = req.targetUid ?? uid;
  if (targetUid !== uid && me.role !== 'owner') throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Your role cannot do this.');
  const ctx = await loadCtx(db, req.groupId);
  const member = ctx.access.find((a) => a.uid === targetUid);
  if (!member) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not a member.');
  const pid = member.linked_participant_id;
  const balanceMinor = balanceOf(ctx, pid);
  const plan = pid && balanceMinor !== 0 ? resolutionEntries('SETTLE', pid, ctx.people).entries : [];
  const named = (e: AdjustmentEntry) => ({ ...e, fromName: nameOf(ctx, e.from), toName: nameOf(ctx, e.to) });
  const others = ctx.access.filter((a) => a.role === 'owner' && a.uid !== targetUid);
  const pending = (await db.prepare(`SELECT request_id FROM change_requests WHERE group_id = ? AND status = 'pending'
      AND (requested_by = ? OR (kind = 'REMOVAL' AND subject_id = ?))`).bind(req.groupId, targetUid, targetUid).all<{ request_id: string }>()).results;
  const self = targetUid === uid;
  const person = pid ? ctx.participants.find((p) => p.participant_id === pid) : undefined;
  // Settling first adds repayments dated today, which the boundary must not cross either.
  const changesSavedCosts = !!person && departureBoundary(ctx, person, today(ctx.group, now), balanceMinor !== 0 ? [today(ctx.group, now)] : []).changesSavedCosts;
  // Every blocker, in the order to clear them, so the user sees all of them at once.
  const blockers = [
    ...(!self && member.role === 'owner' ? ['OWNER_NOT_REMOVABLE'] : []),
    ...(self && member.role === 'owner' && others.length === 0 ? ['OWNER_MUST_TRANSFER'] : []),
    ...(pending.length ? ['PENDING_REQUESTS'] : []),
    ...(balanceMinor !== 0 ? ['BALANCE_NOT_ZERO'] : []),
    ...(changesSavedCosts ? ['CHANGES_SAVED_COSTS'] : []),
  ];
  // The only owner with nobody else ever in the group can delete it instead (v2DeleteGroup's own rule).
  const canDeleteGroup = self && member.role === 'owner'
    && !(await db.prepare('SELECT 1 AS x FROM access WHERE group_id = ? AND uid <> ? LIMIT 1').bind(req.groupId, uid).first());
  return {
    canDeleteGroup, othersInGroup: ctx.access.filter((a) => a.uid !== targetUid).length,
    version: ctx.group.next_seq, currencyCode: ctx.group.currency_code, currencyExponent: ctx.group.currency_exponent,
    targetUid, role: member.role, participantId: pid, displayName: pid ? nameOf(ctx, pid) : null, balanceMinor,
    canLeaveNow: blockers.length === 0, blockers, plan: plan.map(named), pendingRequestIds: pending.map((p) => p.request_id),
    // Who could take the balance over (they would each have to accept).
    candidates: ctx.participants.filter((p) => p.left_date == null && p.participant_id !== pid)
      .map((p) => ({ participantId: p.participant_id, displayName: p.display_name, hasAccount: ctx.access.some((a) => a.uid === p.claimed_by_uid) })),
  };
}

// ---------------------------------------------------------------- leave / remove at zero

async function assertCanDepart(db: D1Database, ctx: Ctx, member: AccessRow, byOwner: boolean) {
  if (member.role === 'owner') {
    if (byOwner) throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'Owners cannot be removed.', { reason: 'OWNER_NOT_REMOVABLE' });
    if (!ctx.access.some((a) => a.role === 'owner' && a.uid !== member.uid)) {
      throw commandError('failed-precondition', 'OWNER_MUST_TRANSFER', 'Hand the group to someone else first.');
    }
  }
  const balanceMinor = balanceOf(ctx, member.linked_participant_id);
  if (balanceMinor !== 0) throw commandError('failed-precondition', 'BALANCE_NOT_ZERO', 'Settle the balance first.', { balanceMinor });
  if (!byOwner) {
    const open = await db.prepare(`SELECT request_id FROM change_requests WHERE group_id = ? AND requested_by = ? AND status = 'pending' LIMIT 1`)
      .bind(ctx.group.group_id, member.uid).first<{ request_id: string }>();
    if (open) throw commandError('failed-precondition', 'PENDING_REQUESTS', 'Finish or cancel your open requests first.', { requestId: open.request_id });
  }
}

export async function leaveGroup(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<AccessDoc>> {
  const db = env.DB;
  const req = parse(parseLeaveGroup, data);
  await requireAccess(db, uid, req.groupId, READ);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'leaveGroup', request: req };
  return withRetry(async () => {
    await requireAccess(db, uid, req.groupId, READ);
    const begun = await beginOperation<Versioned<AccessDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const ctx = await loadCtx(db, req.groupId);
    const member = ctx.access.find((a) => a.uid === uid)!;
    await assertCanDepart(db, ctx, member, false);
    const dep = await departure(env, ctx, member, { by: uid, mode: 'leave', now }, null);
    const result: Versioned<AccessDoc> = { revision: member.revision + 1, doc: accessDoc({ ...member, revoked_at: now, linked_participant_id: null, revision: member.revision + 1 }) };
    await db.batch([...dep.stmts, ...finish(db, ctx.group, dep.refs), recordOperation(db, op, begun.requestHash, result, now)]);
    return result;
  });
}

// Owner-only (spec 3.5). An owner can't be removed this way (spec 3.4), and a balance has to be resolved first.
export async function revokeAccess(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer): Promise<Versioned<AccessDoc>> {
  const db = env.DB;
  const req = parse(parseRevokeAccess, data);
  await requireAccess(db, uid, req.groupId, OWNER);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'revokeAccess', request: req };
  let tokens: Recipient[] = [];
  const result = await withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, OWNER);
    const begun = await beginOperation<Versioned<AccessDoc>>(db, op);
    if ('replay' in begun) return begun.replay;
    const ctx = await loadCtx(db, req.groupId);
    const member = ctx.access.find((a) => a.uid === req.targetUid);
    if (!member) {
      const cur = await db.prepare('SELECT * FROM access WHERE group_id = ? AND uid = ?').bind(req.groupId, req.targetUid).first<AccessRow>();
      if (!cur) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not a member.');
      const same = { revision: cur.revision, doc: accessDoc(cur) };
      await recordOperation(db, op, begun.requestHash, same, now).run();
      return same;
    }
    await assertCanDepart(db, ctx, member, true);
    tokens = await uidTokens(env, req.groupId, [req.targetUid]).catch(() => []);
    const dep = await departure(env, ctx, member, { by: uid, mode: 'remove', now }, null);
    const next: Versioned<AccessDoc> = { revision: member.revision + 1, doc: accessDoc({ ...member, revoked_at: now, linked_participant_id: null, revision: member.revision + 1, updated_by: uid }) };
    await db.batch([accessGuard(db, req.groupId, uid, me.revision), ...dep.stmts, ...finish(db, ctx.group, dep.refs),
      recordOperation(db, op, begun.requestHash, next, now)]);
    return next;
  });
  // No reference: the recipient no longer has access, so there is nothing to open.
  const task = sendPush(env, tokens, { body: COPY.removed, kind: 'removed' }, now).catch(() => {});
  if (defer) defer(task);
  return result;
}

// ---------------------------------------------------------------- change requests

const isReady = (payload: Payload, votes: VoteRow[]) => {
  const approvals = votes.filter((v) => v.vote === 'approve').length;
  return payload.threshold === 'majority' ? approvals * 2 > votes.length : approvals === votes.length;
};

const markStmt = (db: D1Database, requestId: string, status: RequestStatus, now: number) =>
  db.prepare(`UPDATE change_requests SET status = CASE WHEN status = 'pending' THEN ? ELSE NULL END, resolved_at = ? WHERE request_id = ?`)
    .bind(status, now, requestId);

const closeStmts = (db: D1Database, requestId: string, status: Exclude<RequestStatus, 'pending' | 'approved'>, now: number) =>
  [markStmt(db, requestId, status, now), ...resolvedSignal(db, requestId, status)];

// The one place a fully-approved request takes effect. Re-run safely: only a still-pending request is touched, and
// anything that changed since it was proposed turns the request "stale" instead of being applied to different state.
export async function finalizeIfReady(env: Env, requestId: string, now: number, defer?: Defer): Promise<void> {
  const db = env.DB;
  let outcome: RequestStatus | null = null;
  let row: RequestRow | null = null;
  try {
    await withRetry(async () => {
      row = await getRequest(db, requestId);
      outcome = null;
      if (!row || row.status !== 'pending') return;
      const votes = await getVotes(db, requestId);
      const payload = JSON.parse(row.payload_json) as Payload;
      if (!isReady(payload, votes)) return;
      const stale = (reason: string) => db.batch([...closeStmts(db, requestId, 'stale', now),
        auditStmt(db, { groupId: row!.group_id, type: 'REQUEST_STALE', actorUid: row!.requested_by, at: now, subjectId: requestId, after: { reason } })])
        .then(() => { outcome = 'stale'; });

      const kind = row.kind as FiledKind;
      if (kind === 'EXPENSE_DELETE' || kind === 'EXPENSE_UPDATE' || kind === 'EXPENSE_CREATE' || kind === 'EXPENSE_RESTORE' || kind === 'PARTICIPANT_CHANGE') {
        // The mutation, the pending-request guard and the approved status commit in ONE batch (see Finalize), so a request
        // cancelled, rejected or expired at any point before that batch can never have its mutation applied.
        const id = row.request_id;
        const fin: Finalize = {
          pre: [db.prepare(`UPDATE change_requests SET reminders = CASE WHEN status = 'pending' AND expires_at > ? THEN reminders ELSE NULL END WHERE request_id = ?`).bind(now, id)],
          post: [markStmt(db, id, 'approved', now), ...resolvedSignal(db, id, 'approved'),
            auditStmt(db, { groupId: row.group_id, type: 'REQUEST_APPROVED', actorUid: row.requested_by, at: now, subjectId: id })],
          approvers: votes.filter((v) => v.vote === 'approve').map((v) => v.uid),
          recheck: async () => {
            const cur = await getRequest(db, id);
            if (!cur || cur.status !== 'pending' || cur.expires_at <= now || !isReady(payload, await getVotes(db, id))) {
              throw commandError('failed-precondition', 'REQUEST_CLOSED', 'This request is closed.');
            }
          },
        };
        try {
          const op = `cr-${id}`;
          const base = { operationId: op, groupId: row.group_id };
          // `bound` is re-checked inside each command's own write, so the people it was approved for are the people it changes.
          const bound = typeof payload.bound === 'string' ? payload.bound : undefined;
          if (kind === 'EXPENSE_DELETE') {
            await deleteExpense(env, row.requested_by, { ...base, expenseId: payload.expenseId, expectedRevision: payload.expectedRevision }, now, '', '', defer, true, bound, fin);
          } else if (kind === 'EXPENSE_UPDATE') {
            await updateExpense(env, row.requested_by, { ...base, expectedRevision: payload.expectedRevision, expense: payload.expense }, now, '', '', defer, true, bound, fin);
          } else if (kind === 'EXPENSE_CREATE') {
            await createExpense(env, row.requested_by, { ...base, expense: payload.expense }, now, '', '', defer, true, bound, fin);
          } else if (kind === 'EXPENSE_RESTORE') {
            await restoreExpense(env, row.requested_by, { ...base, expenseId: payload.expenseId, expectedRevision: payload.expectedRevision }, now, '', '', defer, true, bound, fin);
          } else if (payload.op === 'add') {
            await addParticipant(env, row.requested_by, { ...base, ...(payload.participant as object) }, now, '', '', undefined, true, bound, fin);
          } else {
            await updateParticipant(env, row.requested_by, { ...base, ...(payload.participant as object) }, now, '', '', undefined, true, bound, fin);
          }
        } catch (e) {
          if (e instanceof Error && 'code' in e) {
            const code = String((e as { code: unknown }).code);
            // Closed underneath us (cancelled, rejected, expired): leave the status that closer set.
            if (code === 'REQUEST_CLOSED') return;
            return stale(code);
          }
          throw e;
        }
        // A replayed command (an earlier attempt already applied it) skips the batch above; settle the request now.
        if ((await getRequest(db, id))?.status === 'pending') {
          await db.batch([markStmt(db, id, 'approved', now), ...resolvedSignal(db, id, 'approved'),
            auditStmt(db, { groupId: row.group_id, type: 'REQUEST_APPROVED', actorUid: row.requested_by, at: now, subjectId: id })]);
        }
        outcome = 'approved';
        return;
      }

      const ctx = await loadCtx(db, row.group_id);
      const approvedStmts = (extra: D1PreparedStatement[], refs: ChangeRef[]) => [
        markStmt(db, requestId, 'approved', now), ...extra, ...finish(db, ctx.group, refs),
        auditStmt(db, { groupId: row!.group_id, type: 'REQUEST_APPROVED', actorUid: row!.requested_by, at: now, subjectId: requestId }),
      ];

      if (row.kind === 'REMOVAL') {
        const member = ctx.access.find((a) => a.uid === row!.subject_id);
        if (!member || member.linked_participant_id !== payload.participantId) return stale('MEMBER_CHANGED');
        // Authority and the owner invariant are re-checked against live access, not what was true when this was proposed.
        const requester = ctx.access.find((a) => a.uid === row!.requested_by);
        if (member.role === 'owner' || !requester) return stale('OWNER_CHANGED');
        if (payload.mode === 'remove' && requester.role !== 'owner') return stale('OWNER_CHANGED');
        if (payload.mode !== 'remove' && requester.uid !== member.uid) return stale('OWNER_CHANGED');
        if (!ctx.access.some((a) => a.role === 'owner' && a.uid !== member.uid)) return stale('OWNER_CHANGED');
        if (balanceOf(ctx, member.linked_participant_id) !== payload.balanceMinor) return stale('BALANCE_CHANGED');
        const entries = payload.entries as AdjustmentEntry[];
        const live = new Set(ctx.participants.filter((p) => p.left_date == null).map((p) => p.participant_id));
        if (entries.some((e) => !live.has(e.from) || !live.has(e.to))) return stale('PARTICIPANT_CHANGED');
        // A request filed while the owner still stood in for placeholders must not settle anything on their behalf.
        const parties = payload.method === 'WRITE_OFF' ? entries.map((e) => e.to) : entries.flatMap((e) => [e.from, e.to]);
        if ((await consentFor(db, row.group_id, parties, null)).unlinked.length) return stale('UNLINKED_CONSENT_REQUIRED');
        const dep = await departure(env, ctx, member, { by: row.requested_by, mode: payload.mode as 'leave' | 'remove', now },
          { list: entries, method: payload.method as ResolutionMethod, tagSource: requestId, actor: row.requested_by });
        // The cancel-others statement inside `departure` must not hit this very request, which is marked first.
        await db.batch([markStmt(db, requestId, 'approved', now), ...(requester.uid !== member.uid ? [accessGuard(db, row.group_id, requester.uid, requester.revision)] : []),
          ...dep.stmts, ...finish(db, ctx.group, dep.refs),
          auditStmt(db, { groupId: row.group_id, type: 'REQUEST_APPROVED', actorUid: row.requested_by, at: now, subjectId: requestId })]);
        outcome = 'approved';
        return;
      }

      // OWNER_TRANSFER / OWNER_TAKEOVER
      const target = ctx.access.find((a) => a.uid === payload.successorUid);
      const from = payload.fromUid ? ctx.access.find((a) => a.uid === payload.fromUid) : undefined;
      if (!target) return stale('MEMBER_CHANGED');
      const owners = ctx.access.filter((a) => a.role === 'owner');
      if (row.kind === 'OWNER_TAKEOVER' && !owners.length) return stale('GROUP_OWNERLESS');
      if (row.kind === 'OWNER_TAKEOVER' && now - await ownersLastActive(db, ctx) < OWNER_INACTIVE_MS) return stale('OWNER_ACTIVE');
      if (row.kind === 'OWNER_TRANSFER' && (!from || from.role !== 'owner')) return stale('OWNER_CHANGED');
      const stmts: D1PreparedStatement[] = [
        // A takeover only adds an owner; if the last one deleted their account meanwhile, the batch fails and this re-runs as stale.
        ...(row.kind === 'OWNER_TAKEOVER' ? owners.map((o) => accessGuard(db, ctx.group.group_id, o.uid, o.revision)) : []),
        guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', target.revision, target.revision + 1, [row.group_id, target.uid],
          "role = 'owner', updated_at = ?, updated_by = ?", [now, row.requested_by]),
        ...(row.kind === 'OWNER_TRANSFER' && from ? [guardedBump(db, 'access', 'revision', 'group_id = ? AND uid = ?', from.revision, from.revision + 1,
          [row.group_id, from.uid], "role = 'editor', updated_at = ?, updated_by = ?", [now, row.requested_by])] : []),
        auditStmt(db, { groupId: row.group_id, type: 'OWNER_TRANSFERRED', actorUid: row.requested_by, at: now, subjectId: target.uid,
          before: { owner: from?.uid ?? null }, after: { owner: target.uid, kind: row.kind } }),
        // Ownership changed, so removals filed under the old roles can no longer be trusted: close them (status quo wins).
        db.prepare(`UPDATE change_requests SET status = 'stale', resolved_at = ? WHERE group_id = ? AND status = 'pending' AND kind = 'REMOVAL'
            AND (requested_by IN (?, ?) OR subject_id IN (?, ?)) AND request_id != ?`)
          .bind(now, row.group_id, from?.uid ?? target.uid, target.uid, from?.uid ?? target.uid, target.uid, requestId),
      ];
      await db.batch(approvedStmts(stmts, []));
      outcome = 'approved';
    });
  } catch (e) {
    // A concurrent finalizer won; the request is settled either way.
    if (!(e instanceof Error && 'code' in e && (e as { code: string }).code === 'CONFLICT')) throw e;
    return;
  }
  const done = outcome as RequestStatus | null;
  const r = row as RequestRow | null;
  if (done && r) {
    const uids = [...new Set([r.requested_by, ...(await getVotes(db, requestId)).map((v) => v.uid)])];
    await notify(env, r.group_id, uids, done === 'approved' ? (r.kind.startsWith('OWNER') ? 'owner' : 'approved') : 'expired', now, defer);
  }
}

export async function proposeResolution(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer) {
  const db = env.DB;
  const req = parse(parseProposeResolution, data);
  const asOwner = req.targetUid !== uid;
  await requireAccess(db, uid, req.groupId, asOwner ? OWNER : READ);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'proposeResolution', request: req };
  const stored = await withRetry(async () => {
    await requireAccess(db, uid, req.groupId, asOwner ? OWNER : READ);
    const begun = await beginOperation<Versioned<string>>(db, op);
    if ('replay' in begun) return begun.replay;
    const ctx = await loadCtx(db, req.groupId);
    if (ctx.group.next_seq !== req.version) throw commandError('aborted', 'CONFLICT', 'The group changed, review again.');
    const member = ctx.access.find((a) => a.uid === req.targetUid);
    if (!member) throw commandError('not-found', 'INVALID_ARGUMENT', 'Not a member.');
    if (member.role === 'owner') {
      throw asOwner ? commandError('permission-denied', 'ROLE_FORBIDDEN', 'Owners cannot be removed.', { reason: 'OWNER_NOT_REMOVABLE' })
        : commandError('failed-precondition', 'OWNER_MUST_TRANSFER', 'Hand the group to someone else first.');
    }
    const pid = member.linked_participant_id;
    const balanceMinor = balanceOf(ctx, pid);
    if (!pid || balanceMinor === 0) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Nothing to resolve.', { reason: 'NOTHING_TO_RESOLVE' });
    const open = await db.prepare(`SELECT request_id FROM change_requests WHERE group_id = ? AND subject_id = ? AND kind = 'REMOVAL' AND status = 'pending'`)
      .bind(req.groupId, req.targetUid).first<{ request_id: string }>();
    if (open) throw commandError('failed-precondition', 'PENDING_REQUESTS', 'A request is already open.', { requestId: open.request_id });

    const livePids = new Set(ctx.participants.filter((p) => p.left_date == null).map((p) => p.participant_id));
    if (req.method === 'TRANSFER') {
      if (!req.recipientParticipantIds?.length || req.recipientParticipantIds.some((p) => p === pid || !livePids.has(p))) {
        throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Pick who takes this over.');
      }
    } else if (req.recipientParticipantIds) {
      throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Recipients are only for a transfer.');
    }
    const { entries, remainderId } = resolutionEntries(req.method, pid, ctx.people, req.recipientParticipantIds, req.remainderParticipantId);
    if (entries.length === 0) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Nothing to resolve.', { reason: 'NOTHING_TO_RESOLVE' });

    // Who is affected must agree: the leaver and the other side, or for a write-off only the person forgiving.
    const parties = new Set(req.method === 'WRITE_OFF' ? entries.map((e) => e.to) : [pid, ...entries.flatMap((e) => [e.from, e.to])]);
    let voters = await votersForParticipants(db, req.groupId, parties, null);
    const ownerUids = ctx.access.filter((x) => x.role === 'owner').map((x) => x.uid);
    // The owner must not decide a case they benefit from alone: taking a transfer over, or being the debtor a leaver
    // forgives. Then every member decides with them.
    const ownerPids = new Set(ctx.participants.filter((p) => p.claimed_by_uid && ownerUids.includes(p.claimed_by_uid)).map((p) => p.participant_id));
    const benefits = req.method === 'TRANSFER' ? entries.some((e) => ownerPids.has(e.from === pid ? e.to : e.from))
      : req.method === 'WRITE_OFF' && entries.some((e) => ownerPids.has(e.from));
    if (benefits) voters = ctx.access.map((x) => x.uid).sort();
    voters = [...new Set([...voters, uid])].sort();
    const id = crypto.randomUUID();
    const names = Object.fromEntries([...parties].map((p) => [p, nameOf(ctx, p)]));
    const payload: Payload = {
      mode: asOwner ? 'remove' : 'leave', method: req.method, targetUid: req.targetUid, participantId: pid, balanceMinor, entries,
      ...(remainderId && { remainderParticipantId: remainderId }), currencyCode: ctx.group.currency_code, names, threshold: 'all',
    };
    const created: NewRequest = { id, kind: 'REMOVAL', subjectId: req.targetUid, requestedBy: uid, payload, voters, now };
    await db.batch([...createRequestStmts(db, req.groupId, created), recordOperation(db, op, begun.requestHash, { revision: 1, doc: id }, now)]);
    return { revision: 1, doc: id };
  });
  return afterCreate(env, stored.doc, uid, now, defer);
}

export async function afterCreate(env: Env, requestId: string, requester: string, now: number, defer?: Defer) {
  const db = env.DB;
  const row = (await getRequest(db, requestId))!;
  const others = (await getVotes(db, requestId)).filter((v) => v.uid !== requester && v.vote == null).map((v) => v.uid);
  await notify(env, row.group_id, others, 'created', now, defer);
  await finalizeIfReady(env, requestId, now, defer);
  return viewOf(db, requestId);
}

// Abort the whole batch if a vote was already cast, so the retry sees the winning vote before it
// records an audit, closes the request, or sends a notification.
const uncastVotesGuard = (db: D1Database, requestId: string, uids: string[]) =>
  db.prepare(`UPDATE change_requests SET reminders = CASE WHEN status = 'pending' AND (
      SELECT COUNT(*) FROM change_request_votes WHERE request_id = ?1 AND vote IS NULL
        AND uid IN (SELECT value FROM json_each(?2))
    ) = ?3 THEN reminders ELSE NULL END WHERE request_id = ?1`).bind(requestId, JSON.stringify(uids), uids.length);

export async function respondToRequest(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer) {
  const db = env.DB;
  const req = parse(parseRespond, data);
  const first = await getRequest(db, req.requestId);
  if (!first) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  const groupId = first.group_id;
  await requireAccess(db, uid, groupId, READ);
  const op = { groupId, operationId: req.operationId, uid, type: 'respondToRequest', request: req };
  const outcome = await withRetry(async () => {
    const me = await requireAccess(db, uid, groupId, READ);
    const begun = await beginOperation<Versioned<{ requestId: string }>>(db, op);
    if ('replay' in begun) return { requestId: begun.replay.doc.requestId, done: true };
    const row = (await getRequest(db, req.requestId))!;
    const mine = (await getVotes(db, req.requestId)).find((v) => v.uid === uid);
    if (!mine) throw commandError('permission-denied', 'NOT_ELIGIBLE', 'This is not yours to answer.', { reason: 'NOT_YOURS_TO_ANSWER' });
    const record = recordOperation(db, op, begun.requestHash, { revision: 1, doc: { requestId: req.requestId } }, now);
    if (mine.vote != null && row.status === 'pending') {
      await record.run();
      return { requestId: req.requestId, done: false };
    }
    if (row.status !== 'pending') throw commandError('failed-precondition', 'REQUEST_CLOSED', 'This request is closed.');
    if (row.expires_at <= now) {
      await db.batch(closeStmts(db, req.requestId, 'expired', now));
      throw commandError('failed-precondition', 'REQUEST_CLOSED', 'This request expired.');
    }
    const vote = db.prepare('UPDATE change_request_votes SET vote = ?, voted_at = ? WHERE request_id = ? AND uid = ? AND vote IS NULL')
      .bind(req.approve ? 'approve' : 'reject', now, req.requestId, uid);
    const audit = auditStmt(db, { groupId, type: req.approve ? 'REQUEST_VOTE_APPROVE' : 'REQUEST_REJECTED', actorUid: uid, at: now, subjectId: req.requestId });
    await db.batch([accessGuard(db, groupId, uid, me.revision), uncastVotesGuard(db, req.requestId, [uid]), vote,
      ...(req.approve ? [] : closeStmts(db, req.requestId, 'rejected', now)), audit, record]);
    return { requestId: req.requestId, done: false, rejected: !req.approve };
  });
  if ('rejected' in outcome && outcome.rejected) {
    const votes = await getVotes(db, req.requestId);
    await notify(env, groupId, [...new Set([first.requested_by, ...votes.map((v) => v.uid)])].filter((u) => u !== uid), 'rejected', now, defer);
  } else if (!outcome.done) {
    await finalizeIfReady(env, req.requestId, now, defer);
  }
  return viewOf(db, req.requestId);
}

export async function cancelRequest(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseCancel, data);
  const row = await getRequest(db, req.requestId);
  if (!row) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  const me = await requireAccess(db, uid, row.group_id, READ);
  if (row.requested_by !== uid && me.role !== 'owner') throw commandError('permission-denied', 'NOT_ELIGIBLE', 'Only who asked can cancel.', { reason: 'ONLY_REQUESTER_CANCELS' });
  if (row.status === 'pending') {
    await db.batch([accessGuard(db, row.group_id, uid, me.revision), ...closeStmts(db, req.requestId, 'cancelled', now),
      auditStmt(db, { groupId: row.group_id, type: 'REQUEST_CANCELLED', actorUid: uid, at: now, subjectId: req.requestId })]);
  } else if (row.status !== 'cancelled') {
    throw commandError('failed-precondition', 'REQUEST_CLOSED', 'This request is closed.');
  }
  return viewOf(db, req.requestId);
}

// A group owner confirms a payment for a receiver who hasn't answered: once the receiver has had OWNER_CONFIRM_AFTER_MS
// (the first reminder), so an unresponsive receiver can't hold a real payment hostage. Never by the payer (whoever filed it
// or whoever is the sender), never in place of the owner's own vote, and the receiver is told and the audit names both.
export async function confirmPaymentAsOwner(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer) {
  const db = env.DB;
  const req = parse(parseCancel, data);
  const first = await getRequest(db, req.requestId);
  if (!first) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
  const groupId = first.group_id;
  const op = { groupId, operationId: req.operationId, uid, type: 'confirmPaymentAsOwner', request: req };
  const outcome = await withRetry(async () => {
    const me = await requireAccess(db, uid, groupId, READ);
    if (me.role !== 'owner') throw commandError('permission-denied', 'NOT_ELIGIBLE', 'Only a group owner can confirm for someone else.', { reason: 'OWNER_CONFIRMS_FOR_OTHERS' });
    const begun = await beginOperation<Versioned<{ requestId: string }>>(db, op);
    if ('replay' in begun) return { waiting: [] as string[], done: true };
    const row = (await getRequest(db, req.requestId))!;
    const payload = JSON.parse(row.payload_json) as Payload;
    const expense = payload.expense as { categoryId?: string; explicitParticipantIds?: string[]; payerParticipantId?: string } | undefined;
    if ((row.kind as FiledKind) !== 'EXPENSE_CREATE' || !expense?.categoryId || !isRepayment(expense as { categoryId: string })) {
      throw commandError('failed-precondition', 'NOT_ELIGIBLE', 'Only a payment can be confirmed for someone else.', { reason: 'ONLY_PAYMENTS_FOR_OTHERS' });
    }
    const payer = await db.prepare('SELECT claimed_by_uid FROM participants WHERE group_id = ? AND participant_id = ?')
      .bind(groupId, expense.payerParticipantId ?? '').first<{ claimed_by_uid: string | null }>();
    if (row.requested_by === uid || payer?.claimed_by_uid === uid) {
      throw commandError('permission-denied', 'NOT_ELIGIBLE', "You can't confirm your own payment.", { reason: 'OWN_PAYMENT' });
    }
    const votes = await getVotes(db, req.requestId);
    if (votes.some((v) => v.uid === uid)) throw commandError('failed-precondition', 'NOT_ELIGIBLE', 'Answer this one yourself.', { reason: 'ANSWER_YOURSELF' });
    if (row.status !== 'pending') throw commandError('failed-precondition', 'REQUEST_CLOSED', 'This request is closed.');
    if (row.expires_at <= now) {
      await db.batch(closeStmts(db, req.requestId, 'expired', now));
      throw commandError('failed-precondition', 'REQUEST_CLOSED', 'This request expired.');
    }
    if (now - row.created_at < OWNER_CONFIRM_AFTER_MS) {
      throw commandError('failed-precondition', 'TOO_EARLY', 'The receiver still has time to answer.');
    }
    const waiting = votes.filter((v) => v.vote == null).map((v) => v.uid);
    const record = recordOperation(db, op, begun.requestHash, { revision: 1, doc: { requestId: req.requestId } }, now);
    if (waiting.length === 0) {
      await record.run();
      return { waiting, done: false };
    }
    await db.batch([accessGuard(db, groupId, uid, me.revision), uncastVotesGuard(db, req.requestId, waiting),
      ...waiting.map((u) => db.prepare('UPDATE change_request_votes SET vote = ?, voted_at = ? WHERE request_id = ? AND uid = ? AND vote IS NULL')
        .bind('approve', now, req.requestId, u)),
      auditStmt(db, { groupId, type: 'REQUEST_OWNER_CONFIRMED', actorUid: uid, at: now, subjectId: req.requestId, after: { onBehalfOf: waiting } }),
      record]);
    return { waiting, done: false };
  });
  if (!outcome.done) {
    if (outcome.waiting.length) await notify(env, groupId, outcome.waiting, 'confirmedByOwner', now, defer);
    await finalizeIfReady(env, req.requestId, now, defer);
  }
  return viewOf(db, req.requestId);
}

// Every open request plus up to 50 of the last month's closed ones. Every member can see them: no silent changes.
// Open requests are never cut by the limit: clients vote, cancel and finish held receipts from this list, and an open
// request can block other changes. The request sweep expires them, so this set stays small.
export async function listRequests(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseGroupOnly, data);
  await requireAccess(db, uid, req.groupId, READ);
  const [open, closed] = await db.batch<RequestRow>([
    db.prepare("SELECT * FROM change_requests WHERE group_id = ? AND status = 'pending'").bind(req.groupId),
    db.prepare(`SELECT * FROM change_requests WHERE group_id = ? AND status <> 'pending' AND resolved_at > ?
      ORDER BY created_at DESC LIMIT 50`).bind(req.groupId, now - 30 * 24 * 3600_000),
  ]);
  const results = [...open.results, ...closed.results].sort((a, b) => b.created_at - a.created_at);
  const votes = results.length
    ? (await db.prepare(`SELECT * FROM change_request_votes WHERE request_id IN (SELECT value FROM json_each(?))`)
        .bind(JSON.stringify(results.map((r) => r.request_id))).all<VoteRow>()).results
    : [];
  const group = await db.prepare('SELECT approval_required FROM groups WHERE group_id = ?').bind(req.groupId).first<{ approval_required: number }>();
  return {
    approvalRequired: group?.approval_required === 1,
    requests: results.map((r) => requestView(r, votes.filter((v) => v.request_id === r.request_id))),
  };
}

// ---------------------------------------------------------------- ownership

export async function transferOwnership(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer) {
  const db = env.DB;
  const req = parse(parseTransferOwnership, data);
  await requireAccess(db, uid, req.groupId, OWNER);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'transferOwnership', request: req };
  const stored = await withRetry(async () => {
    await requireAccess(db, uid, req.groupId, OWNER);
    const begun = await beginOperation<Versioned<string>>(db, op);
    if ('replay' in begun) return begun.replay;
    const ctx = await loadCtx(db, req.groupId);
    const succ = ctx.access.find((a) => a.uid === req.successorUid);
    if (!succ || succ.uid === uid) throw commandError('not-found', 'INVALID_ARGUMENT', 'Pick another member.', { reason: 'PICK_ANOTHER_MEMBER' });
    if (succ.role === 'owner') throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Already an owner.', { reason: 'ALREADY_OWNER' });
    const open = await db.prepare(`SELECT request_id FROM change_requests WHERE group_id = ? AND kind = 'OWNER_TRANSFER' AND requested_by = ? AND status = 'pending'`)
      .bind(req.groupId, uid).first<{ request_id: string }>();
    if (open) throw commandError('failed-precondition', 'PENDING_REQUESTS', 'A transfer is already waiting.', { reason: 'TRANSFER_WAITING', requestId: open.request_id });
    const id = crypto.randomUUID();
    const created: NewRequest = { id, kind: 'OWNER_TRANSFER', subjectId: succ.uid, requestedBy: uid, now, voters: [succ.uid],
      payload: { successorUid: succ.uid, successorName: ctx.participants.find((p) => p.claimed_by_uid === succ.uid)?.display_name ?? null, fromUid: uid, threshold: 'all' } };
    await db.batch([...createRequestStmts(db, req.groupId, created), recordOperation(db, op, begun.requestHash, { revision: 1, doc: id }, now)]);
    return { revision: 1, doc: id };
  });
  return afterCreate(env, stored.doc, uid, now, defer);
}

// When the owners were last around, on any credential: a phone refresh (devices) or a web session, either of which may
// belong to the same account. A group whose owners were never seen counts from the day it was created.
async function ownersLastActive(db: D1Database, ctx: Ctx): Promise<number> {
  const uids = JSON.stringify(ctx.access.filter((a) => a.role === 'owner').map((o) => o.uid));
  const row = await db.prepare(`SELECT
      (SELECT MAX(last_seen_at) FROM devices WHERE uid IN (SELECT value FROM json_each(?1))) AS device,
      (SELECT MAX(last_seen_at) FROM web_sessions WHERE uid IN (SELECT value FROM json_each(?1))) AS web`).bind(uids).first<{ device: number | null; web: number | null }>();
  return Math.max(row?.device ?? 0, row?.web ?? 0, ctx.group.created_at);
}
async function assertOwnersAbsent(db: D1Database, ctx: Ctx, now: number) {
  if (now - await ownersLastActive(db, ctx) < OWNER_INACTIVE_MS) throw commandError('failed-precondition', 'NOT_ELIGIBLE', 'The owner was active recently.', { reason: 'OWNER_ACTIVE_RECENTLY' });
}

// The owner has been silent for two weeks: the longest-standing member may ask the rest to make them an owner too.
export async function claimOwnership(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer) {
  const db = env.DB;
  const req = parse(parseLeaveGroup, data);
  await requireAccess(db, uid, req.groupId, ['owner', 'editor']);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'claimOwnership', request: req };
  const stored = await withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, ['owner', 'editor']);
    if (me.role === 'owner') throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Already an owner.', { reason: 'ALREADY_OWNER' });
    const begun = await beginOperation<Versioned<string>>(db, op);
    if ('replay' in begun) return begun.replay;
    const ctx = await loadCtx(db, req.groupId);
    // A group whose last owner deleted their account stays ownerless: the design leaves takeover rules for later.
    if (!ctx.access.some((a) => a.role === 'owner')) throw commandError('failed-precondition', 'GROUP_OWNERLESS', 'This group has no owner.');
    await assertOwnersAbsent(db, ctx, now);
    const senior = ctx.access.filter((a) => a.role === 'editor')[0];
    if (senior?.uid !== uid) throw commandError('permission-denied', 'NOT_ELIGIBLE', 'The longest-standing member goes first.', { reason: 'NOT_LONGEST_MEMBER' });
    const open = await db.prepare(`SELECT request_id FROM change_requests WHERE group_id = ? AND kind = 'OWNER_TAKEOVER' AND status = 'pending'`)
      .bind(req.groupId).first<{ request_id: string }>();
    if (open) throw commandError('failed-precondition', 'PENDING_REQUESTS', 'A request is already open.', { reason: 'TAKEOVER_WAITING', requestId: open.request_id });
    const voters = ctx.access.filter((a) => a.role !== 'owner').map((a) => a.uid).sort();
    const id = crypto.randomUUID();
    const created: NewRequest = { id, kind: 'OWNER_TAKEOVER', subjectId: uid, requestedBy: uid, now, voters,
      payload: { successorUid: uid, successorName: ctx.participants.find((p) => p.claimed_by_uid === uid)?.display_name ?? null, threshold: 'majority' } };
    await db.batch([...createRequestStmts(db, req.groupId, created), recordOperation(db, op, begun.requestHash, { revision: 1, doc: id }, now)]);
    return { revision: 1, doc: id };
  });
  return afterCreate(env, stored.doc, uid, now, defer);
}

// Owner-only; idempotent by nature.
export async function setApprovalRequired(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseSetApprovalRequired, data);
  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, OWNER);
    // Read the change seq with the policy and assert it in the batch (same token as ledger and membership writes): an edit that
    // read the old policy collides on `changes (group_id, seq)` and re-runs under the new one. The group row is published too.
    const g = await db.prepare('SELECT approval_required, next_seq, revision FROM groups WHERE group_id = ?').bind(req.groupId)
      .first<{ approval_required: number; next_seq: number; revision: number }>();
    if (g && (g.approval_required === 1) !== req.enabled) {
      await db.batch([accessGuard(db, req.groupId, uid, me.revision),
        db.prepare('UPDATE groups SET approval_required = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE group_id = ?')
          .bind(req.enabled ? 1 : 0, now, uid, req.groupId),
        ...changeStmts(db, req.groupId, g.next_seq, [{ entityType: 'group', entityId: req.groupId, revision: g.revision + 1 }]),
        auditStmt(db, { groupId: req.groupId, type: 'APPROVAL_REQUIRED_SET', actorUid: uid, at: now, after: { enabled: req.enabled } }, g.next_seq)]);
    }
    return { approvalRequired: req.enabled };
  });
}

// Owner-only. The same name (after trimming) is a successful no-op: no revision, audit or push.
export async function renameGroup(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer) {
  const db = env.DB;
  const req = parse(parseRenameGroup, data);
  const renamed = await withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, OWNER);
    const g = await db.prepare('SELECT name, next_seq, revision FROM groups WHERE group_id = ?').bind(req.groupId)
      .first<{ name: string; next_seq: number; revision: number }>();
    if (!g || g.name.trim() === req.name) return null;
    await db.batch([accessGuard(db, req.groupId, uid, me.revision),
      db.prepare('UPDATE groups SET name = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE group_id = ?').bind(req.name, now, uid, req.groupId),
      ...changeStmts(db, req.groupId, g.next_seq, [{ entityType: 'group', entityId: req.groupId, revision: g.revision + 1 }]),
      auditStmt(db, { groupId: req.groupId, type: 'GROUP_RENAMED', actorUid: uid, at: now, subjectId: req.groupId,
        before: { name: g.name }, after: { name: req.name } }, g.next_seq)]);
    return { from: g.name };
  });
  if (renamed) {
    // The one push that names things (docs/IDENTITY_ISOLATION_DESIGN.md, push privacy): old and new title, live members only.
    const task = (async () => {
      const short = (s: string) => { const c = Array.from(s); return c.length > 40 ? `${c.slice(0, 39).join('')}…` : s; };
      await sendPush(env, await memberTokens(env, req.groupId, uid), { body: `"${short(renamed.from.trim())}" is now "${short(req.name)}"`, kind: 'renamed', groupId: req.groupId, topic: 'renamed' }, now);
    })().catch((e) => log('rename-push-failed', { name: errorName(e) }));
    if (defer) defer(task); else await task;
  }
  return { name: req.name };
}

// Owner-only. What the group is for, shown to every member; null removes it. The same text (after clean-up) is a
// successful no-op. No push: unlike a rename it doesn't change how anyone finds the group; history records it.
export async function setGroupDescription(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseSetGroupDescription, data);
  await withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, OWNER);
    const g = await db.prepare('SELECT description, next_seq, revision FROM groups WHERE group_id = ?').bind(req.groupId)
      .first<{ description: string | null; next_seq: number; revision: number }>();
    if (!g || (g.description ?? null) === req.description) return;
    await db.batch([accessGuard(db, req.groupId, uid, me.revision),
      db.prepare('UPDATE groups SET description = ?, revision = revision + 1, updated_at = ?, updated_by = ? WHERE group_id = ?')
        .bind(req.description, now, uid, req.groupId),
      ...changeStmts(db, req.groupId, g.next_seq, [{ entityType: 'group', entityId: req.groupId, revision: g.revision + 1 }]),
      auditStmt(db, { groupId: req.groupId, type: 'GROUP_DESCRIPTION_CHANGED', actorUid: uid, at: now, subjectId: req.groupId,
        before: { description: g.description }, after: { description: req.description } }, g.next_seq)]);
  });
  return { description: req.description };
}

// ---------------------------------------------------------------- expense approval

export async function requestExpenseChange(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer) {
  const db = env.DB;
  const req = parse(parseRequestExpenseChange, data);
  if (req.expense) assertShapeAccepted(env, req.expense);
  await requireAccess(db, uid, req.groupId, ['owner', 'editor']);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'requestExpenseChange', request: req };
  const stored = await withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, ['owner', 'editor']);
    const begun = await beginOperation<Versioned<string>>(db, op);
    if ('replay' in begun) return { id: begun.replay.doc, created: false };
    const row = await db.prepare('SELECT doc_json FROM expenses WHERE group_id = ? AND expense_id = ?').bind(req.groupId, req.expenseId).first<{ doc_json: string }>();
    if (!row) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown expense.');
    const cur = JSON.parse(row.doc_json) as ExpenseDoc;
    if (cur.deletedAt != null) throw commandError('failed-precondition', 'EXPENSE_DELETED', 'Expense was deleted.');
    if (cur.revision !== req.expectedRevision) throw commandError('aborted', 'CONFLICT', 'Expense changed.', { server: { revision: cur.revision, doc: cur } });
    const open = await pendingSubjectRequest(db, req.groupId, req.expenseId, 'expense-edit');
    if (open) throw commandError('failed-precondition', 'PENDING_REQUESTS', 'A request is already open.', { reason: 'CHANGE_ALREADY_REQUESTED', requestId: open.request_id });
    const next = req.expense ? buildDoc(req.groupId, req.expense, { createdByUid: cur.createdByUid, createdAt: cur.createdAt as number },
      { operationId: req.operationId, revision: cur.revision + 1, at: now, uid }) : null;
    // The same policy as direct writes (RECEIVER_LEFT included), so a request is no way around it; a request asks everyone affected.
    const { voters } = await decide(db, { groupId: req.groupId, action: req.kind === 'delete' ? 'delete' : 'update', cur, next, actorUid: uid, now }, 'request');
    const bound = await expenseBinding(db, req.groupId, next ? [cur, next] : [cur]);
    const id = crypto.randomUUID();
    // Nobody else is affected: no one to ask, so the change is made now by the same path.
    const created: NewRequest = { id, kind: req.kind === 'delete' ? 'EXPENSE_DELETE' : 'EXPENSE_UPDATE', subjectId: req.expenseId, requestedBy: uid, now,
      voters: [...new Set([...voters, uid])].sort(),
      payload: { operationId: req.operationId, expenseId: req.expenseId, expectedRevision: req.expectedRevision, ...(req.expense && { expense: req.expense }),
        summary: { description: cur.description, amountMinor: cur.convertedGroupAmountMinor, expenseDate: cur.expenseDate }, review: await expenseReview(db, req.groupId, cur, next), bound, threshold: 'all' } };
    await db.batch([accessGuard(db, req.groupId, uid, me.revision),
      ...createRequestStmts(db, req.groupId, created), recordOperation(db, op, begun.requestHash, { revision: 1, doc: id }, now)]);
    return { id, created: true };
  });
  if (stored.created) return afterCreate(env, stored.id, uid, now, defer);
  await finalizeIfReady(env, stored.id, now, defer);
  return viewOf(db, stored.id);
}

// A join-date, joining-policy or retroactive-addition change that alters saved automatic splits, in a group that asks
// everyone affected first. Applied by finalizeIfReady through the same commands, which re-check `bound` in their write.
export async function requestParticipantChange(env: Env, uid: string, data: unknown, now: number, _ip = '', _origin = '', defer?: Defer) {
  const db = env.DB;
  const req = parse(parseRequestParticipantChange, data);
  await requireAccess(db, uid, req.groupId, ['owner', 'editor']);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'requestParticipantChange', request: req };
  const stored = await withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, ['owner', 'editor']);
    const begun = await beginOperation<Versioned<string>>(db, op);
    if ('replay' in begun) return { id: begun.replay.doc, created: false };
    const preview = await previewParticipantChange(db, req.groupId, req.kind, req.participant, uid, now);
    const open = await pendingSubjectRequest(db, req.groupId, preview.pid, 'PARTICIPANT_CHANGE');
    if (open) throw commandError('failed-precondition', 'PENDING_REQUESTS', 'A request is already open.', { reason: 'CHANGE_ALREADY_REQUESTED', requestId: open.request_id });
    const id = crypto.randomUUID();
    const created: NewRequest = { id, kind: 'PARTICIPANT_CHANGE', subjectId: preview.pid, requestedBy: uid, now,
      voters: [...new Set([...preview.impact.voters, uid])].sort(),
      payload: { operationId: req.operationId, op: req.kind, participant: req.participant, summary: { description: preview.name, changed: preview.impact.changed }, review: preview.impact.review, bound: preview.impact.binding, threshold: 'all' } };
    await db.batch([accessGuard(db, req.groupId, uid, me.revision),
      ...createRequestStmts(db, req.groupId, created), recordOperation(db, op, begun.requestHash, { revision: 1, doc: id }, now)]);
    return { id, created: true };
  });
  if (stored.created) return afterCreate(env, stored.id, uid, now, defer);
  await finalizeIfReady(env, stored.id, now, defer);
  return viewOf(db, stored.id);
}

// ---------------------------------------------------------------- scheduled housekeeping

// Expires stale requests (status quo wins), finishes any that were approved but never applied (two voters racing),
// and nudges the people still to answer at day 2 and day 5.
export async function sweepRequests(env: Env, now: number): Promise<Record<string, number>> {
  const db = env.DB;
  const expired = (await db.prepare(`SELECT request_id, group_id, requested_by FROM change_requests WHERE status = 'pending' AND expires_at <= ?`)
    .bind(now).all<{ request_id: string; group_id: string; requested_by: string }>()).results;
  for (const r of expired) {
    await db.batch([...closeStmts(db, r.request_id, 'expired', now),
      auditStmt(db, { groupId: r.group_id, type: 'REQUEST_EXPIRED', actorUid: r.requested_by, at: now, subjectId: r.request_id })]).catch(() => {});
    await notify(env, r.group_id, [r.requested_by], 'expired', now);
  }
  const ready = (await db.prepare(`SELECT r.request_id FROM change_requests r WHERE r.status = 'pending' AND NOT EXISTS (
      SELECT 1 FROM change_request_votes v WHERE v.request_id = r.request_id AND v.vote IS NULL) LIMIT 50`).all<{ request_id: string }>()).results;
  for (const r of ready) await finalizeIfReady(env, r.request_id, now).catch((e) => log('finalize-failed', { name: errorName(e) }));
  let reminded = 0;
  for (const [step, after] of REMINDER_AFTER_MS.entries()) {
    const due = (await db.prepare(`SELECT request_id, group_id FROM change_requests WHERE status = 'pending' AND reminders = ? AND created_at <= ?`)
      .bind(step, now - after).all<{ request_id: string; group_id: string }>()).results;
    for (const r of due) {
      const waiting = (await getVotes(db, r.request_id)).filter((v) => v.vote == null).map((v) => v.uid);
      await db.prepare('UPDATE change_requests SET reminders = ? WHERE request_id = ? AND reminders = ?').bind(step + 1, r.request_id, step).run();
      await notify(env, r.group_id, waiting, 'reminder', now);
      reminded++;
    }
  }
  return { expired: expired.length, finalized: ready.length, reminded };
}

// ---------------------------------------------------------------- account deletion

// Deleting `uid` would leave other members in a group with no owner.
function strandsOthers(ctx: Ctx, uid: string): boolean {
  const self = ctx.access.find((a) => a.uid === uid);
  return self?.role === 'owner' && !ctx.access.some((a) => a.role === 'owner' && a.uid !== uid) && ctx.access.some((a) => a.uid !== uid);
}
const ownerlessUnconfirmed = (groups: { groupId: string; name: string }[]) => commandError('failed-precondition', 'OWNERLESS_CONFIRMATION_REQUIRED',
  'Hand these groups to someone else first, or confirm they go on with no owner.', { groups });

// A person who left a group earlier keeps their name on its roster (leaving only unlinks them). Deleting the account
// erases it too, so "Former member" holds in every group they were ever in, not just the current ones.
const FORMER_MEMBER = 'Former member';
function earlierNames(db: D1Database, ctx: Ctx, uid: string, now: number) {
  const rows = ctx.participants.filter((p) => p.last_claimed_by_uid === uid && p.claimed_by_uid == null && p.display_name !== FORMER_MEMBER);
  return {
    stmts: rows.map((p) => guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', p.revision, p.revision + 1,
      [p.group_id, p.participant_id], 'display_name = ?, updated_at = ?, updated_by = ?', [FORMER_MEMBER, now, uid])),
    refs: rows.map((p): ChangeRef => ({ entityType: 'participant', entityId: p.participant_id, revision: p.revision + 1 })),
  };
}

// Saved approval requests snapshot names for their reviewers: `names` / `review.names` (participant id -> name), a payment's
// `senderName` / `receiverName`, an ownership request's `successorName`, and a participant change's subject name. Deleting
// the account rewrites exactly those, matched by participant or account id, to "Former member". Amounts, effects, bindings,
// statuses and votes stay; free text such as an expense description is never searched for the name.
function redactPayload(r: Pick<RequestRow, 'kind' | 'subject_id'>, p: Payload, pids: Set<string>, uid: string): boolean {
  let changed = false;
  const set = (o: unknown, k: string) => {
    const rec = o as Record<string, unknown> | null | undefined;
    if (rec && typeof rec === 'object' && typeof rec[k] === 'string' && rec[k] !== FORMER_MEMBER) { rec[k] = FORMER_MEMBER; changed = true; }
  };
  const review = p.review as { names?: unknown; payment?: Record<string, unknown> } | undefined;
  for (const pid of pids) { set(p.names, pid); set(review?.names, pid); }
  const pay = review?.payment;
  if (pay && pids.has(pay.senderParticipantId as string)) set(pay, 'senderName');
  if (pay && pids.has(pay.receiverParticipantId as string)) set(pay, 'receiverName');
  if (p.successorUid === uid) set(p, 'successorName');
  if (r.kind === 'PARTICIPANT_CHANGE' && r.subject_id != null && pids.has(r.subject_id)) { set(p.summary, 'description'); set(p.participant, 'displayName'); }
  return changed;
}
async function redactedRequests(db: D1Database, groupId: string, pids: Set<string>, uid: string) {
  const rows = (await db.prepare('SELECT request_id, kind, subject_id, payload_json FROM change_requests WHERE group_id = ?').bind(groupId)
    .all<Pick<RequestRow, 'request_id' | 'kind' | 'subject_id' | 'payload_json'>>()).results;
  const stmts: D1PreparedStatement[] = [];
  for (const r of rows) {
    const p = JSON.parse(r.payload_json) as Payload;
    if (redactPayload(r, p, pids, uid)) stmts.push(db.prepare('UPDATE change_requests SET payload_json = ? WHERE request_id = ?').bind(JSON.stringify(p), r.request_id));
  }
  // Commit guard: a request filed after the read above may hold the old name, so it trips NOT NULL and the batch is retried.
  stmts.push(db.prepare('UPDATE change_requests SET payload_json = NULL WHERE group_id = ? AND request_id NOT IN (SELECT value FROM json_each(?))')
    .bind(groupId, JSON.stringify(rows.map((r) => r.request_id))));
  return stmts;
}

// Operation results are kept for idempotent replay; a participant result (add, rename, create group) holds a participant
// doc with the person's name. Rewrite `displayName` on any doc whose `participantId` is one of theirs; nothing else changes.
function redactResult(v: unknown, pids: Set<string>): boolean {
  if (!v || typeof v !== 'object') return false;
  if (Array.isArray(v)) return v.map((x) => redactResult(x, pids)).some(Boolean);
  const rec = v as Record<string, unknown>;
  let changed = false;
  if (typeof rec.participantId === 'string' && pids.has(rec.participantId) && typeof rec.displayName === 'string' && rec.displayName !== FORMER_MEMBER) {
    rec.displayName = FORMER_MEMBER; changed = true;
  }
  for (const x of Object.values(rec)) if (redactResult(x, pids)) changed = true;
  return changed;
}
async function redactedOperations(db: D1Database, groupId: string, pids: Set<string>) {
  if (!pids.size) return [];
  const rows = (await db.prepare(`SELECT operation_id, result_json FROM operations WHERE group_id = ? AND result_json LIKE '%"displayName"%'`).bind(groupId)
    .all<{ operation_id: string; result_json: string }>()).results;
  return rows.flatMap((r) => {
    const v = JSON.parse(r.result_json) as unknown;
    return redactResult(v, pids)
      ? [db.prepare('UPDATE operations SET result_json = ? WHERE group_id = ? AND operation_id = ?').bind(JSON.stringify(v), groupId, r.operation_id)]
      : [];
  });
}

// Store requirement: the user can erase their account. Groups keep their history, with this person shown as a former
// member; identity, sessions, devices, push tokens and recovery codes are purged. Balances must be zero everywhere.
export async function deleteAccount(env: Env, uid: string, data: unknown, now: number) {
  const db = env.DB;
  const req = parse(parseDeleteAccount, data);
  const confirmed = new Set(req.ownerlessGroupIds);
  const mine = (await db.prepare('SELECT * FROM access WHERE uid = ? AND revoked_at IS NULL').bind(uid).all<AccessRow>()).results;
  const unconfirmed: { groupId: string; name: string }[] = [];
  // Every group with money still open, so the user knows where to settle (their own groups' names, nobody else's).
  const unsettled: { groupId: string; name: string }[] = [];
  let firstBalance = 0;
  for (const m of mine) {
    const ctx = await loadCtx(db, m.group_id);
    const balanceMinor = balanceOf(ctx, m.linked_participant_id);
    if (balanceMinor !== 0) {
      unsettled.push({ groupId: m.group_id, name: ctx.group.name });
      firstBalance ||= balanceMinor;
      continue;
    }
    if (strandsOthers(ctx, uid) && !confirmed.has(m.group_id)) unconfirmed.push({ groupId: m.group_id, name: ctx.group.name });
  }
  if (unsettled.length) {
    throw commandError('failed-precondition', 'BALANCE_NOT_ZERO', 'Settle your balance in every group first.', { balanceMinor: firstBalance, groups: unsettled });
  }
  if (unconfirmed.length) throw ownerlessUnconfirmed(unconfirmed);
  // One atomic batch for every group plus the purge: a failure or a lost race leaves the user in every group and signed in,
  // and the whole thing is retried against fresh state.
  await withRetry(async () => {
    const stmts: D1PreparedStatement[] = [];
    // Re-read memberships on every attempt: a group joined or created since the pre-check above must be left too.
    const current = (await db.prepare('SELECT * FROM access WHERE uid = ? AND revoked_at IS NULL').bind(uid).all<AccessRow>()).results;
    for (const member of current) {
      const fresh = await loadCtx(db, member.group_id);
      const self = fresh.access.find((a) => a.uid === uid);
      if (!self || self.revoked_at != null) continue;
      if (balanceOf(fresh, self.linked_participant_id) !== 0) throw commandError('failed-precondition', 'BALANCE_NOT_ZERO', 'Settle your balance first.');
      // Nobody is promoted (identity design, ownership succession): the group goes on with no owner, as the user confirmed.
      // Guard the other owners' rows so an owner leaving at the same moment can't make this an unconfirmed ownerless group.
      const extra: D1PreparedStatement[] = [];
      if (strandsOthers(fresh, uid)) {
        if (!confirmed.has(member.group_id)) throw ownerlessUnconfirmed([{ groupId: member.group_id, name: fresh.group.name }]);
        extra.push(auditStmt(db, { groupId: member.group_id, type: 'GROUP_OWNERLESS', actorUid: uid, at: now, before: { owner: uid } }));
      } else if (self.role === 'owner') {
        for (const o of fresh.access.filter((a) => a.role === 'owner' && a.uid !== uid)) extra.push(accessGuard(db, member.group_id, o.uid, o.revision));
      }
      const dep = await departure(env, fresh, self, { by: uid, mode: 'delete', now }, null);
      const earlier = earlierNames(db, fresh, uid, now);
      stmts.push(...extra, ...dep.stmts, ...earlier.stmts, ...finish(db, fresh.group, [...dep.refs, ...earlier.refs]));
    }
    // Groups the user had already left still hold their name.
    const stillNamed = (await db.prepare(`SELECT DISTINCT group_id FROM participants WHERE last_claimed_by_uid = ? AND claimed_by_uid IS NULL AND display_name != ?`)
      .bind(uid, FORMER_MEMBER).all<{ group_id: string }>()).results.filter((r) => !current.some((m) => m.group_id === r.group_id));
    for (const { group_id } of stillNamed) {
      const fresh = await loadCtx(db, group_id);
      const earlier = earlierNames(db, fresh, uid, now);
      stmts.push(...earlier.stmts, ...finish(db, fresh.group, earlier.refs));
    }
    // Every group where this account ever held a participant: their name may sit in that group's saved requests.
    const held = (await db.prepare('SELECT group_id, participant_id FROM participants WHERE claimed_by_uid = ?1 OR last_claimed_by_uid = ?1').bind(uid)
      .all<{ group_id: string; participant_id: string }>()).results;
    const pidsByGroup = new Map<string, Set<string>>();
    for (const h of held) pidsByGroup.set(h.group_id, (pidsByGroup.get(h.group_id) ?? new Set()).add(h.participant_id));
    for (const m of current) if (!pidsByGroup.has(m.group_id)) pidsByGroup.set(m.group_id, new Set());
    for (const [groupId, pids] of pidsByGroup) stmts.push(...await redactedRequests(db, groupId, pids, uid), ...await redactedOperations(db, groupId, pids));
    await db.batch([
      ...stmts,
      // Renames are logged with the old and new name; for this person those are the name being erased.
      db.prepare(`UPDATE audit SET before_json = NULL, after_json = NULL WHERE type = 'PARTICIPANT_RENAMED' AND EXISTS (
          SELECT 1 FROM participants p WHERE p.group_id = audit.group_id AND p.participant_id = audit.subject_id
            AND (p.last_claimed_by_uid = ?1 OR p.claimed_by_uid = ?1))`).bind(uid),
      db.prepare('DELETE FROM auth_flows WHERE uid = ?').bind(uid),
      // Commit guard: any membership still active after the departures above (one that appeared after the read) trips the
      // NOT NULL on revision, aborting the whole batch so withRetry sees it and starts over with fresh state.
      db.prepare('UPDATE access SET revision = NULL WHERE uid = ? AND revoked_at IS NULL').bind(uid),
      db.prepare('DELETE FROM push_tokens WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM settlement_requests WHERE requester_uid = ? OR recipient_uid = ?').bind(uid, uid),
      db.prepare('DELETE FROM web_sessions WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM native_sessions WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM web_identities WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM link_codes WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM recovery_codes WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM change_request_votes WHERE uid = ? AND vote IS NULL').bind(uid),
      db.prepare('DELETE FROM profiles WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM notification_prefs WHERE uid = ?').bind(uid),
      db.prepare('DELETE FROM devices WHERE uid = ?').bind(uid),
    ]);
  });
  return { deleted: true };
}
