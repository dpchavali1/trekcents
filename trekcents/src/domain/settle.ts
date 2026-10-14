// Paid / Share / Balance per participant and suggested transfers (spec 5.2, 5.4).
// MoniSplit only suggests payments; it never moves money.
import { allocate, assertSupportedShape, paidAmounts, type Expense, type Participant } from './allocate';
import { SETTLEMENT_CATEGORY } from './categories';
import type { LocalDate } from './dates';

export interface PersonTotals {
  paidMinor: number;
  shareMinor: number;
  // Positive: should receive. Negative: should pay.
  balanceMinor: number;
  // Repayments sent minus received (already in balanceMinor); absent when the person has none.
  settledMinor?: number;
}

export interface GroupSummary {
  totalMinor: number;
  people: Map<string, PersonTotals>;
  byCategoryMinor: Map<string, number>;
  byDateMinor: Map<LocalDate, number>;
}

export interface Transfer {
  fromParticipantId: string;
  toParticipantId: string;
  amountMinor: number;
}

// A repayment is an expense in the settlement category, paid by the person who handed money over and
// "split" only to the person who got it. It changes balances, never spending totals.
export const isSettlement = (e: { categoryId?: string }) => e.categoryId === SETTLEMENT_CATEGORY;

const add = <K>(m: Map<K, number>, k: K, v: number) => m.set(k, (m.get(k) ?? 0) + v);

export function summarize(
  expenses: readonly Expense[],
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): GroupSummary {
  const people = new Map<string, PersonTotals>(
    participants.map((p) => [p.participantId, { paidMinor: 0, shareMinor: 0, balanceMinor: 0 }]),
  );
  const byCategoryMinor = new Map<string, number>();
  const byDateMinor = new Map<LocalDate, number>();
  let totalMinor = 0;

  for (const e of expenses) {
    if (e.deletedAt) continue;
    assertSupportedShape(e); // before the repayment branch, which reads the split fields directly
    const payer = people.get(e.payerParticipantId);
    if (!payer) throw new Error('Expense ' + e.expenseId + ' has unknown payer');
    if (isSettlement(e)) {
      if (e.payerContributions != null) throw new Error('Repayment ' + e.expenseId + ' must have one payer');
      if (e.splitMode !== 'EXPLICIT_EQUAL') throw new Error('Repayment ' + e.expenseId + ' must go to one person');
      const payee = e.explicitParticipantIds?.length === 1 ? people.get(e.explicitParticipantIds[0]) : undefined;
      if (!payee || payee === payer) throw new Error('Repayment ' + e.expenseId + ' needs one other person to receive it');
      payer.settledMinor = (payer.settledMinor ?? 0) + e.convertedGroupAmountMinor;
      payee.settledMinor = (payee.settledMinor ?? 0) - e.convertedGroupAmountMinor;
      continue;
    }
    totalMinor += e.convertedGroupAmountMinor;
    for (const [id, paid] of paidAmounts(e, participants)) {
      const p = people.get(id);
      if (!p) throw new Error('Expense ' + e.expenseId + ' has unknown payer');
      p.paidMinor += paid;
    }
    for (const [id, share] of allocate(e, participants, accountingStartDate)) {
      people.get(id)!.shareMinor += share;
    }
    add(byCategoryMinor, e.categoryId ?? 'other', e.convertedGroupAmountMinor);
    add(byDateMinor, e.expenseDate, e.convertedGroupAmountMinor);
  }
  for (const p of people.values()) p.balanceMinor = p.paidMinor - p.shareMinor + (p.settledMinor ?? 0);
  if (!Number.isSafeInteger(totalMinor)) throw new Error('Group total exceeds safe integer range');
  return { totalMinor, people, byCategoryMinor, byDateMinor };
}

// Greedy matching of largest debtor to largest creditor; ties broken by
// participant ID. Deterministic, not claimed to be the minimum transfer count.
export function suggestTransfers(people: ReadonlyMap<string, PersonTotals>): Transfer[] {
  const order = (a: { id: string; v: number }, b: { id: string; v: number }) =>
    b.v - a.v || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const creditors: { id: string; v: number }[] = [];
  const debtors: { id: string; v: number }[] = [];
  for (const [id, t] of people) {
    if (t.balanceMinor > 0) creditors.push({ id, v: t.balanceMinor });
    else if (t.balanceMinor < 0) debtors.push({ id, v: -t.balanceMinor });
  }
  creditors.sort(order);
  debtors.sort(order);

  const out: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < creditors.length && j < debtors.length) {
    const amountMinor = Math.min(creditors[i].v, debtors[j].v);
    out.push({ fromParticipantId: debtors[j].id, toParticipantId: creditors[i].id, amountMinor });
    creditors[i].v -= amountMinor;
    debtors[j].v -= amountMinor;
    if (creditors[i].v === 0) i++;
    if (debtors[j].v === 0) j++;
  }
  return out;
}
