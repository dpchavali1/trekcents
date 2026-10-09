import { AllocationFailure } from '../../../src/domain/allocate';
import { BUILT_IN_CATEGORIES } from '../../../src/domain/categories';
import { summarize, suggestTransfers, type PersonTotals, type Transfer } from '../../../src/domain/settle';
import type { ExpenseDoc } from '../../../src/domain/schema';
import type { GroupSnapshot } from './store';

export interface CategoryTotal { categoryId: string; label: string; minor: number }
export interface Dashboard {
  totalMinor: number;
  /** null when this account is not linked to a participant: no balance is shown. */
  you: (PersonTotals & { participantId: string }) | null;
  people: { participantId: string; name: string; totals: PersonTotals }[];
  transfers: Transfer[];
  categories: CategoryTotal[];
}

export const liveExpenses = (s: GroupSnapshot): ExpenseDoc[] => s.expenses.filter((e) => !e.deletedAt);

/** Totals only exist for a fully hydrated group; anything else returns null so partial sums are never shown. */
export function buildDashboard(s: GroupSnapshot, uid: string): Dashboard | null | 'ERROR' {
  if (!s.group || (s.status !== 'COMPLETE' && s.status !== 'OFFLINE_STALE')) return null;
  try {
    const sum = summarize(liveExpenses(s), s.participants, s.group.accountingStartDate);
    const label = new Map<string, string>(BUILT_IN_CATEGORIES.map((c) => [c.id, c.label]));
    for (const c of s.categories) label.set(c.categoryId, c.label);
    const mine = s.participants.find((p) => p.claimedByUid === uid);
    const mineTotals = mine && sum.people.get(mine.participantId);
    return {
      totalMinor: sum.totalMinor,
      you: mine && mineTotals ? { participantId: mine.participantId, ...mineTotals } : null,
      people: s.participants.map((p) => ({ participantId: p.participantId, name: p.displayName, totals: sum.people.get(p.participantId)! })),
      transfers: suggestTransfers(sum.people),
      categories: [...sum.byCategoryMinor].map(([categoryId, minor]) => ({ categoryId, minor, label: label.get(categoryId) ?? categoryId }))
        .sort((a, b) => b.minor - a.minor),
    };
  } catch (e) {
    if (e instanceof AllocationFailure || e instanceof Error) return 'ERROR';
    throw e;
  }
}

export interface Filters { text: string; categoryId: string; payerId: string }
export const NO_FILTERS: Filters = { text: '', categoryId: '', payerId: '' };

export function filterExpenses(list: readonly ExpenseDoc[], f: Filters): ExpenseDoc[] {
  const q = f.text.trim().toLowerCase();
  return list
    .filter((e) => (!q || e.description.toLowerCase().includes(q)) && (!f.categoryId || (e.categoryId ?? 'other') === f.categoryId) && (!f.payerId || e.payerParticipantId === f.payerId))
    .sort((a, b) => (a.expenseDate < b.expenseDate ? 1 : a.expenseDate > b.expenseDate ? -1 : a.expenseId < b.expenseId ? -1 : 1));
}

/** Fixed-height windowing: which rows to mount for a scroll position. */
export function visibleRange(count: number, scrollTop: number, viewport: number, rowHeight: number, overscan = 5) {
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + viewport) / rowHeight) + overscan);
  return { start, end };
}
