import { tr } from '../../i18n/core'; // core, not index: the web app shares this file
// Recurring expenses on the phone (roadmap G4, docs/RECURRING_PLAN.md): between a template and the add-expense form,
// and the Skip / Stop changes. Pure; the sheets render these.
import { compareDates, type LocalDate } from '../../domain/dates';
import type { ExpenseInput } from '../../data/repo';
import { minorToDecimalString } from '../../domain/money';
import { isRule, monthEndOf, nextAfter, type Frequency } from '../../domain/recurrence';
import { RECURRING_FIELDS, type RecurringFields } from '../../domain/recurringCommands';
import type { RecurringDoc } from '../../domain/schema';
import { dateLabel } from '../format';
import { isSettlement } from '../../domain/settle';
import { emptyEntry, entryFromExpense, type EntryContext, type EntryState } from '../expenses/entryForm';

// The template as the commands take it (drops revision, authors and archivedAt).
export function fieldsOf(doc: RecurringDoc): RecurringFields {
  const out: Record<string, unknown> = {};
  for (const k of RECURRING_FIELDS) if (doc[k] !== undefined) out[k] = doc[k];
  return out as unknown as RecurringFields;
}

// The add-expense form for one occurrence, or the template editor (date = start date). A foreign-currency template
// still needs the rate typed in, as any expense does.
export function entryFromTemplate(t: RecurringFields, date: LocalDate, groupCurrency: string): EntryState {
  const foreign = t.originalCurrencyCode !== groupCurrency;
  return {
    ...emptyEntry(date, t.payerParticipantId),
    amountText: minorToDecimalString(t.originalAmountMinor, t.originalCurrencyCode),
    paidCurrency: foreign ? t.originalCurrencyCode : null,
    description: t.description,
    chosenCategoryId: t.categoryId,
    splitIds: t.splitMode === 'EXPLICIT_EQUAL' ? [...(t.explicitParticipantIds ?? [])] : null,
  };
}

export interface Schedule { frequency: Frequency; interval: number }

// A validated form plus a schedule, as a template; null when the split or payers are not equal (V1 templates split
// equally, since the amount can change between occurrences). Edits keep the end date and what was skipped.
// "Repeat this expense": the template editor opened from an existing expense, starting at its next monthly date so the
// expense already entered is not due again. Null for repayments and shapes a template cannot hold (several payers,
// unequal splits).
export function seedFromExpense(e: ExpenseInput, ctx: EntryContext): EntryState | null {
  if (isSettlement(e) || !templateFromEntry(e, { frequency: 'MONTHLY', interval: 1 }, 'probe')) return null;
  const next = nextAfter({ frequency: 'MONTHLY', interval: 1, startDate: e.expenseDate, endDate: null }, e.expenseDate);
  return next ? { ...entryFromExpense(e, ctx), chosenCategoryId: e.categoryId, receiptId: null, expenseDate: next } : null;
}

export function templateFromEntry(
  e: Omit<ExpenseInput, 'expenseId'>,
  schedule: Schedule,
  recurringId: string,
  kept: { endDate: LocalDate | null; doneThrough: LocalDate | null } = { endDate: null, doneThrough: null },
): RecurringFields | null {
  if ((e.splitMode !== 'AUTO_ELIGIBLE' && e.splitMode !== 'EXPLICIT_EQUAL') || e.payerContributions?.length) return null;
  const start = schedule.frequency === 'MONTHLY_LAST_DAY' ? monthEndOf(e.expenseDate) : e.expenseDate;
  const endDate = kept.endDate && compareDates(kept.endDate, start) >= 0 ? kept.endDate : null;
  return {
    recurringId,
    description: e.description,
    originalAmountMinor: e.originalAmountMinor,
    originalCurrencyCode: e.originalCurrencyCode,
    payerParticipantId: e.payerParticipantId,
    splitMode: e.splitMode,
    ...(e.splitMode === 'EXPLICIT_EQUAL' && { explicitParticipantIds: [...(e.explicitParticipantIds ?? [])] }),
    categoryId: e.categoryId,
    frequency: schedule.frequency,
    interval: schedule.interval,
    // The last-day rule's first occurrence is itself a month end: the end of the month the form's date is in.
    startDate: schedule.frequency === 'MONTHLY_LAST_DAY' ? monthEndOf(e.expenseDate) : e.expenseDate,
    endDate,
    doneThrough: kept.doneThrough,
  };
}

// Skip: this occurrence and every earlier one are handled.
export const skipThrough = (t: RecurringFields, date: LocalDate): RecurringFields => ({
  ...t,
  doneThrough: t.doneThrough && compareDates(t.doneThrough, date) > 0 ? t.doneThrough : date,
});

// Stop: nothing after today. Not possible before the first occurrence (the end can't precede the start); Remove then.
export const canStop = (t: RecurringFields, today: LocalDate) =>
  compareDates(t.startDate, today) <= 0 && (t.endDate == null || compareDates(t.endDate, today) > 0);
export const stopAfter = (t: RecurringFields, today: LocalDate): RecurringFields => ({ ...t, endDate: today });

// The next occurrence after today (and after anything skipped), or null when the schedule has ended.
export function nextOccurrence(t: RecurringFields, today: LocalDate): LocalDate | null {
  const from = t.doneThrough && compareDates(t.doneThrough, today) > 0 ? t.doneThrough : today;
  return nextAfter(t, from);
}

export function scheduleLabel(s: Schedule): string {
  const n = s.interval;
  if (s.frequency === 'DAILY') return n === 1 ? tr("Every day") : tr("Every {0} days", [n]);
  if (s.frequency === 'MONTHLY_LAST_DAY') return n === 1 ? tr("Last day of every month") : tr("Last day of every {0} months", [n]);
  if (s.frequency === 'WEEKLY') return n === 1 ? tr("Every week") : tr("Every {0} weeks", [n]);
  if (s.frequency === 'MONTHLY') return n === 1 ? tr("Every month") : tr("Every {0} months", [n]);
  return n === 1 ? tr("Every year") : tr("Every {0} years", [n]);
}

// "Every month · next 1 Nov 2026" or "Every month · ended 4 Oct 2026".
export function templateSummary(t: RecurringFields, today: LocalDate): string {
  if (!isRule(t)) return tr("Needs a newer version of MoniSplit to show its dates.");
  const next = nextOccurrence(t, today);
  if (next) return `${scheduleLabel(t)} · ${tr("next {0}", [dateLabel(next)])}`;
  return `${scheduleLabel(t)} · ${t.endDate ? tr("ended {0}", [dateLabel(t.endDate)]) : tr("no more dates")}`;
}
