// Turns audit entries (src/domain/history.ts) into the sentences the History sheet shows:
// who did it, when, and what each changed field went from and to.
import type { Category } from '../../domain/categories';
import { diffExpense, type HistoryEntry } from '../../domain/history';
import type { ExpenseDoc, ParticipantDoc } from '../../domain/schema';
import { tr } from '../../i18n/index';
import { formatMoney } from '../../i18n/money';
import { categoryLabel, payerLabelOf, splitLabelOf } from '../expenses/ExpenseForm';

export interface HistoryContext {
  me: string | null;
  people: readonly Pick<ParticipantDoc, 'participantId' | 'displayName' | 'claimedByUid'>[];
  currencyCode: string;
  categories?: readonly Category[];
}

// "You", the person this account said it is ("This is me"), or a member who hasn't said yet.
export function whoName(uid: string, ctx: Pick<HistoryContext, 'me' | 'people'>): string {
  if (ctx.me && uid === ctx.me) return tr('You');
  return ctx.people.find((p) => p.claimedByUid === uid)?.displayName ?? tr('A member');
}

export function whenLabel(at: number, now: number): string {
  const min = Math.floor((now - at) / 60_000);
  if (min < 1) return tr('Just now');
  if (min < 60) return tr('{0} min ago', [min]);
  if (min < 24 * 60) return tr('{0} h ago', [Math.floor(min / 60)]);
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const HEADLINES = {
  EXPENSE_CREATED: '{0} added “{1}”',
  EXPENSE_UPDATED: '{0} changed “{1}”',
  EXPENSE_DELETED: '{0} deleted “{1}”',
  EXPENSE_RESTORED: '{0} restored “{1}”',
} as const;

export function headline(e: HistoryEntry, ctx: HistoryContext, fallbackDescription?: string): string {
  if (e.type === 'GROUP_RENAMED') return tr('{0} renamed the group', [whoName(e.actorUid, ctx)]);
  if (e.type === 'GROUP_DESCRIPTION_CHANGED') {
    return e.after?.description ? tr('{0} changed what the group is for', [whoName(e.actorUid, ctx)]) : tr('{0} removed the group description', [whoName(e.actorUid, ctx)]);
  }
  const description = e.after?.description ?? e.before?.description ?? fallbackDescription ?? tr('an expense');
  return tr(HEADLINES[e.type], [whoName(e.actorUid, ctx), description]);
}

// One line per changed field, "Amount: ₹1,200.00 → ₹1,500.00". Older entries only know the amount.
export function changeLines(e: HistoryEntry, ctx: HistoryContext): string[] {
  const money = (v: unknown) => (typeof v === 'number' ? formatMoney(v, ctx.currencyCode) : '?');
  // A change of shares alone may not carry the currency the amounts are in.
  const currency = e.after?.originalCurrencyCode ?? e.before?.originalCurrencyCode ?? ctx.currencyCode;
  const split = (d: Partial<ExpenseDoc>) => splitLabelOf({ ...d, originalCurrencyCode: d.originalCurrencyCode ?? currency }, ctx.people);
  // One name, or each payer's amount when several paid.
  const payer = (d?: Partial<ExpenseDoc> | null) => (d?.payerParticipantId
    ? payerLabelOf({ payerParticipantId: d.payerParticipantId, payerContributions: d.payerContributions, originalCurrencyCode: d.originalCurrencyCode ?? currency }, ctx.people)
    : '?');
  if (e.type === 'GROUP_RENAMED') return [tr('Name: “{0}” → “{1}”', [e.before?.name ?? '?', e.after?.name ?? '?'])];
  if (e.type === 'GROUP_DESCRIPTION_CHANGED') return e.after?.description ? [tr('Now: “{0}”', [e.after.description])] : [];
  if (e.type === 'EXPENSE_CREATED' && e.after?.convertedGroupAmountMinor !== undefined) {
    return [e.after.payerParticipantId
      ? tr('{0}, paid by {1}', [money(e.after.convertedGroupAmountMinor), payer(e.after)])
      : money(e.after.convertedGroupAmountMinor)];
  }
  if (e.type !== 'EXPENSE_UPDATED') return [];
  return diffExpense(e.before, e.after).map((c) => {
    switch (c.field) {
      case 'description': return tr('Description: “{0}” → “{1}”', [String(c.before), String(c.after)]);
      case 'amount': return tr('Amount: {0} → {1}', [money(c.before), money(c.after)]);
      case 'payer': return tr('Paid by: {0} → {1}', [payer(e.before), payer(e.after)]);
      case 'date': return tr('Date: {0} → {1}', [String(c.before), String(c.after)]);
      case 'category': return tr('Category: {0} → {1}', [categoryLabel(String(c.before), ctx.categories), categoryLabel(String(c.after), ctx.categories)]);
      case 'split': return tr('Split: {0} → {1}', [split(e.before!), split(e.after!)]);
      case 'photo': return c.after ? tr('Bill photo added') : tr('Bill photo removed');
    }
  });
}
