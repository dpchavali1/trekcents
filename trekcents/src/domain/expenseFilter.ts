// Search and filters for an expense list, shared by the web and the phone. Every filter must match; empty means
// "any". Text searches the description (or, for a repayment, the people's names) and, when it is a number, the
// amount: "42" finds 42.00 and 42.18, "42.1" finds 42.10. All in memory: a group's expenses are already loaded for
// its balances, so this needs no extra query or index.
import { isShareMode, payerIds, type PayerContribution, type SplitShare } from './allocate';
import { currencyExponent } from './currencies';
import type { LocalDate } from './dates';

export type DatePeriod = '' | 'last7' | 'thisMonth' | 'lastMonth';
export type RowFlag = '' | 'receipt' | 'unsynced';

export interface ExpenseFilters {
  text: string;
  categoryId: string;
  payerId: string;
  involvesId: string; // someone who shares the cost (or paid it)
  period: DatePeriod;
  flag: RowFlag;
}
export const NO_FILTERS: ExpenseFilters = { text: '', categoryId: '', payerId: '', involvesId: '', period: '', flag: '' };

export const filtersActive = (f: ExpenseFilters) =>
  !!(f.text.trim() || f.categoryId || f.payerId || f.involvesId || f.period || f.flag);

// Who a split names, for RowFacts.involved. An everyone-split includes all members (undefined: never excluded by "With").
export const namedInSplit = (e: { splitMode: string; explicitParticipantIds?: readonly string[]; splitShares?: readonly SplitShare[] | null }) =>
  e.splitMode === 'EXPLICIT_EQUAL' ? e.explicitParticipantIds ?? []
    : isShareMode(e.splitMode) ? (e.splitShares ?? []).map((s) => s.participantId) : undefined;

// What the row knows besides the expense itself. Missing facts never exclude a row.
export interface RowFacts {
  label?: string; // extra text the row shows (e.g. "B paid A" for a repayment)
  today?: LocalDate;
  involved?: readonly string[];
  hasReceipt?: boolean;
  unsynced?: boolean;
  groupCurrencyCode?: string;
}

interface FilterableExpense {
  description: string;
  categoryId?: string;
  payerParticipantId: string;
  payerContributions?: readonly PayerContribution[] | null;
  expenseDate?: LocalDate;
  originalAmountMinor?: number;
  originalCurrencyCode?: string;
  convertedGroupAmountMinor?: number;
}

const major = (minor: number, code: string) => minor / 10 ** currencyExponent(code);

function amountMatches(q: string, e: FilterableExpense, groupCurrencyCode?: string): boolean {
  const n = q.replace(/,/g, '');
  if (!/^\d+(?:\.\d+)?$/.test(n)) return false;
  const want = Number(n);
  const exact = n.includes('.');
  const amounts: number[] = [];
  if (e.originalAmountMinor != null && e.originalCurrencyCode) amounts.push(major(e.originalAmountMinor, e.originalCurrencyCode));
  if (e.convertedGroupAmountMinor != null && groupCurrencyCode) amounts.push(major(e.convertedGroupAmountMinor, groupCurrencyCode));
  return amounts.some((a) => (exact ? Math.abs(a - want) < 1e-9 : Math.trunc(a) === want));
}

const shift = (d: LocalDate, days: number): LocalDate => {
  const t = Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
};

export function periodRange(period: DatePeriod, today: LocalDate): [LocalDate, LocalDate] | null {
  if (period === 'last7') return [shift(today, -6), today];
  if (period === 'thisMonth') return [`${today.slice(0, 7)}-01`, today];
  if (period === 'lastMonth') {
    const lastOfPrev = shift(`${today.slice(0, 7)}-01`, -1);
    return [`${lastOfPrev.slice(0, 7)}-01`, lastOfPrev];
  }
  return null;
}

export function matchesFilters(e: FilterableExpense, f: ExpenseFilters, facts: RowFacts | string = {}): boolean {
  const x: RowFacts = typeof facts === 'string' ? { label: facts } : facts;
  const q = f.text.trim().toLowerCase();
  if (q && !e.description.toLowerCase().includes(q) && !(x.label ?? '').toLowerCase().includes(q) && !amountMatches(q, e, x.groupCurrencyCode)) return false;
  if (f.categoryId && (e.categoryId ?? 'other') !== f.categoryId) return false;
  if (f.payerId && !payerIds(e).includes(f.payerId)) return false;
  if (f.involvesId && x.involved && !payerIds(e).includes(f.involvesId) && !x.involved.includes(f.involvesId)) return false;
  const range = f.period && x.today && e.expenseDate ? periodRange(f.period, x.today) : null;
  if (range && (e.expenseDate! < range[0] || e.expenseDate! > range[1])) return false;
  if (f.flag === 'receipt' && x.hasReceipt === false) return false;
  if (f.flag === 'unsynced' && x.unsynced === false) return false;
  return true;
}
