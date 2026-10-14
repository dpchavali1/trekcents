// Per-expense share allocation with join-date eligibility (spec 4.2, 5.1, 5.3).
import { compareDates, nextDay, type LocalDate } from './dates';

export type JoiningPolicy = 'PROSPECTIVE' | 'RETROACTIVE';
export type SplitMode = 'AUTO_ELIGIBLE' | 'EXPLICIT_EQUAL';

export interface Participant {
  participantId: string;
  displayName: string;
  effectiveFromDate: LocalDate;
  joiningPolicy: JoiningPolicy;
  // First day this person no longer shares automatically (they left or were removed); history before it is untouched.
  leftDate?: LocalDate;
}

export interface Expense {
  expenseId: string;
  expenseDate: LocalDate;
  payerParticipantId: string;
  splitMode: SplitMode;
  explicitParticipantIds?: readonly string[];
  convertedGroupAmountMinor: number;
  categoryId?: string;
  deletedAt?: unknown;
}

export type AllocationError =
  | { code: 'EMPTY_SPLIT' }
  | { code: 'UNKNOWN_PARTICIPANT'; participantId: string }
  | { code: 'UNKNOWN_PAYER'; participantId: string }
  | { code: 'PAYER_BEFORE_JOIN'; participantId: string; effectiveFromDate: LocalDate }
  // Written by a newer app (a split mode or field this version does not know). Never guessed at: see isSupportedShape.
  | { code: 'UNSUPPORTED_SHAPE'; expenseId: string };

export class AllocationFailure extends Error {
  constructor(readonly detail: AllocationError) {
    super(detail.code);
  }
}

// Fail closed (docs/HIGH_VALUE_FEATURES_PHASE0.md 0.5 #2): an expense saved by a newer app with a split mode or
// split/payer fields this version does not understand must not be read as an equal split. Balances refuse it and
// editing is blocked, so an old app neither shows wrong numbers nor saves over the newer fields.
const SPLIT_MODES: ReadonlySet<string> = new Set<SplitMode>(['AUTO_ELIGIBLE', 'EXPLICIT_EQUAL']);
const NEWER_FIELDS = ['splitShares', 'payerContributions'] as const;

export function isSupportedShape(e: object): boolean {
  const doc = e as Record<string, unknown>;
  return SPLIT_MODES.has(doc.splitMode as string) && NEWER_FIELDS.every((k) => doc[k] === undefined || doc[k] === null);
}

export function assertSupportedShape(e: { expenseId: string }): void {
  if (!isSupportedShape(e)) throw new AllocationFailure({ code: 'UNSUPPORTED_SHAPE', expenseId: e.expenseId });
}

// Retroactive sharing always starts at the group's accounting start date.
export function effectiveFrom(p: Participant, accountingStartDate: LocalDate): LocalDate {
  return p.joiningPolicy === 'RETROACTIVE' ? accountingStartDate : p.effectiveFromDate;
}

export const hasLeft = (p: Participant, date: LocalDate) => p.leftDate != null && compareDates(date, p.leftDate) >= 0;

// Code-unit order, never locale order, so every platform agrees.
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function splitParticipantIds(
  expense: Expense,
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): string[] {
  assertSupportedShape(expense);
  let ids: string[];
  if (expense.splitMode === 'EXPLICIT_EQUAL') {
    const known = new Set(participants.map((p) => p.participantId));
    ids = [...new Set(expense.explicitParticipantIds ?? [])];
    const unknown = ids.find((id) => !known.has(id));
    if (unknown) throw new AllocationFailure({ code: 'UNKNOWN_PARTICIPANT', participantId: unknown });
  } else {
    ids = participants
      .filter((p) => compareDates(effectiveFrom(p, accountingStartDate), expense.expenseDate) <= 0 && !hasLeft(p, expense.expenseDate))
      .map((p) => p.participantId);
  }
  if (!ids.length) throw new AllocationFailure({ code: 'EMPTY_SPLIT' });
  return ids.sort(byId);
}

// The payer-date rule cannot be overridden, even for explicit splits.
export function payerError(
  expense: Expense,
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): AllocationError | null {
  const payer = participants.find((p) => p.participantId === expense.payerParticipantId);
  if (!payer || hasLeft(payer, expense.expenseDate)) return { code: 'UNKNOWN_PAYER', participantId: expense.payerParticipantId };
  const from = effectiveFrom(payer, accountingStartDate);
  if (compareDates(expense.expenseDate, from) < 0) {
    return { code: 'PAYER_BEFORE_JOIN', participantId: payer.participantId, effectiveFromDate: from };
  }
  return null;
}

// The first day a person who stops sharing now (leaves, or is removed) is left out of automatic splits. It is today, or
// the day after the last saved expense (deleted ones too, they can be restored) that they paid or share, so no saved
// allocation changes. `alsoDates` protects entries about to be written. Later-dated expenses are the "future".
export function participationBoundary(
  personId: string,
  expenses: readonly Expense[],
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
  today: LocalDate,
  alsoDates: readonly LocalDate[] = [],
): LocalDate {
  let boundary = today;
  const bump = (d: LocalDate) => { if (compareDates(d, boundary) >= 0) boundary = nextDay(d); };
  alsoDates.forEach(bump);
  for (const e of expenses) {
    if (compareDates(e.expenseDate, boundary) < 0) continue;
    let involved = e.payerParticipantId === personId;
    if (!involved) {
      try { involved = splitParticipantIds(e, participants, accountingStartDate).includes(personId); } catch { /* unreadable: not theirs */ }
    }
    if (involved) bump(e.expenseDate);
  }
  return boundary;
}

// The first saved expense whose split differs between two versions of the participants, or null. Used to prove a
// participation change leaves history alone, and to find what a join-date change touches.
export function changedAllocations(
  expenses: readonly Expense[], before: readonly Participant[], after: readonly Participant[], accountingStartDate: LocalDate,
): { expense: Expense; before: string[] | null; after: string[] | null }[] {
  const ids = (e: Expense, ps: readonly Participant[]) => {
    try { return splitParticipantIds(e, ps, accountingStartDate); } catch { return null; }
  };
  return expenses.flatMap((expense) => {
    const [a, b] = [ids(expense, before), ids(expense, after)];
    return JSON.stringify(a) === JSON.stringify(b) ? [] : [{ expense, before: a, after: b }];
  });
}

// Equal split in integer minor units. Leftover units go one each to the
// lowest participant IDs, so shares always sum to the expense amount.
export function allocate(
  expense: Expense,
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): Map<string, number> {
  const ids = splitParticipantIds(expense, participants, accountingStartDate);
  const amount = expense.convertedGroupAmountMinor;
  const base = Math.floor(amount / ids.length);
  const remainder = amount - base * ids.length;
  return new Map(ids.map((id, i) => [id, base + (i < remainder ? 1 : 0)]));
}
