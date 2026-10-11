// Search and filters for an expense list, shared by the web and the phone: text in the description (or, for a
// repayment, in the people's names), one category, one payer. All three must match; empty means "any".
export interface ExpenseFilters { text: string; categoryId: string; payerId: string }
export const NO_FILTERS: ExpenseFilters = { text: '', categoryId: '', payerId: '' };

export const filtersActive = (f: ExpenseFilters) => !!(f.text.trim() || f.categoryId || f.payerId);

export function matchesFilters(
  e: { description: string; categoryId?: string; payerParticipantId: string },
  f: ExpenseFilters,
  // Extra text the row shows besides its description (e.g. "B paid A" for a repayment).
  label = '',
): boolean {
  const q = f.text.trim().toLowerCase();
  return (!q || e.description.toLowerCase().includes(q) || label.toLowerCase().includes(q))
    && (!f.categoryId || (e.categoryId ?? 'other') === f.categoryId)
    && (!f.payerId || e.payerParticipantId === f.payerId);
}
