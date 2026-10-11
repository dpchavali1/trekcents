// Per-expense share allocation with join-date eligibility (spec 4.2, 5.1, 5.3).
import { compareDates, type LocalDate } from './dates';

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
  | { code: 'PAYER_BEFORE_JOIN'; participantId: string; effectiveFromDate: LocalDate };

export class AllocationFailure extends Error {
  constructor(readonly detail: AllocationError) {
    super(detail.code);
  }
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
