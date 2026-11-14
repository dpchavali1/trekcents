// In-app settlement requests (spec 11.2). Informational rows: they never touch expenses, balances or the change feed (so old
// clients cannot misread them), and acting on one means the recipient records a repayment themselves. Off unless FEATURES_ON
// names `settlementRequests`. The push is generic text only (no names, no amounts), like every other push here.
import { MAX_OPEN_REQUESTS_PER_GROUP, parseCreateSettlementRequest, parseDismissSettlementRequest, parseListSettlementRequests,
  type SettlementRequestList, type SettlementRequestStatus, type SettlementRequestView } from '../../src/domain/settlementRequestCommands';
import { maxMinor } from '../../src/domain/money';
import { READ, WRITE, accessGuard, requireAccess } from './access';
import { auditStmt, beginOperation, consumeRate, guardedBump, parse, recordOperation, withRetry, type Versioned } from './command';
import { serverAccepts } from './config';
import type { Env } from './env';
import { commandError } from './errors';
import { errorName, log } from './log';
import { sendPush, uidTokens } from './push';

const invalid = (field: string) => commandError('invalid-argument', 'INVALID_ARGUMENT', `Invalid ${field}`);
const gate = (env: Env) => { if (!serverAccepts(env, 'settlementRequests')) throw invalid('settlementRequests'); };
const RATE = { name: 'settlementRequest', limit: 30, windowMs: 24 * 3600_000 } as const;

interface Row {
  group_id: string; request_id: string; from_participant_id: string; to_participant_id: string; requester_uid: string;
  recipient_uid: string; currency_code: string; amount_minor: number; status: SettlementRequestStatus; created_at: number;
}
const view = (r: Row): SettlementRequestView => ({
  requestId: r.request_id, groupId: r.group_id, fromParticipantId: r.from_participant_id, toParticipantId: r.to_participant_id,
  amountMinor: r.amount_minor, currencyCode: r.currency_code, status: r.status, createdAt: r.created_at,
});

export async function createSettlementRequest(env: Env, uid: string, data: unknown, now: number, _ip?: string, _origin?: string, defer?: (p: Promise<unknown>) => void): Promise<Versioned<SettlementRequestView>> {
  const db = env.DB;
  const req = parse(parseCreateSettlementRequest, data);
  gate(env);
  await requireAccess(db, uid, req.groupId, WRITE);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'createSettlementRequest', request: req };

  const result = await withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const begun = await beginOperation<Versioned<SettlementRequestView>>(db, op);
    if ('replay' in begun) return { out: begun.replay, fresh: false, recipient: '' };
    // Only the person being owed can ask, so nobody can send a request in someone else's name.
    if (me.linkedParticipantId !== req.toParticipantId) throw commandError('permission-denied', 'ROLE_FORBIDDEN', 'You can only request your own payment.', { reason: 'OWN_PAYMENT_REQUEST_ONLY' });
    const g = await db.prepare('SELECT currency_code, currency_exponent FROM groups WHERE group_id = ?').bind(req.groupId)
      .first<{ currency_code: string; currency_exponent: number }>();
    if (!g) throw commandError('permission-denied', 'ACCESS_DENIED', 'No access.');
    if (g.currency_code !== req.currencyCode) throw invalid('currencyCode');
    if (req.amountMinor > maxMinor(g.currency_exponent)) throw invalid('amountMinor');
    const debtor = await db.prepare(
      `SELECT p.claimed_by_uid AS uid, p.revision AS participant_revision, a.revision AS access_revision FROM participants p JOIN access a ON a.group_id = p.group_id AND a.uid = p.claimed_by_uid
       WHERE p.group_id = ? AND p.participant_id = ? AND p.is_active = 1 AND a.revoked_at IS NULL AND a.linked_participant_id = p.participant_id`)
      .bind(req.groupId, req.fromParticipantId).first<{ uid: string; participant_revision: number; access_revision: number }>();
    if (!debtor) throw commandError('failed-precondition', 'NO_RECIPIENT', 'That person is not using MoniSplit on their own phone.');
    const open = await db.prepare("SELECT COUNT(*) AS n FROM settlement_requests WHERE group_id = ? AND status = 'OPEN'").bind(req.groupId).first<{ n: number }>();
    if ((open?.n ?? 0) >= MAX_OPEN_REQUESTS_PER_GROUP) throw commandError('resource-exhausted', 'LIMIT_REACHED', 'Too many open requests.', { reason: 'OPEN_PAYMENT_REQUEST_LIMIT' });
    await consumeRate(db, RATE, uid, now);

    const row: Row = {
      group_id: req.groupId, request_id: req.operationId, from_participant_id: req.fromParticipantId, to_participant_id: req.toParticipantId,
      requester_uid: uid, recipient_uid: debtor.uid, currency_code: req.currencyCode, amount_minor: req.amountMinor, status: 'OPEN', created_at: now,
    };
    const out: Versioned<SettlementRequestView> = { revision: 1, doc: view(row) };
    // The debtor's link and the open count were read above; the batch re-checks both, so an unlink, relink or takeover in
    // between (access or participant revision moves) or concurrent creates past the cap abort it and the retry answers.
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      accessGuard(db, req.groupId, debtor.uid, debtor.access_revision),
      guardedBump(db, 'participants', 'revision', 'group_id = ? AND participant_id = ?', debtor.participant_revision, debtor.participant_revision, [req.groupId, req.fromParticipantId]),
      db.prepare("UPDATE settlement_requests SET status = 'SUPERSEDED', updated_at = ? WHERE group_id = ? AND from_participant_id = ? AND to_participant_id = ? AND status = 'OPEN'")
        .bind(now, req.groupId, req.fromParticipantId, req.toParticipantId),
      db.prepare("INSERT INTO settlement_requests (group_id, request_id, from_participant_id, to_participant_id, requester_uid, recipient_uid, currency_code, amount_minor, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN (SELECT COUNT(*) FROM settlement_requests WHERE group_id = ? AND status = 'OPEN') < ? THEN 'OPEN' END, ?, ?)")
        .bind(row.group_id, row.request_id, row.from_participant_id, row.to_participant_id, row.requester_uid, row.recipient_uid, row.currency_code, row.amount_minor, req.groupId, MAX_OPEN_REQUESTS_PER_GROUP, now, now),
      auditStmt(db, { groupId: req.groupId, type: 'SETTLEMENT_REQUESTED', actorUid: uid, at: now, subjectId: req.operationId, after: { from: req.fromParticipantId, to: req.toParticipantId } }),
      recordOperation(db, op, begun.requestHash, out, now),
    ]);
    return { out, fresh: true, recipient: debtor.uid };
  });

  if (result.fresh) {
    const task = uidTokens(env, req.groupId, [result.recipient])
      .then((tokens) => sendPush(env, tokens, { body: 'A settlement was requested.', kind: 'settlement', groupId: req.groupId, topic: 'payments' }, now))
      .catch((e) => log('request-push-failed', { name: errorName(e) }));
    if (defer) defer(task); else await task;
  }
  return result.out;
}

// Either side may close a request: the recipient to say "not now", the sender to withdraw it. Nothing else changes.
export async function dismissSettlementRequest(env: Env, uid: string, data: unknown, now: number): Promise<Versioned<SettlementRequestView>> {
  const db = env.DB;
  const req = parse(parseDismissSettlementRequest, data);
  gate(env);
  await requireAccess(db, uid, req.groupId, READ);
  const op = { groupId: req.groupId, operationId: req.operationId, uid, type: 'dismissSettlementRequest', request: req };

  return withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, READ);
    const begun = await beginOperation<Versioned<SettlementRequestView>>(db, op);
    if ('replay' in begun) return begun.replay;
    const row = await db.prepare('SELECT * FROM settlement_requests WHERE group_id = ? AND request_id = ?').bind(req.groupId, req.requestId).first<Row>();
    if (!row || (row.recipient_uid !== uid && row.requester_uid !== uid)) throw commandError('not-found', 'INVALID_ARGUMENT', 'Unknown request.');
    const next: Row = row.status === 'OPEN' ? { ...row, status: 'DISMISSED' } : row;
    const out: Versioned<SettlementRequestView> = { revision: 1, doc: view(next) };
    // Recording DISMISSED needs the row still OPEN at commit: if a newer request superseded it in between, the SET yields
    // NULL and the batch aborts, and the retry records the status it really has.
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      ...(row.status === 'OPEN' ? [db.prepare("UPDATE settlement_requests SET status = CASE WHEN status = 'OPEN' THEN 'DISMISSED' END, updated_at = ? WHERE group_id = ? AND request_id = ?").bind(now, req.groupId, req.requestId)] : []),
      recordOperation(db, op, begun.requestHash, out, now),
    ]);
    return out;
  });
}

// Open requests across the caller's groups they can still read: addressed to them, and ones they sent.
export async function listSettlementRequests(env: Env, uid: string, data: unknown): Promise<SettlementRequestList> {
  parse(parseListSettlementRequests, data);
  gate(env);
  const { results } = await env.DB.prepare(
    `SELECT r.* FROM settlement_requests r JOIN access a ON a.group_id = r.group_id AND a.uid = ? AND a.revoked_at IS NULL
     WHERE r.status = 'OPEN' AND (r.recipient_uid = ? OR r.requester_uid = ?) ORDER BY r.created_at DESC LIMIT 100`)
    .bind(uid, uid, uid).all<Row>();
  return {
    incoming: results.filter((r) => r.recipient_uid === uid).map(view),
    sent: results.filter((r) => r.requester_uid === uid).map(view),
  };
}
