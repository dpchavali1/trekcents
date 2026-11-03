// Search and filters for an expense list, shared by the web and the phone. Every filter must match; empty means
// "any". Text searches the description (or, for a repayment, the people's names) and, when it is a number, the
// amount: "42" finds 42.00 and 42.18, "42.1" finds 42.10. All in memory: a group's expenses are already loaded for
// its balances, so this needs no extra query or index.
import { isShareMode, payerIds, splitParticipantIds, type Expense, type Participant, type PayerContribution, type SplitShare } from './allocate';
import { currencyExponent } from './currencies';
import type { LocalDate } from './dates';
import { normalizeDecimalInput } from './decimalInput';

export type DatePeriod = '' | 'last7' | 'thisMonth' | 'lastMonth';
export type RowFlag = '' | 'receipt' | 'unsynced' | 'attention';

export interface ExpenseFilters {
  text: string;
  categoryId: string;
  payerId: string;
  involvesId: string; // someone who shares the cost (or paid it)
  period: DatePeriod;
  flag: RowFlag;
  // Custom date range (inclusive, YYYY-MM-DD; either end may be empty). When set it replaces `period`.
  dateFrom: LocalDate | '';
  dateTo: LocalDate | '';
  // Amount range in major units as typed ("12.50"); empty = open. Compared in the group currency (converted amount),
  // or in the expense's own currency when a currency is chosen.
  minAmount: string;
  maxAmount: string;
  currency: string; // original currency code of the expense, '' = any
}
export const NO_FILTERS: ExpenseFilters = {
  text: '', categoryId: '', payerId: '', involvesId: '', period: '', flag: '',
  dateFrom: '', dateTo: '', minAmount: '', maxAmount: '', currency: '',
};

export const filtersActive = (f: ExpenseFilters) =>
  !!(f.text.trim() || f.categoryId || f.payerId || f.involvesId || f.period || f.flag || f.dateFrom || f.dateTo ||
    f.minAmount.trim() || f.maxAmount.trim() || f.currency);

// "10", "10.5", "1,000.25" -> number; anything else (incl. empty) -> null, which means "no bound".
export function parseAmountBound(s: string): number | null {
  const n = normalizeDecimalInput(s);
  return n !== null && /^\d+(?:\.\d+)?$/.test(n) ? Number(n) : null;
}

// Who a split names. An everyone-split names nobody in particular (undefined); use `involvedIds` for the real members.
export const namedInSplit = (e: { splitMode: string; explicitParticipantIds?: readonly string[]; splitShares?: readonly SplitShare[] | null }) =>
  e.splitMode === 'EXPLICIT_EQUAL' ? e.explicitParticipantIds ?? []
    : isShareMode(e.splitMode) ? (e.splitShares ?? []).map((s) => s.participantId) : undefined;

// Who actually shares the expense, from the same date-aware allocation the balances use (an automatic split leaves out
// people who had not joined yet, or had left). Payers are matched separately by the filter. An expense the allocator
// cannot read (a newer shape) names nobody, so "With" never hides it by guesswork.
export function involvedIds(e: Expense, participants: readonly Participant[], accountingStartDate: LocalDate): readonly string[] | undefined {
  try { return splitParticipantIds(e, participants, accountingStartDate); } catch { return undefined; }
}

// What the row knows besides the expense itself. Missing facts never exclude a row.
export interface RowFacts {
  label?: string; // extra text the row shows (e.g. "B paid A" for a repayment)
  today?: LocalDate;
  involved?: readonly string[];
  hasReceipt?: boolean;
  unsynced?: boolean;
  // Needs attention: the change failed or conflicted, or its receipt photo failed to upload.
  needsAttention?: boolean;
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
  const n = normalizeDecimalInput(q);
  if (n === null || !/^\d+(?:\.\d+)?$/.test(n)) return false;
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

// Lowercased description, computed once per expense object (lists re-filter on every keystroke).
const lowerCache = new WeakMap<object, string>();
const lowerDescription = (e: { description: string }) => {
  let v = lowerCache.get(e);
  if (v === undefined) { v = e.description.toLowerCase(); lowerCache.set(e, v); }
  return v;
};

// Parse the filters once, then test many rows.
export function compileFilters(f: ExpenseFilters): (e: FilterableExpense, facts?: RowFacts | string) => boolean {
  const q = f.text.trim().toLowerCase();
  const min = parseAmountBound(f.minAmount);
  const max = parseAmountBound(f.maxAmount);
  const cur = f.currency.toUpperCase();
  return (e, facts = {}) => {
    const x: RowFacts = typeof facts === 'string' ? { label: facts } : facts;
    if (q && !lowerDescription(e).includes(q) && !(x.label ?? '').toLowerCase().includes(q) && !amountMatches(q, e, x.groupCurrencyCode)) return false;
    if (f.categoryId && (e.categoryId ?? 'other') !== f.categoryId) return false;
    if (f.payerId && !payerIds(e).includes(f.payerId)) return false;
    if (f.involvesId && x.involved && !payerIds(e).includes(f.involvesId) && !x.involved.includes(f.involvesId)) return false;
    if (cur && (e.originalCurrencyCode ?? '').toUpperCase() !== cur) return false;
    if (f.dateFrom || f.dateTo) {
      if (e.expenseDate) {
        if (f.dateFrom && e.expenseDate < f.dateFrom) return false;
        if (f.dateTo && e.expenseDate > f.dateTo) return false;
      }
    } else {
      const range = f.period && x.today && e.expenseDate ? periodRange(f.period, x.today) : null;
      if (range && (e.expenseDate! < range[0] || e.expenseDate! > range[1])) return false;
    }
    if (min !== null || max !== null) {
      let a: number | null = null;
      if (cur && e.originalAmountMinor != null && e.originalCurrencyCode) a = major(e.originalAmountMinor, e.originalCurrencyCode);
      else if (e.convertedGroupAmountMinor != null && x.groupCurrencyCode) a = major(e.convertedGroupAmountMinor, x.groupCurrencyCode);
      else if (e.originalAmountMinor != null && e.originalCurrencyCode) a = major(e.originalAmountMinor, e.originalCurrencyCode);
      if (a !== null) {
        if (min !== null && a < min - 1e-9) return false;
        if (max !== null && a > max + 1e-9) return false;
      }
    }
    if (f.flag === 'receipt' && x.hasReceipt === false) return false;
    if (f.flag === 'unsynced' && x.unsynced === false) return false;
    if (f.flag === 'attention' && x.needsAttention === false) return false;
    return true;
  };
}

export function matchesFilters(e: FilterableExpense, f: ExpenseFilters, facts: RowFacts | string = {}): boolean {
  return compileFilters(f)(e, facts);
}
