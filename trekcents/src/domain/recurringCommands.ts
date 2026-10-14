// Shared strict request parsing for recurring-expense templates (roadmap G, docs/RECURRING_PLAN.md). A template is a
// prefill for the add-expense form plus a schedule; each occurrence becomes an ordinary expense with the id
// occurrenceExpenseId(recurringId, date), checked by the normal expense rules when it is added.
import { currencyExponent, isCurrencyCode } from './currencies';
import { EXPENSE_LIMITS } from './expenseCommands';
import { date, id, int, isId, LIMITS, oneOf, record, text, ValidationError, type Rec } from './groupCommands';
import { maxMinor } from './money';
import { FREQUENCIES, isMonthEnd, isRule, MAX_INTERVALS, type Frequency } from './recurrence';
import type { LocalDate } from './dates';

// V1 templates split equally: the amount can change from one occurrence to the next, so fixed shares don't fit.
export const RECURRING_SPLIT_MODES = ['AUTO_ELIGIBLE', 'EXPLICIT_EQUAL'] as const;
export type RecurringSplitMode = (typeof RECURRING_SPLIT_MODES)[number];
// Leaves room for "-YYYYMMDD" inside the 64-character id rule.
export const RECURRING_ID_MAX = 55;
export const MAX_RECURRING = 50; // live templates per group

export interface RecurringFields {
  recurringId: string;
  description: string;
  originalAmountMinor: number;
  originalCurrencyCode: string;
  payerParticipantId: string;
  splitMode: RecurringSplitMode;
  explicitParticipantIds?: string[]; // EXPLICIT_EQUAL only; deduplicated and sorted
  categoryId: string;
  frequency: Frequency;
  interval: number;
  startDate: LocalDate;
  endDate: LocalDate | null;
  doneThrough: LocalDate | null; // occurrences on or before this were skipped or handled; moved only by Skip
}

export const RECURRING_FIELDS = [
  'recurringId', 'description', 'originalAmountMinor', 'originalCurrencyCode', 'payerParticipantId', 'splitMode',
  'explicitParticipantIds', 'categoryId', 'frequency', 'interval', 'startDate', 'endDate', 'doneThrough',
] as const;

const nullableDate = (r: Rec, k: string): LocalDate | null => (r[k] === null ? null : date(r, k));

export function parseRecurringFields(v: unknown): RecurringFields {
  const r = record(v, RECURRING_FIELDS, 'recurring');
  const recurringId = id(r, 'recurringId');
  if (recurringId.length > RECURRING_ID_MAX) throw new ValidationError('recurringId');
  const code = r.originalCurrencyCode;
  if (typeof code !== 'string' || !isCurrencyCode(code)) throw new ValidationError('originalCurrencyCode');
  const splitMode = oneOf(r, 'splitMode', RECURRING_SPLIT_MODES);
  let explicitParticipantIds: string[] | undefined;
  if (splitMode === 'EXPLICIT_EQUAL') {
    const ids = r.explicitParticipantIds;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > LIMITS.participants || !ids.every(isId)) throw new ValidationError('explicitParticipantIds');
    explicitParticipantIds = [...new Set(ids as string[])].sort();
  } else if (r.explicitParticipantIds !== undefined) throw new ValidationError('explicitParticipantIds');
  const frequency = oneOf(r, 'frequency', FREQUENCIES);
  const out: RecurringFields = {
    recurringId,
    description: text(r, 'description', EXPENSE_LIMITS.description),
    originalAmountMinor: int(r, 'originalAmountMinor', 1, maxMinor(currencyExponent(code))),
    originalCurrencyCode: code,
    payerParticipantId: id(r, 'payerParticipantId'),
    splitMode,
    ...(explicitParticipantIds && { explicitParticipantIds }),
    categoryId: id(r, 'categoryId'),
    frequency,
    interval: int(r, 'interval', 1, MAX_INTERVALS[frequency]),
    startDate: date(r, 'startDate'),
    endDate: nullableDate(r, 'endDate'),
    doneThrough: nullableDate(r, 'doneThrough'),
  };
  if (frequency === 'MONTHLY_LAST_DAY' && !isMonthEnd(out.startDate)) throw new ValidationError('startDate');
  if (!isRule(out)) throw new ValidationError('endDate');
  return out;
}

const base = (r: Rec) => ({ operationId: id(r, 'operationId'), groupId: id(r, 'groupId') });

export function parseCreateRecurring(v: unknown) {
  const r = record(v, ['operationId', 'groupId', 'recurring']);
  return { ...base(r), recurring: parseRecurringFields(r.recurring) };
}

// Either the whole template again (edit, Skip, Stop) or `archive: true` (Remove).
export function parseUpdateRecurring(v: unknown):
  { operationId: string; groupId: string; recurringId: string; expectedRevision: number } & ({ recurring: RecurringFields } | { archive: true }) {
  const r = record(v, ['operationId', 'groupId', 'recurringId', 'expectedRevision', 'recurring', 'archive']);
  if ((r.recurring === undefined) === (r.archive === undefined)) throw new ValidationError('recurring/archive');
  if (r.archive !== undefined && r.archive !== true) throw new ValidationError('archive');
  const head = { ...base(r), recurringId: id(r, 'recurringId'), expectedRevision: int(r, 'expectedRevision', 1, Number.MAX_SAFE_INTEGER) };
  if (r.archive === true) return { ...head, archive: true };
  const recurring = parseRecurringFields(r.recurring);
  if (recurring.recurringId !== head.recurringId) throw new ValidationError('recurringId');
  return { ...head, recurring };
}

// The people a template names must be in the group (they may have left since; adding an occurrence checks dates).
export function recurringPeopleProblem(f: RecurringFields, participantIds: ReadonlySet<string>): 'payerParticipantId' | 'explicitParticipantIds' | null {
  if (!participantIds.has(f.payerParticipantId)) return 'payerParticipantId';
  if (f.explicitParticipantIds?.some((p) => !participantIds.has(p))) return 'explicitParticipantIds';
  return null;
}
