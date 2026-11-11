// The business policy for changing ledger entries, in one place (docs/PROCESS_HARDENING_PLAN.md step 3). Every way an entry
// changes asks it the same four questions:
//   (a) is the change allowed at all?            assertAllowed
//   (b) who has to agree to it?                  requiredConsent
//   (c) can it be applied now?                   decide (allowed, and nobody left to ask)
//   (d) is an earlier approval still good?       assertStillApproved (at finalize, against the group as it is now)
// The entry points: direct create/update/delete/restore (expenses.ts), filing a change request (requestExpenseChange), applying
// an approved one (finalizeIfReady, which the owner's confirmation for an unresponsive receiver also goes through).
//
// Invariant: an empty consent list never means "allowed" by itself. Eligibility (a) is checked first and separately, and
// throws; only a change that passed it may be applied when nobody is left to ask. A person who left the group has no
// account to ask, so for a payment whose receiver left the answer is RECEIVER_LEFT, never "no voters".
import type { ExpenseDoc } from '../../src/domain/schema';
import { CREATOR_GRACE_MS } from '../../src/domain/membershipCommands';
import { approvalOn, assertBound, assertLinked, expenseBinding, expenseVoters, isRepayment, settledAgainst } from './approvals';
import { commandError } from './errors';

export type ExpenseAction = 'create' | 'update' | 'delete' | 'restore';
// 'direct': the actor's own write. 'request': a change request, which asks everyone the change affects whatever the group's
// approval setting (direct writes ask them only when approval is on).
export type Path = 'direct' | 'request';

// A proposed change: `cur` is the saved entry (null when creating), `next` what it would become (null when deleting). A
// restore is the deleted entry coming back, so it is proposed as `next` with no `cur`.
export interface Change {
  groupId: string; action: ExpenseAction; cur: ExpenseDoc | null; next: ExpenseDoc | null; actorUid: string; now: number;
}

export interface Verdict { voters: string[]; immediate: boolean; payment: boolean }

// ---------------------------------------------------------------- payments

const paymentTerms = (d: ExpenseDoc) => JSON.stringify([d.payerParticipantId, d.explicitParticipantIds, d.convertedGroupAmountMinor, d.categoryId, d.expenseDate]);

// The payments whose receiver this change needs: creating or changing the money terms of a repayment, turning an expense into
// one, or turning a repayment into anything else or removing it. A repayment whose terms stay the same needs nobody.
function paymentsTouched(c: Change): ExpenseDoc[] {
  const { cur, next } = c;
  const wasPayment = !!cur && isRepayment(cur);
  if (next && !isRepayment(next) && !wasPayment) return [];
  if (next && wasPayment && isRepayment(next) && paymentTerms(cur!) === paymentTerms(next)) return [];
  return [next, cur].filter((d): d is ExpenseDoc => !!d && isRepayment(d));
}

interface ReceiverRow { pid: string; left_date: string | null; live: string | null }
async function receiverOf(db: D1Database, groupId: string, doc: ExpenseDoc): Promise<ReceiverRow | null> {
  const [receiver] = doc.explicitParticipantIds!;
  return db.prepare(`SELECT p.participant_id AS pid, p.left_date AS left_date, a.uid AS live FROM participants p
      LEFT JOIN access a ON a.group_id = p.group_id AND a.uid = p.claimed_by_uid AND a.revoked_at IS NULL
      WHERE p.group_id = ? AND p.participant_id = ?`).bind(groupId, receiver).first<ReceiverRow>();
}

// (a) for payments: the receiver must still be in the group. One who left can't confirm, and nobody may for them.
async function assertPaymentAllowed(db: D1Database, c: Change) {
  for (const doc of paymentsTouched(c)) {
    const r = await receiverOf(db, c.groupId, doc);
    if (!r) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Invalid explicitParticipantIds');
    if (r.left_date != null) {
      throw commandError('failed-precondition', 'RECEIVER_LEFT', 'This person has left the group, so they can\'t confirm this payment.',
        { participantIds: [r.pid] });
    }
  }
}

// (b) for payments: the receivers' accounts, minus the actor (a receiver agrees by making the change). A receiver who hasn't
// joined has no account to ask, so the group's owners confirm in their place: many groups keep people who never install the
// app, and their payments must still be recordable. An owner recording one needs nobody; an editor's waits for an owner.
// Once that person joins, payments to them go back to asking them.
async function paymentConsent(db: D1Database, c: Change): Promise<string[]> {
  const uids = new Set<string>();
  const unjoined: string[] = [];
  for (const doc of paymentsTouched(c)) {
    const r = await receiverOf(db, c.groupId, doc);
    if (r?.live) { if (r.live !== c.actorUid) uids.add(r.live); continue; }
    unjoined.push(r!.pid);
  }
  for (const o of await ownersFor(db, c, unjoined)) uids.add(o);
  return [...uids];
}

// The owners who confirm in place of these unjoined payment receivers: none needed when there are none or an owner is acting;
// refused when the group has no owner to stand in.
async function ownersFor(db: D1Database, c: Change, unjoined: readonly string[]): Promise<string[]> {
  if (!unjoined.length) return [];
  const owners = (await db.prepare("SELECT uid FROM access WHERE group_id = ? AND role = 'owner' AND revoked_at IS NULL")
    .bind(c.groupId).all<{ uid: string }>()).results.map((o) => o.uid);
  if (owners.includes(c.actorUid)) return [];
  assertLinked(owners.length ? [] : [...unjoined]);
  return owners;
}

// Everyone affected by the entry the approval rule asks. A payment's receiver who hasn't joined is stood in for by the owners,
// as in paymentConsent, so an editor's payment to them can still be changed or removed once an owner agrees; anyone else who
// hasn't joined still refuses the change (UNLINKED_CONSENT_REQUIRED), as for an ordinary expense.
// Only the version in which that person is the payment's receiver is exempted.
async function affectedConsent(db: D1Database, c: Change): Promise<string[]> {
  const receiverIn = new Map<ExpenseDoc, string>();
  for (const doc of docsOf(c)) {
    if (!isRepayment(doc)) continue;
    const r = await receiverOf(db, c.groupId, doc);
    if (r && !r.live) receiverIn.set(doc, r.pid);
  }
  const voters = await expenseVoters(db, c.groupId, docsOf(c), c.actorUid, (d) => receiverIn.get(d) ?? null);
  return [...voters, ...await ownersFor(db, c, [...new Set(receiverIn.values())])];
}

// ---------------------------------------------------------------- the four questions

// (a) Is the change allowed at all, whoever agrees? Throws the refusal (RECEIVER_LEFT).
export async function assertAllowed(db: D1Database, c: Change): Promise<void> {
  await assertPaymentAllowed(db, c);
}

// The docs whose payers and split members count as affected.
const docsOf = (c: Change) => [c.cur, c.next].filter((d): d is ExpenseDoc => !!d);

// The author may undo their own mistake in the first minutes, until somebody settles against the entry.
async function inCreatorGrace(db: D1Database, c: Change): Promise<boolean> {
  const cur = c.cur!;
  return cur.createdByUid === c.actorUid && c.now - (cur.createdAt as number) <= CREATOR_GRACE_MS && !(await settledAgainst(db, c.groupId, cur, c.next));
}

// Everyone the group's approval rule asks (people affected, when approval is on), on the given path.
async function approvalConsent(db: D1Database, c: Change, path: Path): Promise<string[]> {
  if (c.action === 'create') return [];
  if (path === 'request') return affectedConsent(db, c);
  if (!(await approvalOn(db, c.groupId))) return [];
  // Putting an expense back brings other people's debts back, so it needs the same agreement as deleting it did (no creator
  // grace: undoing a deletion they agreed to is not undoing your own mistake). A payment's own rule covers restoring one.
  if (c.action === 'restore') return isRepayment(c.next!) ? [] : affectedConsent(db, c);
  if (await inCreatorGrace(db, c)) return [];
  return affectedConsent(db, c);
}

// (b) Who has to agree, besides the actor. Call assertAllowed first (decide does); on its own an empty list means only that
// nobody can be asked.
export async function requiredConsent(db: D1Database, c: Change, path: Path): Promise<{ voters: string[]; payment: string[] }> {
  const payment = await paymentConsent(db, c);
  const voters = new Set([...await approvalConsent(db, c, path), ...payment]);
  voters.delete(c.actorUid);
  return { voters: [...voters].sort(), payment };
}

// (c) The verdict for a proposed change: refused (throws), or who must agree and whether it can be applied now.
export async function decide(db: D1Database, c: Change, path: Path): Promise<Verdict> {
  await assertAllowed(db, c);
  const { voters, payment } = await requiredConsent(db, c, path);
  return { voters, immediate: voters.length === 0, payment: payment.length > 0 };
}

// A direct write that may not be applied now is refused with APPROVAL_REQUIRED (the client then files a request).
export async function assertDirectAllowed(db: D1Database, c: Change): Promise<void> {
  const v = await decide(db, c, 'direct');
  if (v.immediate) return;
  throw commandError('failed-precondition', 'APPROVAL_REQUIRED', v.payment
    ? (c.action === 'delete' ? 'The receiver has to confirm removing this payment.' : 'The receiver has to confirm this payment.')
    : 'Everyone affected has to agree to this change.');
}

// The path a request of this kind was filed on, so finalize asks the same question again: creates and restores are filed by the
// direct command itself when it needs agreement; edits and deletions by requestExpenseChange.
const filedOn = (action: ExpenseAction): Path => (action === 'update' || action === 'delete' ? 'request' : 'direct');

// (d) At finalize: is the approval still good for the group as it is now? The change must still be allowed; the people and
// entries it was reviewed against must be unchanged (`bound`); and everyone who would have to agree now must have agreed
// (`approvers`), so a request whose recorded votes miss a person the rule now names is never applied.
export async function assertStillApproved(db: D1Database, c: Change, approvers: readonly string[] | undefined, bound: string | undefined): Promise<void> {
  await assertAllowed(db, c);
  if (bound !== undefined) assertBound(bound, await expenseBinding(db, c.groupId, docsOf(c)));
  const agreed = new Set(approvers ?? []);
  const { voters } = await requiredConsent(db, c, filedOn(c.action));
  if (voters.some((u) => !agreed.has(u))) throw commandError('failed-precondition', 'REQUEST_STALE', 'Not everyone this affects agreed.');
}
