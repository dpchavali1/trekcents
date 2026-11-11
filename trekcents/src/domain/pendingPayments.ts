// Which local changes count in balances (docs/UX_REFRESH_PLAN.md phase 0).
//
// Rule: a change to a payment that someone else has to confirm counts in balances and suggested payments only once the
// server accepts it. Until then balances use the copy the server last confirmed (nothing, for a new payment) and the
// change is listed as waiting. Everything else, including a payment you record receiving, counts straight away even
// offline (AT-044). Mirrors worker/src/approvals.ts: assertPaymentConfirmed (create/change) and assertPaymentDeletable.
import type { Expense } from './allocate';
import { isSettlement } from './settle';

type PaymentLike = Pick<Expense, 'payerParticipantId' | 'expenseDate' | 'convertedGroupAmountMinor'> & {
  categoryId?: string; explicitParticipantIds?: readonly string[] | null;
};

export interface BalanceView<E extends Expense = Expense> {
  expense: E;
  deleted: boolean;
  status: string; // 'SYNCED' once the server has this account's latest change
  // The server's copy (null before the first sync); `deletedAt` set when the server has it deleted.
  confirmed: E | null;
}

export interface WaitingPayment {
  expenseId: string;
  fromId: string;
  toId: string;
  amountMinor: number;
  removal: boolean; // removing a confirmed payment, rather than adding or changing one
}

type Claimable = { participantId: string; claimedByUid?: string | null };

const isPayment = (e: PaymentLike | null): e is PaymentLike =>
  !!e && isSettlement(e) && (e.explicitParticipantIds?.length ?? 0) === 1;
const terms = (e: PaymentLike) =>
  JSON.stringify([e.payerParticipantId, e.explicitParticipantIds, e.convertedGroupAmountMinor, e.categoryId, e.expenseDate]);

// True when this view shows a change of mine that the server will file as a request for another person's confirmation.
// `onServer` is false for a phone-only group or a sample: nothing there syncs, so nothing can ever be confirmed and every
// payment counts straight away (data/sample.ts confirmsOnServer). `iAmOwner`: a group owner confirms in place of a receiver who
// hasn't joined (worker policy.ts paymentConsent), so an owner's change to such a payment needs nobody else.
export function awaitsConfirmation<E extends Expense>(v: BalanceView<E>, myUid: string | null, participants: readonly Claimable[], onServer = true,
  iAmOwner = false): boolean {
  if (!onServer || v.status === 'SYNCED') return false;
  const cur = v.confirmed && !v.confirmed.deletedAt ? v.confirmed : null;
  const next = v.deleted ? null : v.expense;
  const someoneElse = (e: PaymentLike | null) => {
    if (!isPayment(e)) return false;
    if (!myUid) return true;
    const claimed = participants.find((p) => p.participantId === e.explicitParticipantIds![0])?.claimedByUid;
    return claimed ? claimed !== myUid : !iAmOwner;
  };
  if (!someoneElse(cur) && !someoneElse(next)) return false;
  // Same money terms (a note or receipt change) needs nobody's confirmation.
  return !(isPayment(cur) && isPayment(next) && terms(cur) === terms(next));
}

// The expenses balances count, and the payment changes held back from them.
export function balanceExpenses<E extends Expense>(
  views: readonly BalanceView<E>[],
  myUid: string | null,
  participants: readonly Claimable[],
  onServer: boolean,
  iAmOwner = false,
): { expenses: E[]; waiting: WaitingPayment[]; heldIds: Set<string> } {
  const expenses: E[] = [];
  const waiting: WaitingPayment[] = [];
  const heldIds = new Set<string>();
  for (const v of views) {
    if (!awaitsConfirmation(v, myUid, participants, onServer, iAmOwner)) {
      if (!v.deleted) expenses.push(v.expense);
      continue;
    }
    heldIds.add(v.expense.expenseId);
    const cur = v.confirmed && !v.confirmed.deletedAt ? v.confirmed : null;
    if (cur) expenses.push(cur);
    const shown = !v.deleted && isPayment(v.expense) ? v.expense : cur;
    if (shown) {
      waiting.push({
        expenseId: v.expense.expenseId, fromId: shown.payerParticipantId, toId: shown.explicitParticipantIds![0],
        amountMinor: shown.convertedGroupAmountMinor, removal: v.deleted || !isPayment(v.expense),
      });
    }
  }
  return { expenses, waiting, heldIds };
}
