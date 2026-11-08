// Who has to agree to a change (docs/MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md section 5). Kept apart from the
// request commands so expenses.ts can ask the question without importing them.
import { changedAllocations, paidAmounts, payerIds, splitParticipantIds, type Expense, type Participant } from '../../src/domain/allocate';
import { SETTLEMENT_CATEGORY } from '../../src/domain/categories';
import { CREATOR_GRACE_MS, REQUEST_EXPIRY_MS, type RequestKind } from '../../src/domain/membershipCommands';
import { auditStmt } from './command';
import type { ExpenseDoc } from '../../src/domain/schema';
import { summarize } from '../../src/domain/settle';
import { sha256Hex } from './crypto';
import { commandError } from './errors';
import { participantDoc, type ParticipantRow } from './docs';
import { EXPENSE_FIELDS } from '../../src/domain/expenseCommands';

// Who would have to agree for these people: the live account behind each, and the people nobody is signed in as
// (placeholders, and `adding`, a person not saved yet). People who already left have no account to ask. `exceptUid`
// (whoever is asking) is left out of `voters`: they agree by asking.
export async function consentFor(db: D1Database, groupId: string, pids: Iterable<string>, exceptUid: string | null, adding: string | null = null) {
  const { results } = await db.prepare(`SELECT p.participant_id AS pid, p.left_date AS left_date,
      a.uid AS live FROM participants p LEFT JOIN access a ON a.group_id = p.group_id AND a.uid = p.claimed_by_uid AND a.revoked_at IS NULL
      WHERE p.group_id = ?`).bind(groupId).all<{ pid: string; left_date: string | null; live: string | null }>();
  const byPid = new Map(results.map((r) => [r.pid, r]));
  const voters = new Set<string>();
  const unlinked = new Set<string>();
  for (const pid of pids) {
    const r = byPid.get(pid);
    if (pid === adding && !r) unlinked.add(pid);
    if (!r || r.left_date != null) continue;
    if (r.live) voters.add(r.live); else unlinked.add(pid);
  }
  if (exceptUid) voters.delete(exceptUid);
  return { voters: [...voters].sort(), unlinked: [...unlinked].sort() };
}

// Nobody may agree on behalf of a person without an account in the group, the owner included (identity design, phase 1
// item 5), so a change that needs their agreement waits until they join and claim themselves.
export function assertLinked(unlinked: string[]) {
  if (unlinked.length) throw commandError('failed-precondition', 'UNLINKED_CONSENT_REQUIRED',
    'Someone this affects has not joined the group, and nobody can agree for them. Invite them to join first.', { participantIds: unlinked });
}

// The accounts that must agree to a change touching these people; refused when one of them has no account to ask.
export async function votersForParticipants(db: D1Database, groupId: string, pids: Iterable<string>, exceptUid: string | null, adding: string | null = null): Promise<string[]> {
  const { voters, unlinked } = await consentFor(db, groupId, pids, exceptUid, adding);
  assertLinked(unlinked);
  return voters;
}

// What a binding records about who must agree. People with no account are named only when there are any, so bindings of
// requests that never involved one are unchanged, and a request filed while the owner stood in for one goes stale.
async function consentBinding(db: D1Database, groupId: string, pids: Iterable<string>, adding: string | null = null) {
  const { voters, unlinked } = await consentFor(db, groupId, pids, null, adding);
  return unlinked.length ? { voters, unlinked } : { voters };
}

// People whose balance an expense (or the edited version of it) touches: every payer and everyone in the split.
async function expenseAffected(db: D1Database, groupId: string, docs: ExpenseDoc[]) {
  const g = await db.prepare('SELECT start_date FROM groups WHERE group_id = ?').bind(groupId).first<{ start_date: string }>();
  const { results } = await db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>();
  const people: Participant[] = results.map(participantDoc);
  const pids = new Set<string>();
  const shape: string[][] = [];
  for (const d of docs) {
    for (const id of payerIds(d)) pids.add(id);
    let ids: string[] = [];
    try {
      ids = splitParticipantIds(d, people, g!.start_date);
      for (const id of ids) pids.add(id);
    } catch { /* an unreadable split can't name anyone */ }
    // Several payers are listed after the split so the shape of a one-payer expense is unchanged.
    shape.push(d.payerContributions ? [d.payerParticipantId, ...ids, '|', ...payerIds(d)] : [d.payerParticipantId, ...ids]);
  }
  return { pids, shape };
}

export async function expenseVoters(db: D1Database, groupId: string, docs: ExpenseDoc[], actorUid: string): Promise<string[]> {
  return votersForParticipants(db, groupId, (await expenseAffected(db, groupId, docs)).pids, actorUid);
}

// What a request was reviewed against: who pays and shares in each version of the expense, and who must agree. Stored with the
// request and compared again where it is applied, so a claim, join-date or policy change in between makes it stale.
export async function expenseBinding(db: D1Database, groupId: string, docs: ExpenseDoc[]): Promise<string> {
  const { pids, shape } = await expenseAffected(db, groupId, docs);
  const versions = docs.map((d) => ({ revision: d.revision,
    fields: EXPENSE_FIELDS.map((key) => d[key] ?? null) }));
  return sha256Hex(JSON.stringify({ versions, shape, ...await consentBinding(db, groupId, pids) }));
}

// A person's balance in the live ledger (0 for nobody).
export async function participantBalance(db: D1Database, groupId: string, pid: string | null): Promise<number> {
  if (pid == null) return 0;
  const g = await db.prepare('SELECT start_date FROM groups WHERE group_id = ?').bind(groupId).first<{ start_date: string }>();
  const [participants, expenses] = await Promise.all([
    db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>(),
    db.prepare('SELECT doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL').bind(groupId).all<{ doc_json: string }>(),
  ]);
  const people = summarize(expenses.results.map((r) => JSON.parse(r.doc_json) as Expense), participants.results.map(participantDoc), g!.start_date).people;
  return people.get(pid)?.balanceMinor ?? 0;
}

// Whether a person appears anywhere in the ledger, deleted entries included. Once they do, the account bound to them
// stays attached to that history: unlinking it no longer frees the person for anyone else.
export async function participantUsed(db: D1Database, groupId: string, pid: string): Promise<boolean> {
  const g = await db.prepare('SELECT start_date FROM groups WHERE group_id = ?').bind(groupId).first<{ start_date: string }>();
  const [participants, expenses] = await Promise.all([
    db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>(),
    db.prepare('SELECT doc_json FROM expenses WHERE group_id = ?').bind(groupId).all<{ doc_json: string }>(),
  ]);
  if (expenses.results.some((r) => r.doc_json.includes(JSON.stringify(pid)))) return true;
  const docs = expenses.results.map((r) => ({ ...(JSON.parse(r.doc_json) as Expense), deletedAt: null }));
  const p = summarize(docs, participants.results.map(participantDoc), g!.start_date).people.get(pid);
  return !!p && (p.paidMinor !== 0 || p.shareMinor !== 0 || (p.settledMinor ?? 0) !== 0);
}

// Saved expenses whose automatic split a participant change would alter, who has to agree, and a binding for the request.
// `after` holds the participants as they would be (a new person included).
export async function participantImpact(db: D1Database, groupId: string, after: ParticipantRow[], actorUid: string, newPid: string | null) {
  const g = await db.prepare('SELECT start_date FROM groups WHERE group_id = ?').bind(groupId).first<{ start_date: string }>();
  const [{ results: cur }, { results: rows }] = await Promise.all([
    db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>(),
    db.prepare('SELECT doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL').bind(groupId).all<{ doc_json: string }>(),
  ]);
  const changed = changedAllocations(rows.map((r) => JSON.parse(r.doc_json) as Expense), cur.map(participantDoc), after.map(participantDoc), g!.start_date);
  const pids = new Set<string>();
  for (const c of changed) {
    for (const id of payerIds(c.expense)) pids.add(id);
    for (const id of [...(c.before ?? []), ...(c.after ?? [])]) pids.add(id);
  }
  const voters = await votersForParticipants(db, groupId, pids, actorUid, newPid);
  const l = await ledger(db, groupId);
  const review = { names: names(after), effects: effectsBetween(l.expenses, l.people, l.expenses, after.map(participantDoc), l.start) };
  // Voters saw these monetary effects, so the consent is only good for exactly these expense revisions, amounts and effects.
  const binding = await sha256Hex(JSON.stringify({
    changed: changed.map((c) => { const e = c.expense as unknown as ExpenseDoc; return [e.expenseId, c.before, c.after, e.revision ?? null,
      e.convertedGroupAmountMinor, e.originalAmountMinor, e.payerParticipantId, e.expenseDate]; }).sort(),
    effects: review.effects, ...await consentBinding(db, groupId, pids, newPid) }));
  return { changed: changed.length, voters, binding, review };
}

export interface Effect { participantId: string; shareDeltaMinor: number; balanceDeltaMinor: number }
const totalsOf = (expenses: Expense[], people: Participant[], start: string) => {
  try { return summarize(expenses, people, start).people; } catch { return null; }
};
// Each person's change in share and balance between two states of the ledger (nobody listed when nothing moves).
function effectsBetween(a: Expense[], pa: Participant[], b: Expense[], pb: Participant[], start: string): Effect[] {
  const [x, y] = [totalsOf(a, pa, start), totalsOf(b, pb, start)];
  if (!x || !y) return [];
  const ids = new Set([...pa, ...pb].map((p) => p.participantId));
  return [...ids].sort().map((id) => ({
    participantId: id,
    shareDeltaMinor: (y.get(id)?.shareMinor ?? 0) - (x.get(id)?.shareMinor ?? 0),
    balanceDeltaMinor: (y.get(id)?.balanceMinor ?? 0) - (x.get(id)?.balanceMinor ?? 0),
  })).filter((e) => e.shareDeltaMinor !== 0 || e.balanceDeltaMinor !== 0);
}
async function ledger(db: D1Database, groupId: string) {
  const g = await db.prepare('SELECT start_date FROM groups WHERE group_id = ?').bind(groupId).first<{ start_date: string }>();
  const [participants, expenses] = await Promise.all([
    db.prepare('SELECT * FROM participants WHERE group_id = ?').bind(groupId).all<ParticipantRow>(),
    db.prepare('SELECT doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL').bind(groupId).all<{ doc_json: string }>(),
  ]);
  return { start: g!.start_date, rows: participants.results, people: participants.results.map(participantDoc) as Participant[], expenses: expenses.results.map((r) => JSON.parse(r.doc_json) as ExpenseDoc) };
}
const names = (rows: ParticipantRow[]) => Object.fromEntries(rows.map((r) => [r.participant_id, r.display_name]));
const snapOf = (d: ExpenseDoc, people: Participant[], start: string) => {
  let splitIds: string[] = [];
  try { splitIds = splitParticipantIds(d, people, start); } catch { /* unreadable split shows as empty */ }
  // Several payers: what each paid in the group currency, for "Paid by" (absent for one payer).
  let payers: { participantId: string; amountMinor: number }[] | undefined;
  if (d.payerContributions) {
    try { payers = [...paidAmounts(d, people)].map(([participantId, amountMinor]) => ({ participantId, amountMinor })); } catch { payers = []; }
  }
  return { description: d.description, amountMinor: d.convertedGroupAmountMinor, originalAmountMinor: d.originalAmountMinor, originalCurrencyCode: d.originalCurrencyCode,
    originalCurrencyExponent: d.originalCurrencyExponent, rate: d.rateToGroupCurrency, payerParticipantId: d.payerParticipantId, expenseDate: d.expenseDate, splitMode: d.splitMode, splitIds, receiptId: d.receiptId ?? null,
    ...(payers && { payers }) };
};

// What a voter needs to judge an expense change: the saved and proposed values, and what it does to each person (next === null: deleted).
export async function expenseReview(db: D1Database, groupId: string, cur: ExpenseDoc, next: ExpenseDoc | null) {
  const l = await ledger(db, groupId);
  const rest = l.expenses.filter((e) => e.expenseId !== cur.expenseId);
  return { before: snapOf(cur, l.people, l.start), after: next ? snapOf(next, l.people, l.start) : null, names: names(l.rows),
    effects: effectsBetween([...rest, cur], l.people, next ? [...rest, next] : rest, l.people, l.start) };
}

// What a voter needs to judge an expense or payment that does not exist in the live ledger yet (a claimed payment awaiting its
// receiver, or a deleted entry being restored): the proposed values, who is who, and what it would do to each person's balance.
// `payment` (repayments only) names the sender and receiver so same-amount claims can be told apart.
export async function newExpenseReview(db: D1Database, groupId: string, doc: ExpenseDoc) {
  const l = await ledger(db, groupId);
  const cur = await db.prepare('SELECT currency_code FROM groups WHERE group_id = ?').bind(groupId).first<{ currency_code: string }>();
  const rest = l.expenses.filter((e) => e.expenseId !== doc.expenseId);
  const nm = names(l.rows);
  const receiver = doc.explicitParticipantIds?.[0] ?? null;
  return { before: null, after: snapOf(doc, l.people, l.start), names: nm,
    effects: effectsBetween(rest, l.people, [...rest, doc], l.people, l.start),
    ...(isRepayment(doc) && { payment: {
      senderParticipantId: doc.payerParticipantId, senderName: nm[doc.payerParticipantId] ?? null,
      receiverParticipantId: receiver, receiverName: receiver ? nm[receiver] ?? null : null,
      expenseDate: doc.expenseDate, amountMinor: doc.convertedGroupAmountMinor, currencyCode: cur?.currency_code ?? doc.originalCurrencyCode,
      originalAmountMinor: doc.originalAmountMinor, originalCurrencyCode: doc.originalCurrencyCode, originalCurrencyExponent: doc.originalCurrencyExponent,
      note: doc.description } }) };
}

// A bound request is applied only if the people and allocations it was reviewed against are still the same.
export function assertBound(bound: string | undefined, now: string) {
  if (bound !== undefined && bound !== now) throw commandError('failed-precondition', 'REQUEST_STALE', 'What this change affects has changed.');
}

// Groups that turned approval on need everyone affected to agree before an expense they share is changed or deleted.
// The author may still undo their own mistake in the first minutes.
export async function approvalOn(db: D1Database, groupId: string): Promise<boolean> {
  return !!(await db.prepare('SELECT approval_required FROM groups WHERE group_id = ?').bind(groupId).first<{ approval_required: number }>())?.approval_required;
}

// The creator's grace ends once anybody has settled against the entry: a live repayment recorded since it was created that
// involves anyone the entry touches. (Callers read the group's next_seq before this and assert it in their batch, so a
// repayment landing in between aborts the write and re-runs this check.)
async function settledAgainst(db: D1Database, groupId: string, cur: ExpenseDoc, next: ExpenseDoc | null): Promise<boolean> {
  const { pids } = await expenseAffected(db, groupId, next ? [cur, next] : [cur]);
  const { results } = await db.prepare(`SELECT doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL AND category_id = ?
      AND expense_id != ? AND created_at >= ?`).bind(groupId, SETTLEMENT_CATEGORY, cur.expenseId, cur.createdAt as number).all<{ doc_json: string }>();
  return results.some((r) => {
    const d = JSON.parse(r.doc_json) as ExpenseDoc;
    return pids.has(d.payerParticipantId) || (d.explicitParticipantIds ?? []).some((p) => pids.has(p));
  });
}

export async function assertNoApprovalNeeded(db: D1Database, groupId: string, cur: ExpenseDoc, next: ExpenseDoc | null, actorUid: string, now: number) {
  const g = await db.prepare('SELECT approval_required FROM groups WHERE group_id = ?').bind(groupId).first<{ approval_required: number }>();
  if (!g?.approval_required) return;
  if (cur.createdByUid === actorUid && now - (cur.createdAt as number) <= CREATOR_GRACE_MS && !(await settledAgainst(db, groupId, cur, next))) return;
  if ((await expenseVoters(db, groupId, next ? [cur, next] : [cur], actorUid)).length === 0) return;
  throw commandError('failed-precondition', 'APPROVAL_REQUIRED', 'Everyone affected has to agree to this change.');
}

// ---------------------------------------------------------------- claimed payments

// A repayment ("Mark as paid") is the settlement-category expense with a single receiver in its split.
export const isRepayment = (d: { categoryId: string; explicitParticipantIds?: readonly string[] }) =>
  d.categoryId === SETTLEMENT_CATEGORY && (d.explicitParticipantIds?.length ?? 0) === 1;
const paymentTerms = (d: ExpenseDoc) => JSON.stringify([d.payerParticipantId, d.explicitParticipantIds, d.convertedGroupAmountMinor, d.categoryId, d.expenseDate]);

// A payment someone else claims to have made to you is only real once you confirm it; money you record receiving needs nobody.
// The receiver is the person in the split; a placeholder receiver can't confirm, so their payment is refused (votersForParticipants).
// A receiver who left the group can't confirm either, and consentFor skips departed people, so their payments are refused
// outright: otherwise a backdated payment to them (or removing, changing or restoring one) would need nobody's agreement.
export async function paymentConfirmers(db: D1Database, groupId: string, doc: ExpenseDoc, actorUid: string): Promise<string[]> {
  if (!isRepayment(doc)) return [];
  const [receiver] = doc.explicitParticipantIds!;
  const left = await db.prepare('SELECT 1 AS x FROM participants WHERE group_id = ? AND participant_id = ? AND left_date IS NOT NULL')
    .bind(groupId, receiver).first();
  if (left) throw commandError('failed-precondition', 'RECEIVER_LEFT', 'This person has left the group, so they can\'t confirm this payment.',
    { participantIds: [receiver] });
  return votersForParticipants(db, groupId, doc.explicitParticipantIds!, actorUid);
}

// The one payment rule every path applies (direct edits and deletes, filing a request, and applying an approved one): who must
// confirm changing `cur` into `next` (null = deleting it). Creating or changing the money terms of a repayment, turning an
// expense into one, or turning a repayment into anything else or removing it needs its receiver; a receiver who has left
// throws RECEIVER_LEFT. Refusing outright (rather than returning no voters) matters: an empty voter list would otherwise
// approve a request at once and reopen the departed person's settled balance with nobody able to object.
export async function paymentChangeConfirmers(db: D1Database, groupId: string, cur: ExpenseDoc | null, next: ExpenseDoc | null, actorUid: string): Promise<string[]> {
  const wasPayment = !!cur && isRepayment(cur);
  if (next && !isRepayment(next) && !wasPayment) return [];
  if (next && wasPayment && isRepayment(next) && paymentTerms(cur!) === paymentTerms(next)) return [];
  return [...new Set([...(next ? await paymentConfirmers(db, groupId, next, actorUid) : []), ...(cur ? await paymentConfirmers(db, groupId, cur, actorUid) : [])])].sort();
}

// Creating or changing the money terms of a repayment (or turning an expense into one, or a confirmed repayment into anything else)
// by anyone but its receiver.
export async function assertPaymentConfirmed(db: D1Database, groupId: string, cur: ExpenseDoc | null, next: ExpenseDoc, actorUid: string) {
  if ((await paymentChangeConfirmers(db, groupId, cur, next, actorUid)).length) throw commandError('failed-precondition', 'APPROVAL_REQUIRED', 'The receiver has to confirm this payment.');
}

// A confirmed repayment is the receiver's record of money received, so only the receiver (or a request they approved) may delete it.
export async function assertPaymentDeletable(db: D1Database, groupId: string, cur: ExpenseDoc, actorUid: string) {
  if ((await paymentChangeConfirmers(db, groupId, cur, null, actorUid)).length) throw commandError('failed-precondition', 'APPROVAL_REQUIRED', 'The receiver has to confirm removing this payment.');
}

// ---------------------------------------------------------------- filing a request

export type FiledKind = RequestKind | 'EXPENSE_CREATE' | 'EXPENSE_RESTORE';
export interface NewRequest {
  id: string; kind: FiledKind; subjectId: string | null; requestedBy: string; payload: { [k: string]: unknown }; voters: string[]; now: number;
}
export const createRequestStmts = (db: D1Database, groupId: string, r: NewRequest) => [
  db.prepare(`INSERT INTO change_requests (request_id, group_id, kind, subject_id, requested_by, status, expires_at, payload_json, created_at)
      VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`).bind(r.id, groupId, r.kind, r.subjectId, r.requestedBy, r.now + REQUEST_EXPIRY_MS, JSON.stringify(r.payload), r.now),
  ...r.voters.map((u) => db.prepare('INSERT INTO change_request_votes (request_id, uid, vote, voted_at) VALUES (?, ?, ?, ?)')
    .bind(r.id, u, u === r.requestedBy ? 'approve' : null, u === r.requestedBy ? r.now : null)),
  auditStmt(db, { groupId, type: 'REQUEST_CREATED', actorUid: r.requestedBy, at: r.now, subjectId: r.id, after: { kind: r.kind, subjectId: r.subjectId } }),
];
