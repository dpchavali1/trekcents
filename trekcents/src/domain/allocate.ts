// Per-expense share allocation with join-date eligibility (spec 4.2, 5.1, 5.3).
import { compareDates, nextDay, type LocalDate } from './dates';

export type JoiningPolicy = 'PROSPECTIVE' | 'RETROACTIVE';
// Share modes keep their numbers in `splitShares`: EXACT is minor units of the original currency (summing to
// originalAmountMinor), PERCENT a decimal string (summing to exactly 100), WEIGHTED whole-number shares.
export type ShareMode = 'EXACT' | 'PERCENT' | 'WEIGHTED';
export type SplitMode = 'AUTO_ELIGIBLE' | 'EXPLICIT_EQUAL' | ShareMode;

export interface SplitShare {
  participantId: string;
  value: number | string;
}

// One person's part of the bill, in minor units of the original currency. All of them sum to originalAmountMinor.
export interface PayerContribution {
  participantId: string;
  amountMinor: number;
}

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
  splitShares?: readonly SplitShare[] | null;
  // Several people paid. Absent for one payer; payerParticipantId is then the largest contributor.
  payerContributions?: readonly PayerContribution[] | null;
  originalAmountMinor?: number;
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
  | { code: 'UNSUPPORTED_SHAPE'; expenseId: string }
  // splitShares that do not add up, repeat a person or hold a value its mode does not allow.
  | { code: 'BAD_SHARES'; expenseId: string }
  // payerContributions that do not add up, repeat a person, or leave out payerParticipantId.
  | { code: 'BAD_PAYERS'; expenseId: string }
  // A negative amount to split: the leftover loop only hands out units, so the parts would not sum to it.
  | { code: 'NEGATIVE_AMOUNT' }
  | { code: 'INVALID_AMOUNT' }
  | { code: 'BAD_WEIGHTS' };

export class AllocationFailure extends Error {
  constructor(readonly detail: AllocationError) {
    super(detail.code);
  }
}

// Fail closed (docs/HIGH_VALUE_FEATURES_PHASE0.md 0.5 #2): an expense saved by a newer app with a split mode or
// split/payer fields this version does not understand must not be read as an equal split. Balances refuse it and
// editing is blocked, so an old app neither shows wrong numbers nor saves over the newer fields.
const EQUAL_MODES: ReadonlySet<string> = new Set<SplitMode>(['AUTO_ELIGIBLE', 'EXPLICIT_EQUAL']);
const SHARE_MODES: ReadonlySet<string> = new Set<ShareMode>(['EXACT', 'PERCENT', 'WEIGHTED']);
// Fields a newer app may add that this version must refuse (none today; payerContributions is read since E4).
const NEWER_FIELDS: readonly string[] = [];
const absent = (v: unknown) => v === undefined || v === null;

export const isShareMode = (mode: string): mode is ShareMode => SHARE_MODES.has(mode);

export function isSupportedShape(e: object): boolean {
  const doc = e as Record<string, unknown>;
  if (!NEWER_FIELDS.every((k) => absent(doc[k]))) return false;
  if (!absent(doc.payerContributions) && !Array.isArray(doc.payerContributions)) return false;
  const mode = doc.splitMode as string;
  return EQUAL_MODES.has(mode) ? absent(doc.splitShares) : SHARE_MODES.has(mode) && Array.isArray(doc.splitShares);
}

export function assertSupportedShape(e: { expenseId: string }): void {
  if (!isSupportedShape(e)) throw new AllocationFailure({ code: 'UNSUPPORTED_SHAPE', expenseId: e.expenseId });
}

// Retroactive sharing always starts at the group's accounting start date.
export function effectiveFrom(p: Participant, accountingStartDate: LocalDate): LocalDate {
  return p.joiningPolicy === 'RETROACTIVE' ? accountingStartDate : p.effectiveFromDate;
}

// An expense dated before the group started (a late entry) is treated as happening on the start date for who may pay
// and who shares; the date itself is kept as entered.
export const eligibilityDate = (expenseDate: LocalDate, accountingStartDate: LocalDate): LocalDate =>
  compareDates(expenseDate, accountingStartDate) < 0 ? accountingStartDate : expenseDate;

export const hasLeft =(p: Participant, date: LocalDate) => p.leftDate != null && compareDates(date, p.leftDate) >= 0;

// Use the same membership rules in the editor, receipt itemization and balances.
export function automaticallyShares(p: Participant, expenseDate: LocalDate, accountingStartDate: LocalDate): boolean {
  const on = eligibilityDate(expenseDate, accountingStartDate);
  return compareDates(effectiveFrom(p, accountingStartDate), on) <= 0 && !hasLeft(p, on);
}

// The people an expense editor lists: everyone still in the group on the expense's date, plus anyone the saved expense
// already names (payer, chosen people, shares, contributions). Filtering by today's membership would hide a departed
// person's saved amount on an older expense, leaving it in the form with no field to change it.
export function editorParticipants<P extends Participant & { isActive?: boolean }>(
  participants: readonly P[], date: LocalDate, accountingStartDate: LocalDate, saved?: Partial<Expense> | null,
): P[] {
  const named = new Set<string>([
    ...(saved?.payerParticipantId ? [saved.payerParticipantId] : []),
    ...(saved?.explicitParticipantIds ?? []),
    ...(saved?.splitShares ?? []).map((s) => s.participantId),
    ...(saved?.payerContributions ?? []).map((c) => c.participantId),
  ]);
  const on = eligibilityDate(date, accountingStartDate);
  return participants.filter((p) => named.has(p.participantId) || (p.isActive !== false && !hasLeft(p, on)));
}

// Code-unit order, never locale order, so every platform agrees.
const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const PERCENT = /^(\d{1,3})(?:\.(\d{1,8}))?$/;

// Weight per sharing participant, in ID order. Zero entries are left out: they are not in the split.
function shareWeights(expense: Expense, participants: readonly Participant[]): Map<string, bigint> {
  const bad = () => new AllocationFailure({ code: 'BAD_SHARES', expenseId: expense.expenseId });
  const known = new Set(participants.map((p) => p.participantId));
  const seen = new Set<string>();
  for (const s of expense.splitShares ?? []) {
    if (typeof s?.participantId !== 'string' || seen.has(s.participantId)) throw bad();
    if (!known.has(s.participantId)) throw new AllocationFailure({ code: 'UNKNOWN_PARTICIPANT', participantId: s.participantId });
    seen.add(s.participantId);
  }
  const shares = [...(expense.splitShares ?? [])].sort((a, b) => byId(a.participantId, b.participantId));
  let weights: bigint[];
  let expected: bigint | null = null;
  if (expense.splitMode === 'PERCENT') {
    // Exact decimals, never floats: scale every value to the most decimal places used.
    const parts = shares.map((s) => (typeof s.value === 'string' ? PERCENT.exec(s.value) : null));
    if (parts.some((m) => !m)) throw bad();
    const places = Math.max(0, ...parts.map((m) => (m![2] ?? '').length));
    weights = parts.map((m) => BigInt(m![1] + (m![2] ?? '').padEnd(places, '0')));
    expected = 100n * 10n ** BigInt(places);
  } else {
    if (shares.some((s) => typeof s.value !== 'number' || !Number.isSafeInteger(s.value) || s.value < 0)) throw bad();
    weights = shares.map((s) => BigInt(s.value));
    if (expense.splitMode === 'EXACT') {
      if (!Number.isSafeInteger(expense.originalAmountMinor)) throw bad();
      expected = BigInt(expense.originalAmountMinor!);
    }
  }
  if (expected !== null && weights.reduce((a, b) => a + b, 0n) !== expected) throw bad();
  const out = new Map(shares.flatMap((s, i) => (weights[i] > 0n ? [[s.participantId, weights[i]] as const] : [])));
  if (!out.size) throw new AllocationFailure({ code: 'EMPTY_SPLIT' });
  return out;
}

function splitWeights(
  expense: Expense,
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): Map<string, bigint> {
  assertSupportedShape(expense);
  if (isShareMode(expense.splitMode)) return shareWeights(expense, participants);
  let ids: string[];
  if (expense.splitMode === 'EXPLICIT_EQUAL') {
    const known = new Set(participants.map((p) => p.participantId));
    ids = [...new Set(expense.explicitParticipantIds ?? [])];
    const unknown = ids.find((id) => !known.has(id));
    if (unknown) throw new AllocationFailure({ code: 'UNKNOWN_PARTICIPANT', participantId: unknown });
  } else {
    ids = participants
      .filter((p) => automaticallyShares(p, expense.expenseDate, accountingStartDate))
      .map((p) => p.participantId);
  }
  if (!ids.length) throw new AllocationFailure({ code: 'EMPTY_SPLIT' });
  return new Map(ids.sort(byId).map((id) => [id, 1n]));
}

// Everyone who shares the expense (a non-zero share), in ID order.
export function splitParticipantIds(
  expense: Expense,
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): string[] {
  return [...splitWeights(expense, participants, accountingStartDate).keys()];
}

// The payer-date rule cannot be overridden, even for explicit splits. Every contributor must pass it.
export function payerError(
  expense: Expense,
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): AllocationError | null {
  const on = eligibilityDate(expense.expenseDate, accountingStartDate);
  for (const id of payerIds(expense)) {
    const payer = participants.find((p) => p.participantId === id);
    if (!payer || hasLeft(payer, on)) return { code: 'UNKNOWN_PAYER', participantId: id };
    const from = effectiveFrom(payer, accountingStartDate);
    if (compareDates(on, from) < 0) {
      return { code: 'PAYER_BEFORE_JOIN', participantId: payer.participantId, effectiveFromDate: from };
    }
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
    let involved = payerIds(e).includes(personId);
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

// Integer group-currency minor units by largest remainder: each person gets floor(amount × weight / total), then the
// leftover units go one each to the largest fractional parts, ties to the lowest ID. The parts always sum to amount.
export function largestRemainder(amountMinor: number, weights: ReadonlyMap<string, bigint>): Map<string, number> {
  // This exported primitive is used by both expense allocation and multi-payer conversion. Validate even when
  // callers normally parse amounts/shares first: corrupt cached records must never turn into a divide-by-zero
  // or an imprecise allocation that appears to balance.
  if (!Number.isSafeInteger(amountMinor)) throw new AllocationFailure({ code: 'INVALID_AMOUNT' });
  if (amountMinor < 0) throw new AllocationFailure({ code: 'NEGATIVE_AMOUNT' });
  if (!weights.size || [...weights.values()].some((w) => typeof w !== 'bigint' || w < 0n)) {
    throw new AllocationFailure({ code: 'BAD_WEIGHTS' });
  }
  const amount = BigInt(amountMinor);
  const total = [...weights.values()].reduce((a, b) => a + b, 0n);
  if (total === 0n) throw new AllocationFailure({ code: 'BAD_WEIGHTS' });
  // Sorting here (not just at callers) makes equal-remainder tie-breaks independent of input Map order.
  const rows = [...weights].sort(([a], [b]) => byId(a, b)).map(([id, w], i) => ({ id, i, share: (amount * w) / total, rest: (amount * w) % total }));
  let left = amount - rows.reduce((a, r) => a + r.share, 0n);
  for (const r of [...rows].sort((x, y) => (y.rest > x.rest ? 1 : y.rest < x.rest ? -1 : x.i - y.i))) {
    if (left <= 0n) break;
    r.share += 1n;
    left -= 1n;
  }
  return new Map(rows.map((r) => [r.id, Number(r.share)]));
}

// Shares of the converted amount. With equal weights every fraction ties, so leftovers go to the lowest IDs as they
// always have.
export function allocate(
  expense: Expense,
  participants: readonly Participant[],
  accountingStartDate: LocalDate,
): Map<string, number> {
  return largestRemainder(expense.convertedGroupAmountMinor, splitWeights(expense, participants, accountingStartDate));
}

// Everyone named as paying (payerParticipantId first), without checking the amounts. Never throws: for filters,
// labels and date rules.
export function payerIds(expense: Pick<Expense, 'payerParticipantId' | 'payerContributions'>): string[] {
  const more = Array.isArray(expense.payerContributions)
    ? expense.payerContributions.filter((c) => typeof c?.participantId === 'string' && c.amountMinor !== 0).map((c) => c.participantId)
    : [];
  return [...new Set([expense.payerParticipantId, ...more])];
}

// What each payer paid, in group-currency minor units summing to convertedGroupAmountMinor. Contributions are
// converted in proportion, like EXACT shares. Zero contributions are left out.
export function paidAmounts(expense: Expense, participants: readonly Participant[]): Map<string, number> {
  assertSupportedShape(expense);
  if (absent(expense.payerContributions)) return new Map([[expense.payerParticipantId, expense.convertedGroupAmountMinor]]);
  const bad = () => new AllocationFailure({ code: 'BAD_PAYERS', expenseId: expense.expenseId });
  const known = new Set(participants.map((p) => p.participantId));
  const seen = new Set<string>();
  const list = [...expense.payerContributions!];
  for (const c of list) {
    if (typeof c?.participantId !== 'string' || seen.has(c.participantId)) throw bad();
    if (!Number.isSafeInteger(c.amountMinor) || c.amountMinor < 0) throw bad();
    if (!known.has(c.participantId)) throw new AllocationFailure({ code: 'UNKNOWN_PAYER', participantId: c.participantId });
    seen.add(c.participantId);
  }
  if (!Number.isSafeInteger(expense.originalAmountMinor)) throw bad();
  if (list.reduce((a, c) => a + BigInt(c.amountMinor), 0n) !== BigInt(expense.originalAmountMinor!)) throw bad();
  const weights = new Map(list
    .filter((c) => c.amountMinor > 0)
    .sort((a, b) => byId(a.participantId, b.participantId))
    .map((c) => [c.participantId, BigInt(c.amountMinor)] as const));
  if (!weights.has(expense.payerParticipantId)) throw bad();
  return largestRemainder(expense.convertedGroupAmountMinor, weights);
}
