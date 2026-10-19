import { findPossibleDuplicate, type DuplicateExpense } from '../../src/domain/duplicateExpense';

let n = 0;
const ex = (description: string, minor: number, expenseDate = '2026-03-10', extra: Partial<DuplicateExpense> = {}): DuplicateExpense =>
  ({ expenseId: `e${++n}`, description, expenseDate, originalAmountMinor: minor, originalCurrencyCode: 'USD', ...extra });
const cand = (description: string, amountMinor: number, date = '2026-03-10', currencyCode = 'USD') => ({ description, amountMinor, date, currencyCode });

test('same amount, day and place is flagged; the same place spelled differently too', () => {
  const dinner = ex('Joe’s Pizza', 4500);
  expect(findPossibleDuplicate(cand('JOES PIZZA #12', 4500), [dinner])).toBe(dinner);
});

test('one day apart still matches, two days does not', () => {
  const e = ex('Uber', 1200, '2026-03-10');
  expect(findPossibleDuplicate(cand('Uber', 1200, '2026-03-11'), [e])).toBe(e);
  expect(findPossibleDuplicate(cand('Uber', 1200, '2026-03-12'), [e])).toBeNull();
});

test('different amount, currency or place is not flagged', () => {
  const e = ex('Uber', 1200);
  expect(findPossibleDuplicate(cand('Uber', 1201), [e])).toBeNull();
  expect(findPossibleDuplicate(cand('Uber', 1200, '2026-03-10', 'EUR'), [e])).toBeNull();
  expect(findPossibleDuplicate(cand('Museum', 1200), [e])).toBeNull();
});

test('a blank description on either side does not rule a match out', () => {
  const e = ex('', 800);
  expect(findPossibleDuplicate(cand('Coffee', 800), [e])).toBe(e);
  expect(findPossibleDuplicate(cand('', 800), [ex('Coffee', 800)])).not.toBeNull();
});

test('ignores deleted expenses, repayments, the one being edited and a zero amount; prefers the closest date', () => {
  const del = ex('Uber', 1200, '2026-03-10', { deletedAt: 1 });
  const pay = ex('Uber', 1200, '2026-03-10', { categoryId: 'settlement' });
  const self = ex('Uber', 1200);
  expect(findPossibleDuplicate(cand('Uber', 1200), [del, pay, self], self.expenseId)).toBeNull();
  expect(findPossibleDuplicate(cand('Uber', 0), [ex('Uber', 0)])).toBeNull();
  const near = ex('Uber', 1200, '2026-03-10'), far = ex('Uber', 1200, '2026-03-11');
  expect(findPossibleDuplicate(cand('Uber', 1200, '2026-03-10'), [far, near])).toBe(near);
});

import { recurringSeedOf } from '../../src/domain/recurringSeed';

test('recurringSeedOf starts a month later and refuses repayments, several payers and unequal splits', () => {
  const e = { description: 'Rent', originalAmountMinor: 50000, originalCurrencyCode: 'INR', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE', categoryId: 'other', expenseDate: '2026-01-31' };
  expect(recurringSeedOf(e)).toMatchObject({ description: 'Rent', startDate: '2026-02-28', splitMode: 'AUTO_ELIGIBLE' });
  expect(recurringSeedOf({ ...e, splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'b'] })?.explicitParticipantIds).toEqual(['a', 'b']);
  expect(recurringSeedOf({ ...e, categoryId: 'settlement' })).toBeNull();
  expect(recurringSeedOf({ ...e, payerContributions: [{}] })).toBeNull();
  expect(recurringSeedOf({ ...e, splitMode: 'EXACT' })).toBeNull();
});
