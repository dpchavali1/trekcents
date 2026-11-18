// In-app group report (docs/GROUP_REPORT_PLAN.md): one pure model behind the Summary / By person / Charts /
// Expenses views. Every number comes from summarize/allocate, so the report never disagrees with balances.
// Amounts are group-currency minor units (convertedGroupAmountMinor), as in summarize. Names and labels are the UI's.
import {
  allocate,
  effectiveFrom,
  eligibilityDate,
  hasLeft,
  paidAmounts,
  type Expense,
  type Participant,
} from './allocate';
import { compareDates, type LocalDate } from './dates';
import { isSettlement, suggestTransfers, summarize, type Transfer } from './settle';

export interface ReportExpense extends Expense {
  description?: string;
}

export type FinalKind = 'pay' | 'get' | 'settled';

export interface ReportPerson {
  participantId: string;
  name: string;
  paidMinor: number;
  shareMinor: number;
  // Repayments sent minus received; already inside balanceMinor.
  settledMinor: number;
  // The two sides of settledMinor, so a person's line can show both: paid - share + sent - received = balance.
  paymentsSentMinor: number;
  paymentsReceivedMinor: number;
  // Positive: gets money back. Negative: still has to pay.
  balanceMinor: number;
  final: FinalKind;
  // Expenses this person paid (their part of the bill), newest first.
  paid: { expenseId: string; minor: number }[];
  // Their share of each expense they are in, newest first.
  shares: { expenseId: string; minor: number }[];
}

export interface ReportSplit {
  expenseId: string;
  date: LocalDate;
  description: string;
  categoryId: string;
  amountMinor: number;
  payers: { participantId: string; minor: number }[];
  // Everyone with a non-zero share, in ID order.
  shares: { participantId: string; minor: number }[];
  // In the group on that day but not charged.
  notCharged: string[];
  // Shares differ by more than the one-unit rounding remainder.
  unequal: boolean;
  // Not an equal split among everyone in the group that day: worth a "Good to know" callout.
  special: boolean;
}

// A recorded repayment between two members. Only payments that count in balances reach the report: the input is the
// same expense list summarize reads, so a payment still waiting for its receiver to confirm isn't in it.
export interface ReportPayment {
  expenseId: string;
  date: LocalDate;
  fromParticipantId: string;
  toParticipantId: string;
  amountMinor: number;
}

export interface ReportBucket<K extends string> {
  key: K;
  minor: number;
  // Of the group total, 0–1.
  fraction: number;
  expenseIds: string[];
}

export interface GroupReport {
  totalMinor: number;
  expenseCount: number;
  // Most owing first; then most owed last, settled people in between.
  people: ReportPerson[];
  transfers: Transfer[];
  // Recorded repayments, newest first. Already inside each person's balance.
  payments: ReportPayment[];
  // Newest first; repayments and deleted expenses left out.
  expenses: ReportSplit[];
  // The special expenses, largest first.
  callouts: ReportSplit[];
  // How many expenses were split equally among everyone in the group that day.
  equalCount: number;
  highestSpender: { participantId: string; paidMinor: number; fraction: number } | null;
  // People who share costs but paid nothing, in name order.
  nonPayers: string[];
  byCategory: ReportBucket<string>[];
  byDay: ReportBucket<LocalDate>[];
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const newestFirst = (a: ReportExpense, b: ReportExpense) =>
  compareDates(b.expenseDate, a.expenseDate) || byId(a.expenseId, b.expenseId);

function membersOn(e: Expense, participants: readonly Participant[], start: LocalDate): string[] {
  const on = eligibilityDate(e.expenseDate, start);
  return participants
    .filter((p) => compareDates(effectiveFrom(p, start), on) <= 0 && !hasLeft(p, on))
    .map((p) => p.participantId);
}

function buckets<K extends string>(
  totals: ReadonlyMap<K, number>,
  ids: ReadonlyMap<K, string[]>,
  total: number,
  order: (a: [K, number], b: [K, number]) => number,
): ReportBucket<K>[] {
  return [...totals]
    .sort(order)
    .map(([key, minor]) => ({ key, minor, fraction: total ? minor / total : 0, expenseIds: ids.get(key) ?? [] }));
}

export function buildGroupReport(
  expenses: readonly ReportExpense[],
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): GroupReport {
  const summary = summarize(expenses, participants, accountingStartDate);
  const live = expenses.filter((e) => !e.deletedAt && !isSettlement(e)).sort(newestFirst);
  const name = new Map(participants.map((p) => [p.participantId, p.displayName]));
  // summarize has already checked each repayment's shape (one payer, one other receiver).
  const payments: ReportPayment[] = expenses
    .filter((e) => !e.deletedAt && isSettlement(e))
    .sort(newestFirst)
    .map((e) => ({
      expenseId: e.expenseId,
      date: e.expenseDate,
      fromParticipantId: e.payerParticipantId,
      toParticipantId: e.explicitParticipantIds![0]!,
      amountMinor: e.convertedGroupAmountMinor,
    }));
  const sent = new Map<string, number>();
  const received = new Map<string, number>();
  for (const x of payments) {
    sent.set(x.fromParticipantId, (sent.get(x.fromParticipantId) ?? 0) + x.amountMinor);
    received.set(x.toParticipantId, (received.get(x.toParticipantId) ?? 0) + x.amountMinor);
  }

  const paid = new Map<string, { expenseId: string; minor: number }[]>();
  const shares = new Map<string, { expenseId: string; minor: number }[]>();
  const push = (m: typeof paid, id: string, row: { expenseId: string; minor: number }) =>
    m.set(id, [...(m.get(id) ?? []), row]);
  const catIds = new Map<string, string[]>();
  const dayIds = new Map<LocalDate, string[]>();

  const splits: ReportSplit[] = live.map((e) => {
    const alloc = allocate(e, participants, accountingStartDate);
    const payers = [...paidAmounts(e, participants)]
      .filter(([, minor]) => minor !== 0)
      .map(([participantId, minor]) => ({ participantId, minor }));
    const shareRows = [...alloc]
      .filter(([, minor]) => minor !== 0)
      .sort((a, b) => byId(a[0], b[0]))
      .map(([participantId, minor]) => ({ participantId, minor }));
    for (const p of payers) push(paid, p.participantId, { expenseId: e.expenseId, minor: p.minor });
    for (const s of shareRows) push(shares, s.participantId, { expenseId: e.expenseId, minor: s.minor });
    const categoryId = e.categoryId ?? 'other';
    catIds.set(categoryId, [...(catIds.get(categoryId) ?? []), e.expenseId]);
    dayIds.set(e.expenseDate, [...(dayIds.get(e.expenseDate) ?? []), e.expenseId]);

    const charged = new Set(shareRows.map((s) => s.participantId));
    const notCharged = membersOn(e, participants, accountingStartDate).filter((id) => !charged.has(id)).sort(byId);
    const minors = shareRows.map((s) => s.minor);
    const unequal = minors.length > 0 && Math.max(...minors) - Math.min(...minors) > 1;
    return {
      expenseId: e.expenseId,
      date: e.expenseDate,
      description: e.description?.trim() ?? '',
      categoryId,
      amountMinor: e.convertedGroupAmountMinor,
      payers,
      shares: shareRows,
      notCharged,
      unequal,
      special: unequal || notCharged.length > 0,
    };
  });

  const people: ReportPerson[] = [...summary.people].map(([participantId, t]) => ({
    participantId,
    name: name.get(participantId) ?? '',
    paidMinor: t.paidMinor,
    shareMinor: t.shareMinor,
    settledMinor: t.settledMinor ?? 0,
    paymentsSentMinor: sent.get(participantId) ?? 0,
    paymentsReceivedMinor: received.get(participantId) ?? 0,
    balanceMinor: t.balanceMinor,
    final: t.balanceMinor < 0 ? 'pay' : t.balanceMinor > 0 ? 'get' : 'settled',
    paid: paid.get(participantId) ?? [],
    shares: shares.get(participantId) ?? [],
  }));
  const byName = (a: ReportPerson, b: ReportPerson) => byId(a.name, b.name) || byId(a.participantId, b.participantId);
  people.sort((a, b) => a.balanceMinor - b.balanceMinor || byName(a, b));

  const total = summary.totalMinor;
  const top = [...people].sort((a, b) => b.paidMinor - a.paidMinor || byName(a, b))[0];
  const callouts = splits
    .filter((s) => s.special)
    .sort((a, b) => b.amountMinor - a.amountMinor || compareDates(b.date, a.date) || byId(a.expenseId, b.expenseId));

  return {
    totalMinor: total,
    expenseCount: splits.length,
    people,
    transfers: suggestTransfers(summary.people),
    payments,
    expenses: splits,
    callouts,
    equalCount: splits.length - callouts.length,
    highestSpender:
      top && top.paidMinor > 0 ? { participantId: top.participantId, paidMinor: top.paidMinor, fraction: top.paidMinor / total } : null,
    nonPayers: people
      .filter((p) => p.paidMinor === 0 && p.shareMinor > 0)
      .sort(byName)
      .map((p) => p.participantId),
    byCategory: buckets(summary.byCategoryMinor, catIds, total, (a, b) => b[1] - a[1] || byId(a[0], b[0])),
    byDay: buckets(summary.byDateMinor, dayIds, total, (a, b) => compareDates(a[0], b[0])),
  };
}
