// Personal spending: what this account's own share of every group's expenses adds up to, by month, category and
// group. Pure. Money in different currencies is never added together, so the result has one block per currency.
// Repayments and deleted expenses are left out, like the group total. A group whose expenses can't be read is
// skipped and reported in `skipped` rather than showing a partial sum.
import { allocate, type Expense, type Participant } from './allocate';
import type { LocalDate } from './dates';
import { isSettlement } from './settle';

export interface PersonalGroupInput {
  groupId: string;
  name: string;
  currencyCode: string;
  accountingStartDate: LocalDate;
  /** The participant this account is linked to; null when it isn't linked, which leaves the group out. */
  myParticipantId: string | null;
  participants: readonly Participant[];
  expenses: readonly Expense[];
  /** Custom category id -> label. A custom id is group-specific, so its label is what adds up across groups.
   *  Kept apart from the expenses: rewriting `categoryId` to a label would let a label like "settlement" read as a repayment. */
  categoryLabels?: ReadonlyMap<string, string>;
}

export interface MonthTotal { month: string; minor: number }
export interface CategoryShare { categoryId: string; minor: number }
export interface GroupShare { groupId: string; name: string; minor: number }

export interface CurrencySpending {
  currencyCode: string;
  totalMinor: number;
  /** Ascending by month, 'YYYY-MM'; months with no spending between the first and last are filled with 0. */
  byMonth: MonthTotal[];
  /** Largest first. */
  byCategory: CategoryShare[];
  byGroup: GroupShare[];
}

export interface PersonalSpending {
  /** Most spending first. */
  currencies: CurrencySpending[];
  /** Groups left out because their numbers could not be computed. */
  skipped: string[];
}

const add = <K>(m: Map<K, number>, k: K, v: number) => m.set(k, (m.get(k) ?? 0) + v);
const monthOf = (d: LocalDate) => d.slice(0, 7);
const nextMonth = (m: string) => {
  const y = +m.slice(0, 4), n = +m.slice(5, 7);
  return n === 12 ? `${y + 1}-01` : `${m.slice(0, 5)}${String(n + 1).padStart(2, '0')}`;
};
const bySize = <T extends { minor: number }>(a: T, b: T) => b.minor - a.minor;

export function personalSpending(groups: readonly PersonalGroupInput[]): PersonalSpending {
  const skipped: string[] = [];
    type Bucket = { months: Map<string, number>; categories: Map<string, number>; groups: GroupShare[] };
  const perCurrency = new Map<string, Bucket>();
  for (const g of groups) {
    if (!g.myParticipantId) continue;
    const months = new Map<string, number>();
    const categories = new Map<string, number>();
    let total = 0;
    try {
      for (const e of g.expenses) {
        if (e.deletedAt || isSettlement(e)) continue;
        const mine = allocate(e, g.participants, g.accountingStartDate).get(g.myParticipantId) ?? 0;
        if (!mine) continue;
        total += mine;
        add(months, monthOf(e.expenseDate), mine);
        const id = e.categoryId ?? 'other';
        add(categories, g.categoryLabels?.get(id) ?? id, mine);
      }
    } catch {
      skipped.push(g.name);
      continue;
    }
    const c: Bucket = perCurrency.get(g.currencyCode) ?? { months: new Map(), categories: new Map(), groups: [] };
    for (const [k, v] of months) add(c.months, k, v);
    for (const [k, v] of categories) add(c.categories, k, v);
    c.groups.push({ groupId: g.groupId, name: g.name, minor: total });
    perCurrency.set(g.currencyCode, c);
  }
  const currencies = [...perCurrency].map(([currencyCode, c]): CurrencySpending => {
    const keys = [...c.months.keys()].sort();
    const byMonth: MonthTotal[] = [];
    for (let m = keys[0]; m && m <= keys[keys.length - 1]; m = nextMonth(m)) byMonth.push({ month: m, minor: c.months.get(m) ?? 0 });
    return {
      currencyCode,
      totalMinor: byMonth.reduce((s, m) => s + m.minor, 0),
      byMonth,
      byCategory: [...c.categories].map(([categoryId, minor]) => ({ categoryId, minor })).sort((a, b) => bySize(a, b) || a.categoryId.localeCompare(b.categoryId)),
      byGroup: c.groups.filter((x) => x.minor > 0).sort((a, b) => bySize(a, b) || a.name.localeCompare(b.name)),
    };
  });
  currencies.sort((a, b) => b.totalMinor - a.totalMinor || a.currencyCode.localeCompare(b.currencyCode));
  return { currencies, skipped };
}
