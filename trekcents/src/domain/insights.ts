// Group insights (spec 12): where the money went, for one group only. Pure and
// O(n); repayments and deleted expenses are left out, like the group total.
import { merchantKey, normalizeMerchant } from '../share/merchants';
import type { LocalDate } from './dates';
import { isSettlement } from './settle';

export interface InsightExpense {
  expenseId: string;
  description?: string;
  expenseDate: LocalDate;
  convertedGroupAmountMinor: number;
  categoryId?: string;
  deletedAt?: unknown;
}

export interface MerchantTotal { key: string; label: string; minor: number; count: number }
export interface LargeExpense { expenseId: string; label: string; date: LocalDate; minor: number }

export interface Insights {
  // Only places that appear at least twice; one-off places already show in `largest`.
  topMerchants: MerchantTotal[];
  largest: LargeExpense[];
  // Calendar days from the first expense to the last, inclusive (0 with no expenses).
  dayCount: number;
  perDayMinor: number;
  perPersonMinor: number;
  // The calendar day with the most spending (earliest on a tie); null with no expenses.
  priciestDay: { date: LocalDate; minor: number } | null;
}

const LIMIT = 5;
const dayNumber = (d: LocalDate) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86_400_000;

export function buildInsights(expenses: readonly InsightExpense[], activePeople: number): Insights {
  const live = expenses.filter((e) => !e.deletedAt && !isSettlement(e));
  const merchants = new Map<string, MerchantTotal>();
  let total = 0;
  const days = new Map<LocalDate, number>();
  let first: LocalDate | null = null;
  let last: LocalDate | null = null;
  for (const e of live) {
    total += e.convertedGroupAmountMinor;
    days.set(e.expenseDate, (days.get(e.expenseDate) ?? 0) + e.convertedGroupAmountMinor);
    if (!first || e.expenseDate < first) first = e.expenseDate;
    if (!last || e.expenseDate > last) last = e.expenseDate;
    const name = e.description?.trim();
    const key = name ? merchantKey(name) : '';
    if (!key) continue;
    const m = merchants.get(key) ?? { key, label: normalizeMerchant(name!) ?? name!, minor: 0, count: 0 };
    m.minor += e.convertedGroupAmountMinor;
    m.count += 1;
    merchants.set(key, m);
  }
  const dayCount = first && last ? dayNumber(last) - dayNumber(first) + 1 : 0;
  return {
    topMerchants: [...merchants.values()]
      .filter((m) => m.count >= 2)
      .sort((a, b) => b.minor - a.minor || a.key.localeCompare(b.key))
      .slice(0, LIMIT),
    largest: [...live]
      .sort((a, b) => b.convertedGroupAmountMinor - a.convertedGroupAmountMinor || (a.expenseDate < b.expenseDate ? 1 : a.expenseDate > b.expenseDate ? -1 : 0) || a.expenseId.localeCompare(b.expenseId))
      .slice(0, LIMIT)
      .map((e) => ({ expenseId: e.expenseId, label: e.description?.trim() ?? '', date: e.expenseDate, minor: e.convertedGroupAmountMinor })),
    dayCount,
    perDayMinor: dayCount ? Math.round(total / dayCount) : 0,
    perPersonMinor: activePeople > 0 ? Math.round(total / activePeople) : 0,
    priciestDay: [...days].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([date, minor]) => ({ date, minor }))[0] ?? null,
  };
}
