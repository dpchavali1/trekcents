// "This looks like one that is already there": warn-only matching of an expense being entered against the group's
// live expenses. Same amount in the same currency, within a day, and either a matching place name or a missing one.
// Pure, so web (snapshot) and mobile (SQLite rows) share it. Never blocks a save.
import { merchantKey } from '../share/merchants';
import { isSettlement } from './settle';

export interface DuplicateCandidate { amountMinor: number; currencyCode: string; date: string; description: string }
export interface DuplicateExpense {
  expenseId: string;
  description?: string;
  expenseDate: string;
  originalAmountMinor: number;
  originalCurrencyCode: string;
  categoryId?: string;
  deletedAt?: unknown;
}

const dayNumber = (d: string) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;

function sameName(a: string, b: string): boolean {
  const x = merchantKey(a), y = merchantKey(b);
  if (!x || !y) return true; // a blank description cannot rule a match out
  return x === y || x.includes(y) || y.includes(x);
}

/** The closest-dated live expense that looks like the same purchase, or null. */
export function findPossibleDuplicate(c: DuplicateCandidate, existing: readonly DuplicateExpense[], exceptExpenseId?: string): DuplicateExpense | null {
  if (!(c.amountMinor > 0)) return null;
  let best: DuplicateExpense | null = null;
  let bestGap = Infinity;
  for (const e of existing) {
    if (e.deletedAt || e.expenseId === exceptExpenseId || isSettlement(e)) continue;
    if (e.originalAmountMinor !== c.amountMinor || e.originalCurrencyCode !== c.currencyCode) continue;
    const gap = Math.abs(dayNumber(e.expenseDate) - dayNumber(c.date));
    if (gap > 1 || !sameName(e.description ?? '', c.description)) continue;
    if (gap < bestGap) { best = e; bestGap = gap; }
  }
  return best;
}
