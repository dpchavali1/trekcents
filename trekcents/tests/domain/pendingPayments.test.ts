// Phase 0 of docs/UX_REFRESH_PLAN.md: which local changes count in balances.
import type { Expense } from '../../src/domain/allocate';
import { awaitsConfirmation, balanceExpenses, type BalanceView } from '../../src/domain/pendingPayments';

const people = [{ participantId: 'a', claimedByUid: 'uA' }, { participantId: 'b', claimedByUid: 'uB' }, { participantId: 'c', claimedByUid: null }];
const payment = (id: string, from: string, to: string, amountMinor: number, more: Partial<Expense> = {}): Expense => ({
  expenseId: id, expenseDate: '2026-10-02', payerParticipantId: from, splitMode: 'EXPLICIT_EQUAL',
  explicitParticipantIds: [to], convertedGroupAmountMinor: amountMinor, categoryId: 'settlement', ...more,
});
const dinner: Expense = { expenseId: 'x', expenseDate: '2026-10-02', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', convertedGroupAmountMinor: 1000, categoryId: 'food' };
const view = (expense: Expense, more: Partial<BalanceView> = {}): BalanceView =>
  ({ expense, deleted: false, status: 'PENDING', confirmed: null, ...more });

describe('a payment someone else must confirm', () => {
  test('a new one is held out of balances and listed as waiting', () => {
    const r = balanceExpenses([view(dinner, { status: 'SYNCED', confirmed: dinner }), view(payment('p', 'b', 'a', 500))], 'uB', people, true);
    expect(r.expenses.map((e) => e.expenseId)).toEqual(['x']);
    expect(r.waiting).toEqual([{ expenseId: 'p', fromId: 'b', toId: 'a', amountMinor: 500, removal: false }]);
    expect([...r.heldIds]).toEqual(['p']);
  });

  test('held for a third person recording it too, and for a receiver nobody has claimed', () => {
    expect(awaitsConfirmation(view(payment('p', 'b', 'a', 500)), 'uC', people)).toBe(true);
    expect(awaitsConfirmation(view(payment('p', 'a', 'c', 500)), 'uA', people)).toBe(true);
    expect(awaitsConfirmation(view(payment('p', 'b', 'a', 500)), null, people)).toBe(true);
  });

  test('a changed amount counts the confirmed copy until the change is confirmed', () => {
    const before = payment('p', 'b', 'a', 500);
    const r = balanceExpenses([view(payment('p', 'b', 'a', 800), { confirmed: before })], 'uB', people, true);
    expect(r.expenses).toEqual([before]);
    expect(r.waiting[0]).toMatchObject({ amountMinor: 800, removal: false });
  });

  test('a removal keeps counting the confirmed payment and says it is a removal', () => {
    const before = payment('p', 'b', 'a', 500);
    const r = balanceExpenses([view(before, { deleted: true, confirmed: before })], 'uB', people, true);
    expect(r.expenses).toEqual([before]);
    expect(r.waiting[0]).toMatchObject({ amountMinor: 500, removal: true });
  });

  test('turning a confirmed payment into an ordinary expense is held too', () => {
    const before = payment('p', 'b', 'a', 500);
    const r = balanceExpenses([view({ ...dinner, expenseId: 'p' }, { confirmed: before })], 'uB', people, true);
    expect(r.expenses).toEqual([before]);
    expect(r.waiting[0]).toMatchObject({ fromId: 'b', toId: 'a', removal: true });
  });
});

describe('everything else counts straight away', () => {
  test('a payment you record receiving, even before it syncs', () => {
    const p = payment('p', 'b', 'a', 500);
    expect(balanceExpenses([view(p)], 'uA', people, true)).toMatchObject({ expenses: [p], waiting: [] });
  });

  test('any payment in a phone-only group or sample: nothing there syncs, so nothing could ever confirm it', () => {
    const p = payment('p', 'b', 'a', 500);
    const before = payment('q', 'b', 'a', 800);
    expect(balanceExpenses([view(p), view(before, { deleted: true, confirmed: before })], null, people, false))
      .toMatchObject({ expenses: [p], waiting: [] });
    expect(awaitsConfirmation(view(p), 'uC', people, false)).toBe(false);
  });

  test('a payment the server has accepted', () => {
    const p = payment('p', 'b', 'a', 500);
    expect(balanceExpenses([view(p, { status: 'SYNCED', confirmed: p })], 'uB', people, true).expenses).toEqual([p]);
  });

  test('a note change that leaves the money terms alone', () => {
    const before = payment('p', 'b', 'a', 500);
    const after = { ...before, description: 'Cash' } as Expense;
    expect(awaitsConfirmation(view(after, { confirmed: before }), 'uB', people)).toBe(false);
  });

  test('an ordinary unsynced expense', () => {
    expect(balanceExpenses([view(dinner)], 'uB', people, true)).toMatchObject({ expenses: [dinner], waiting: [] });
  });

  test('a deleted ordinary expense is simply gone', () => {
    expect(balanceExpenses([view(dinner, { deleted: true, confirmed: dinner })], 'uB', people, true).expenses).toEqual([]);
  });
});
