// Warn-only: an expense with the same amount, nearly the same day and the same place is already in this group.
import { useEffect, useMemo, useState } from 'react';
import { findPossibleDuplicate } from '../../domain/duplicateExpense';
import { parseAmountToMinor } from '../../domain/money';
import type { ExpenseView } from '../../data/repo';
import { useAppData } from '../app/AppData';
import { paidCurrencyOf, type EntryContext, type EntryState } from './entryForm';

export function useDuplicateExpense(groupId: string, state: EntryState, ctx: Pick<EntryContext, 'currencyCode'>, exceptExpenseId?: string): { description: string; date: string } | null {
  const app = useAppData();
  const [views, setViews] = useState<ExpenseView[]>([]);
  useEffect(() => {
    if (!app.uid) return;
    let live = true;
    void app.repo.listExpenses(app.uid, groupId).then((v) => { if (live) setViews(v); }).catch(() => undefined); // best-effort
    return () => { live = false; };
  }, [app, groupId]);
  const currencyCode = paidCurrencyOf(state, ctx);
  const amount = parseAmountToMinor(state.amountText, currencyCode);
  const amountMinor = amount.ok ? amount.value : 0;
  return useMemo(() => {
    const hit = findPossibleDuplicate({ amountMinor, currencyCode, date: state.expenseDate, description: state.description },
      views.filter((v) => !v.deleted).map((v) => v.expense), exceptExpenseId);
    return hit ? { description: hit.description ?? '', date: hit.expenseDate } : null;
  }, [views, amountMinor, currencyCode, state.expenseDate, state.description, exceptExpenseId]);
}
