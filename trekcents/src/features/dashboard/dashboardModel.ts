import { tr } from '../../i18n/core';
// Group overview as display rows (spec 2.4, 5.2, 5.4). All money comes from
// domain/settle; this only attaches names, orders rows and computes bar
// widths for the charts.
import { BUILT_IN_CATEGORIES } from '../../domain/categories';
import { compareDates, type LocalDate } from '../../domain/dates';
import { buildInsights, type InsightExpense, type Insights } from '../../domain/insights';
import type { ParticipantDoc } from '../../domain/schema';
import { suggestTransfers, type GroupSummary } from '../../domain/settle';
import type { WaitingPayment } from '../../domain/pendingPayments';
import { methodsFor, payLink, payMethodLabel, type PayHandles } from '../../domain/payLinks';

export interface PersonRow {
  participantId: string;
  name: string;
  paidMinor: number;
  shareMinor: number;
  balanceMinor: number;
}

export interface TransferRow {
  fromId: string;
  toId: string;
  from: string;
  to: string;
  amountMinor: number;
}

// A payment change held out of the balances until its receiver confirms it (domain/pendingPayments.ts).
export interface WaitingRow extends TransferRow {
  expenseId: string;
  removal: boolean;
}

export interface BarRow {
  key: string;
  label: string;
  minor: number;
  fraction: number; // of the largest bar, 0–1
}

export interface Dashboard {
  totalMinor: number;
  peopleCount: number;
  transfers: TransferRow[];
  waiting: WaitingRow[];
  people: PersonRow[];
  byCategory: BarRow[];
  byDay: BarRow[];
  lateJoiners: { participantId: string; name: string; from: LocalDate }[];
  insights: Insights;
}

// Text for a settle-up reminder sent through the share sheet (decision 8).
// The user picks the app and the person; MoniSplit never sends anything itself.
// payLines are ready-made "Pay via Venmo: <link>" lines, present only when the sender is the one owed and has saved handles.
export type ReminderTone = 'friendly' | 'tripOver' | 'gentle';
export const REMINDER_TONES: readonly ReminderTone[] = ['friendly', 'tripOver', 'gentle'];
export const reminderToneLabel = (tone: ReminderTone) =>
  tone === 'tripOver' ? tr("Wrapping up") : tone === 'gentle' ? tr("Gentle nudge") : tr("Friendly");
export const reminderMessage = (transfer: TransferRow, amount: string, groupName: string, payLines: readonly string[] = [], tone: ReminderTone = 'friendly') => {
  const a = [transfer.from, transfer.to, amount, groupName];
  const body = tone === 'tripOver' ? tr("Hi {0}, “{3}” has wrapped up. Here's what's left to settle: you owe {1} {2}. Whenever you get a chance, thanks!", a)
    : tone === 'gentle' ? tr("Hi {0}, a quick nudge about “{3}”: {2} to {1} is still open. No rush, and thanks!", a)
    : tr("Hi {0}, MoniSplit shows you owe {1} {2} for “{3}”. Once it's paid, it can be marked as paid in the app.", a);
  return [body, ...payLines].join('\n');
};

// The pay lines a reminder carries for the handles the person owed saved on this phone, ordered for the group's
// currency (UPI first for rupees). Chat apps often don't make a upi:// link tappable, so the UPI ID also goes in as plain
// text the friend can copy into GPay, PhonePe or Paytm.
export function reminderPayLines(handles: PayHandles, transfer: Pick<TransferRow, 'to' | 'amountMinor'>, currencyCode: string, note: string): string[] {
  return methodsFor(handles, currencyCode).flatMap((m) => {
    const link = tr("Pay via {0}: {1}", [payMethodLabel(m), payLink(m, handles[m]!, transfer.amountMinor, currencyCode, note, transfer.to)]);
    return m === 'upi' ? [tr("UPI ID: {0}", [handles.upi!]), link] : [link];
  });
}

// What this account can do about a suggested payment (docs/UX_REFRESH_PLAN.md phase 1). The sender says "I paid" and
// the receiver then confirms it; the receiver confirms money received, which counts straight away; any other editor
// records it as a request for the receiver to confirm. 'mark' is the plain fallback when the receiver has no account
// to ask (the server refuses to file the request, so the copy promises nothing).
export type PaymentRole = 'sender' | 'receiver' | 'ask' | 'mark';
export function paymentRole(x: Pick<TransferRow, 'fromId' | 'toId'>, me: string | null | undefined, receiverLinked: boolean): PaymentRole {
  if (me && x.fromId === me) return 'sender';
  if (me && x.toId === me) return 'receiver';
  return receiverLinked ? 'ask' : 'mark';
}

// The suggested payments this account is part of, largest first: the first is "Your next payment".
export const myTransfers = (transfers: readonly TransferRow[], me: string | null | undefined): TransferRow[] =>
  !me ? [] : transfers.filter((x) => x.fromId === me || x.toId === me).sort((a, b) => b.amountMinor - a.amountMinor);

// A payment recorded on this phone for this pair that waits for its receiver: shown instead of a second "I paid".
export const waitingPaymentFor = (waiting: readonly WaitingRow[], x: Pick<TransferRow, 'fromId' | 'toId'>): WaitingRow | null =>
  waiting.find((w) => !w.removal && w.fromId === x.fromId && w.toId === x.toId) ?? null;

export const categoryLabel = (id: string, custom: ReadonlyMap<string, string>) =>
  (BUILT_IN_CATEGORIES.find((c) => c.id === id) ? tr(BUILT_IN_CATEGORIES.find((c) => c.id === id)!.label) : custom.get(id) ?? id);

function bars(entries: [string, string, number][]): BarRow[] {
  const max = Math.max(1, ...entries.map((e) => e[2]));
  return entries.map(([key, label, minor]) => ({ key, label, minor, fraction: minor / max }));
}

export function buildDashboard(
  summary: GroupSummary,
  participants: readonly ParticipantDoc[],
  accountingStartDate: LocalDate,
  customCategories: ReadonlyMap<string, string> = new Map(),
  expenses: readonly InsightExpense[] = [],
  waiting: readonly WaitingPayment[] = [],
): Dashboard {
  const name = (id: string) => {
    const p = participants.find((x) => x.participantId === id);
    return p ? (p.leftDate ? tr("{0} (left)", [p.displayName]) : p.displayName) : '?';
  };
  const people = [...summary.people.entries()]
    .map(([participantId, t]) => ({ participantId, name: name(participantId), ...t }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.participantId.localeCompare(b.participantId));
  const peopleCount = participants.filter((p) => p.isActive && !p.leftDate).length;
  return {
    totalMinor: summary.totalMinor,
    peopleCount,
    transfers: suggestTransfers(summary.people).map((t) => ({
      fromId: t.fromParticipantId,
      toId: t.toParticipantId,
      from: name(t.fromParticipantId),
      to: name(t.toParticipantId),
      amountMinor: t.amountMinor,
    })),
    waiting: waiting.map((w) => ({ ...w, from: name(w.fromId), to: name(w.toId) })),
    people,
    byCategory: bars(
      [...summary.byCategoryMinor.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([id, minor]) => [id, categoryLabel(id, customCategories), minor]),
    ),
    byDay: bars([...summary.byDateMinor.entries()].sort((a, b) => compareDates(a[0], b[0])).map(([d, minor]) => [d, d, minor])),
    lateJoiners: participants
      .filter((p) => p.joiningPolicy === 'PROSPECTIVE' && compareDates(p.effectiveFromDate, accountingStartDate) > 0)
      .map((p) => ({ participantId: p.participantId, name: p.displayName, from: p.effectiveFromDate }))
      .sort((a, b) => compareDates(a.from, b.from) || a.name.localeCompare(b.name)),
    insights: buildInsights(expenses, peopleCount),
  };
}
