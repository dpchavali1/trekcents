// Request contract for expense commands (spec 4.1, 4.2, 6.3, 8.3). The app's
// transport builds these from outbox rows and Cloud Functions re-validate
// them with the same parsers; checkExpenseInGroup needs the group and its
// participants, so the server runs it inside the command's transaction.
import {
  AllocationFailure, eligibilityDate, hasLeft, isShareMode, paidAmounts, payerError, splitParticipantIds, type Participant, type PayerContribution,
  type SplitMode, type SplitShare,
} from './allocate';
import { BUILT_IN_CATEGORIES, SETTLEMENT_CATEGORY } from './categories';
import { currencyExponent, isCurrencyCode } from './currencies';
import type { LocalDate } from './dates';
import {
  LIMITS,
  ValidationError,
  date,
  id,
  int,
  isId,
  oneOf,
  record,
  text,
  type Rec,
} from './groupCommands';
import { convertMinor, maxMinor, parseRate } from './money';
import type { CategorySource, RateSource } from './schema';

export const EXPENSE_LIMITS = { description: 100 } as const;

export interface ExpenseFields {
  expenseId: string;
  description: string;
  expenseDate: LocalDate;
  payerParticipantId: string;
  splitMode: SplitMode;
  explicitParticipantIds?: string[]; // EXPLICIT_EQUAL only; deduplicated and sorted
  splitShares?: SplitShare[]; // EXACT / PERCENT / WEIGHTED only; non-zero, sorted by participant
  // Several payers only: two or more non-zero amounts, sorted by participant; payerParticipantId is the largest.
  payerContributions?: PayerContribution[];
  originalCurrencyCode: string;
  originalAmountMinor: number;
  originalCurrencyExponent: number;
  rateToGroupCurrency: string;
  rateSource: RateSource;
  rateEnteredAt: number; // epoch millis on the phone that entered the rate
  convertedGroupAmountMinor: number;
  categoryId: string;
  categorySource: CategorySource;
  receiptId?: string;
}

export const EXPENSE_FIELDS = [
  'expenseId', 'description', 'expenseDate', 'payerParticipantId', 'splitMode', 'explicitParticipantIds', 'splitShares',
  'payerContributions',
  'originalCurrencyCode', 'originalAmountMinor', 'originalCurrencyExponent', 'rateToGroupCurrency',
  'rateSource', 'rateEnteredAt', 'convertedGroupAmountMinor', 'categoryId', 'categorySource', 'receiptId',
] as const satisfies readonly (keyof ExpenseFields)[];

export interface CreateExpenseRequest {
  operationId: string;
  groupId: string;
  expense: ExpenseFields;
}

export interface UpdateExpenseRequest extends CreateExpenseRequest {
  expectedRevision: number;
}

export interface DeleteExpenseRequest {
  operationId: string;
  groupId: string;
  expenseId: string;
  expectedRevision: number;
}

const SPLIT_MODES: readonly SplitMode[] = ['AUTO_ELIGIBLE', 'EXPLICIT_EQUAL', 'EXACT', 'PERCENT', 'WEIGHTED'];
const MAX_WEIGHT = 1_000_000;
// Canonical percent: no leading or trailing zeros, at most 8 decimals, so equal splits hash equally.
const PERCENT = /^(0|[1-9]\d{0,2})(\.\d{0,7}[1-9])?$/;
const RATE_SOURCES: readonly RateSource[] = ['SAME_CURRENCY', 'MANUAL'];
const CATEGORY_SOURCES: readonly CategorySource[] = ['AUTO', 'USER', 'CUSTOM'];

export const isBuiltInCategory = (categoryId: string) =>
  categoryId === SETTLEMENT_CATEGORY || BUILT_IN_CATEGORIES.some((c) => c.id === categoryId);

function participantIds(r: Rec, k: string): string[] {
  const v = r[k];
  if (!Array.isArray(v) || v.length < 1 || v.length > LIMITS.participants || !v.every(isId)) {
    throw new ValidationError(k);
  }
  // Duplicates are ignored (spec 4.2); sorted so equal sets hash equally.
  return [...new Set(v)].sort();
}

// Value shapes only; that the shares add up (to 100, or to the amount) is checked by allocation in checkExpenseInGroup.
// Zero shares are dropped: that person is simply not in the split.
function splitShares(r: Rec, mode: SplitMode, maxAmount: number): SplitShare[] {
  const v = r.splitShares;
  if (!Array.isArray(v) || v.length < 1 || v.length > LIMITS.participants) throw new ValidationError('splitShares');
  const seen = new Set<string>();
  const out: SplitShare[] = [];
  for (const item of v) {
    const s = record(item, ['participantId', 'value'], 'splitShares');
    if (!isId(s.participantId)) throw new ValidationError('splitShares');
    const participantId = s.participantId;
    if (seen.has(participantId)) throw new ValidationError('splitShares');
    seen.add(participantId);
    if (mode === 'PERCENT') {
      if (typeof s.value !== 'string' || !PERCENT.test(s.value)) throw new ValidationError('splitShares');
      if (s.value !== '0') out.push({ participantId, value: s.value });
    } else {
      const value = s.value;
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > (mode === 'EXACT' ? maxAmount : MAX_WEIGHT)) {
        throw new ValidationError('splitShares');
      }
      if (value) out.push({ participantId, value });
    }
  }
  if (!out.length) throw new ValidationError('splitShares');
  return out.sort((a, b) => (a.participantId < b.participantId ? -1 : 1));
}

// Canonical form only, so one bill paid the same way always hashes the same: zero amounts dropped, at least two
// payers left (one payer is just payerParticipantId), sorted by participant, and payerParticipantId the largest
// contributor (ties to the lowest ID). That they add up to the amount is checked in checkExpenseInGroup.
function payerContributions(r: Rec, payer: string, maxAmount: number): PayerContribution[] {
  const v = r.payerContributions;
  if (!Array.isArray(v) || v.length < 2 || v.length > LIMITS.participants) throw new ValidationError('payerContributions');
  const seen = new Set<string>();
  const out: PayerContribution[] = [];
  for (const item of v) {
    const c = record(item, ['participantId', 'amountMinor'], 'payerContributions');
    if (!isId(c.participantId) || seen.has(c.participantId)) throw new ValidationError('payerContributions');
    seen.add(c.participantId);
    const amountMinor = c.amountMinor;
    if (typeof amountMinor !== 'number' || !Number.isInteger(amountMinor) || amountMinor < 0 || amountMinor > maxAmount) {
      throw new ValidationError('payerContributions');
    }
    if (amountMinor) out.push({ participantId: c.participantId, amountMinor });
  }
  out.sort((a, b) => (a.participantId < b.participantId ? -1 : 1));
  const largest = out.reduce<PayerContribution | null>((m, c) => (!m || c.amountMinor > m.amountMinor ? c : m), null);
  if (out.length < 2 || largest?.participantId !== payer) throw new ValidationError('payerContributions');
  return out;
}

export function parseExpenseFields(v: unknown): ExpenseFields {
  const r = record(v, EXPENSE_FIELDS, 'expense');
  const code = r.originalCurrencyCode;
  if (typeof code !== 'string' || !isCurrencyCode(code)) throw new ValidationError('originalCurrencyCode');
  const exponent = currencyExponent(code);
  if (r.originalCurrencyExponent !== exponent) throw new ValidationError('originalCurrencyExponent');
  // Rates are stored exactly as typed-then-canonicalized; never via a JS number.
  const rate = r.rateToGroupCurrency;
  const parsedRate = typeof rate === 'string' ? parseRate(rate) : null;
  if (!parsedRate?.ok || parsedRate.value !== rate) throw new ValidationError('rateToGroupCurrency');
  const splitMode = oneOf(r, 'splitMode', SPLIT_MODES);
  if (splitMode !== 'EXPLICIT_EQUAL' && r.explicitParticipantIds !== undefined) {
    throw new ValidationError('explicitParticipantIds');
  }
  if (!isShareMode(splitMode) && r.splitShares !== undefined) throw new ValidationError('splitShares');
  const maxAmount = maxMinor(exponent);
  const payerParticipantId = id(r, 'payerParticipantId');
  return {
    expenseId: id(r, 'expenseId'),
    description: text(r, 'description', EXPENSE_LIMITS.description),
    expenseDate: date(r, 'expenseDate'),
    payerParticipantId,
    splitMode,
    ...(splitMode === 'EXPLICIT_EQUAL' && { explicitParticipantIds: participantIds(r, 'explicitParticipantIds') }),
    ...(isShareMode(splitMode) && { splitShares: splitShares(r, splitMode, maxAmount) }),
    ...(r.payerContributions !== undefined && { payerContributions: payerContributions(r, payerParticipantId, maxAmount) }),
    originalCurrencyCode: code,
    originalAmountMinor: int(r, 'originalAmountMinor', 1, maxAmount),
    originalCurrencyExponent: exponent,
    rateToGroupCurrency: parsedRate.value,
    rateSource: oneOf(r, 'rateSource', RATE_SOURCES),
    rateEnteredAt: int(r, 'rateEnteredAt', 0, Number.MAX_SAFE_INTEGER),
    convertedGroupAmountMinor: int(r, 'convertedGroupAmountMinor', 1, Number.MAX_SAFE_INTEGER),
    categoryId: id(r, 'categoryId'),
    categorySource: oneOf(r, 'categorySource', CATEGORY_SOURCES),
    ...(r.receiptId !== undefined && { receiptId: id(r, 'receiptId') }),
  };
}

export function parseCreateExpense(v: unknown): CreateExpenseRequest {
  const r = record(v, ['operationId', 'groupId', 'expense']);
  return { operationId: id(r, 'operationId'), groupId: id(r, 'groupId'), expense: parseExpenseFields(r.expense) };
}

export function parseUpdateExpense(v: unknown): UpdateExpenseRequest {
  const r = record(v, ['operationId', 'groupId', 'expectedRevision', 'expense']);
  return {
    operationId: id(r, 'operationId'),
    groupId: id(r, 'groupId'),
    expectedRevision: int(r, 'expectedRevision', 1, Number.MAX_SAFE_INTEGER),
    expense: parseExpenseFields(r.expense),
  };
}

export function parseDeleteExpense(v: unknown): DeleteExpenseRequest {
  const r = record(v, ['operationId', 'groupId', 'expenseId', 'expectedRevision']);
  return {
    operationId: id(r, 'operationId'),
    groupId: id(r, 'groupId'),
    expenseId: id(r, 'expenseId'),
    expectedRevision: int(r, 'expectedRevision', 1, Number.MAX_SAFE_INTEGER),
  };
}

export type ExpenseCheck =
  | { code: 'INVALID_ARGUMENT'; field: string }
  | { code: 'PAYER_BEFORE_JOIN'; date: LocalDate }; // the payer's first eligible date

// Checks that need the group: payer and split membership, the payer-date
// rule (spec 3.3), and that the converted amount is exactly what the stored
// rate gives (spec 5.1), so no client can store its own rounding.
export function checkExpenseInGroup(
  e: ExpenseFields,
  group: { groupCurrencyCode: string; accountingStartDate: LocalDate },
  participants: readonly Participant[],
): ExpenseCheck | null {
  const invalid = (field: string): ExpenseCheck => ({ code: 'INVALID_ARGUMENT', field });
  const start = group.accountingStartDate;
  const payer = payerError(e, participants, start);
  if (payer?.code === 'UNKNOWN_PAYER') return invalid(payer.participantId === e.payerParticipantId ? 'payerParticipantId' : 'payerContributions');
  if (payer?.code === 'PAYER_BEFORE_JOIN') return { code: 'PAYER_BEFORE_JOIN', date: payer.effectiveFromDate };
  // New explicit splits can't include someone who has left; old ones keep counting them (allocate.ts only filters automatic splits).
  const splitField = isShareMode(e.splitMode) ? 'splitShares' : 'explicitParticipantIds';
  const named = e.explicitParticipantIds ?? e.splitShares?.map((s) => s.participantId) ?? [];
  if (participants.some((p) => hasLeft(p, eligibilityDate(e.expenseDate, start)) && named.includes(p.participantId))) return invalid(splitField);
  try {
    splitParticipantIds(e, participants, start); // for share modes this also checks the shares add up
  } catch (err) {
    if (err instanceof AllocationFailure) return invalid(splitField);
    throw err;
  }
  try {
    paidAmounts(e, participants); // the contributions add up to the amount
  } catch (err) {
    if (err instanceof AllocationFailure) return invalid('payerContributions');
    throw err;
  }

  if (e.categoryId === SETTLEMENT_CATEGORY) {
    if (e.payerContributions) return invalid('payerContributions');
    // A repayment: one person hands money to exactly one other, in the group's own currency.
    if (e.splitMode !== 'EXPLICIT_EQUAL') return invalid('splitMode');
    if (e.explicitParticipantIds?.length !== 1 || e.explicitParticipantIds[0] === e.payerParticipantId) return invalid('explicitParticipantIds');
    if (e.originalCurrencyCode !== group.groupCurrencyCode) return invalid('originalCurrencyCode');
  }

  const same = e.originalCurrencyCode === group.groupCurrencyCode;
  if (same ? e.rateSource !== 'SAME_CURRENCY' || e.rateToGroupCurrency !== '1' : e.rateSource !== 'MANUAL') {
    return invalid('rateSource');
  }
  const converted = convertMinor(e.originalAmountMinor, e.originalCurrencyCode, e.rateToGroupCurrency, group.groupCurrencyCode);
  if (!converted.ok || converted.value !== e.convertedGroupAmountMinor) return invalid('convertedGroupAmountMinor');
  return null;
}
