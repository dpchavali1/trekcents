// Candidate duplicate warning (spec 11). Compares only a minimized fingerprint:
// currency + amount + date bucket + normalized merchant. It warns, never blocks:
// the same purchase twice in a day is legitimate.
import { merchantKey } from './merchants';
import type { SharedExpenseCandidate } from './parser';

export interface ExpenseFingerprintSource {
  originalCurrencyCode: string;
  originalAmountMinor: number;
  description: string;
  expenseDate: string;
}

// Without a detected date the share is presumed to be about a recent purchase.
export const RECENT_DAYS = 3;
// A bank SMS date and the date the user logged it can differ by a day.
export const DATE_TOLERANCE_DAYS = 1;

const dayNumber = (d: string) => Math.floor(Date.parse(`${d}T00:00:00Z`) / 86_400_000);

export function dateBucketMatches(candidateDate: string | undefined, expenseDate: string, today: string): boolean {
  const e = dayNumber(expenseDate);
  if (Number.isNaN(e)) return false;
  if (candidateDate) {
    const c = dayNumber(candidateDate);
    return !Number.isNaN(c) && Math.abs(c - e) <= DATE_TOLERANCE_DAYS;
  }
  const t = dayNumber(today);
  return !Number.isNaN(t) && t - e >= -DATE_TOLERANCE_DAYS && t - e <= RECENT_DAYS;
}

export type DuplicateLevel = 'EXACT' | 'PROBABLE' | 'POSSIBLE';
const RANK: Record<DuplicateLevel, number> = { EXACT: 3, PROBABLE: 2, POSSIBLE: 1 };

type DuplicateCandidate = Pick<SharedExpenseCandidate, 'amountMinor' | 'currencyCode' | 'merchant' | 'transactionDate'>;

// EXACT: amount, merchant and detected date all agree. PROBABLE: merchant agrees and the date is
// within a day (or none was detected and the expense is recent). POSSIBLE: no merchant to compare.
export function duplicateLevel(candidate: DuplicateCandidate, expense: ExpenseFingerprintSource, today: string): DuplicateLevel | null {
  if (candidate.amountMinor === undefined || !candidate.currencyCode) return null;
  if (expense.originalCurrencyCode !== candidate.currencyCode || expense.originalAmountMinor !== candidate.amountMinor) return null;
  if (!dateBucketMatches(candidate.transactionDate, expense.expenseDate, today)) return null;
  if (!candidate.merchant) return 'POSSIBLE';
  const a = merchantKey(candidate.merchant), b = merchantKey(expense.description);
  if (!a || !b || !(a === b || a.includes(b) || b.includes(a))) return null;
  return candidate.transactionDate === expense.expenseDate ? 'EXACT' : 'PROBABLE';
}

export const isLikelyDuplicate = (candidate: DuplicateCandidate, expense: ExpenseFingerprintSource, today: string): boolean =>
  duplicateLevel(candidate, expense, today) !== null;

/** The strongest match among live expenses, with how sure we are. */
export function findDuplicate<T extends { expense: ExpenseFingerprintSource; deleted: boolean }>(
  candidate: DuplicateCandidate,
  expenses: readonly T[],
  today: string,
): { match: T; level: DuplicateLevel } | null {
  let best: { match: T; level: DuplicateLevel } | null = null;
  for (const v of expenses) {
    if (v.deleted) continue;
    const level = duplicateLevel(candidate, v.expense, today);
    if (level && (!best || RANK[level] > RANK[best.level])) best = { match: v, level };
  }
  return best;
}

export function findLikelyDuplicate<T extends { expense: ExpenseFingerprintSource; deleted: boolean }>(
  candidate: DuplicateCandidate,
  expenses: readonly T[],
  today: string,
): T | null {
  return findDuplicate(candidate, expenses, today)?.match ?? null;
}
