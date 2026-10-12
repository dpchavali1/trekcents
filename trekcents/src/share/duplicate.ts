// Candidate duplicate warning (spec 11). Compares only a minimized fingerprint:
// currency + amount + date bucket + normalized merchant. It warns, never blocks:
// the same purchase twice in a day is legitimate.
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
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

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

export function isLikelyDuplicate(
  candidate: Pick<SharedExpenseCandidate, 'amountMinor' | 'currencyCode' | 'merchant' | 'transactionDate'>,
  expense: ExpenseFingerprintSource,
  today: string,
): boolean {
  if (candidate.amountMinor === undefined || !candidate.currencyCode) return false;
  if (expense.originalCurrencyCode !== candidate.currencyCode || expense.originalAmountMinor !== candidate.amountMinor) return false;
  if (!dateBucketMatches(candidate.transactionDate, expense.expenseDate, today)) return false;
  if (!candidate.merchant) return true;
  const a = norm(candidate.merchant), b = norm(expense.description);
  return !!a && !!b && (a === b || a.includes(b) || b.includes(a));
}

export function findLikelyDuplicate<T extends { expense: ExpenseFingerprintSource; deleted: boolean }>(
  candidate: Parameters<typeof isLikelyDuplicate>[0],
  expenses: readonly T[],
  today: string,
): T | null {
  return expenses.find((v) => !v.deleted && isLikelyDuplicate(candidate, v.expense, today)) ?? null;
}
