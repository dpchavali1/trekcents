// The "Add an expense" card's rules (spec 2.4, 2.5, 4.3–4.4): inline,
// field-specific errors in focus order; a quick pick prefills an editable,
// correctly categorised expense (AT-018 logic half); exact amounts.
import type { Participant } from '../../src/domain/allocate';
import { quickPicks } from '../../src/domain/quickpicks';
import { BUILT_IN_CATEGORIES } from '../../src/domain/categories';
import {
  categoryFor,
  emptyEntry,
  entryErrorMessage,
  entryFromExpense,
  validateEntry,
  type EntryContext,
} from '../../src/features/expenses/entryForm';

const people: Participant[] = [
  { participantId: 'a', displayName: 'Asha', effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' },
  { participantId: 'b', displayName: 'Balu', effectiveFromDate: '2026-10-05', joiningPolicy: 'PROSPECTIVE' },
];
const ctx: EntryContext = { groupId: 'g1', currencyCode: 'INR', accountingStartDate: '2026-10-01', participants: people };

test('an empty card reports every missing field, amount first', () => {
  const r = validateEntry(emptyEntry('2026-10-08', null), ctx, 0);
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.first).toBe('amount');
  expect(r.errors.map((e) => e.field)).toEqual(['amount', 'description', 'payer']);
  expect(r.errors.map((e) => entryErrorMessage(e, ctx))).toEqual([
    'Enter how much was paid.',
    'Say what it was for, or tap one of the suggestions.',
    'Choose who paid.',
  ]);
});

test('a later field is focused when earlier ones are fine', () => {
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText: '450' }, ctx, 0);
  expect(r.ok || r.first).toBe('description');
});

test.each([
  ['12.345', 'TOO_MANY_DECIMALS', 'INR allows at most 2 digits after the point.'],
  ['0', 'NOT_POSITIVE', 'The amount must be more than zero.'],
  ['12a', 'INVALID_FORMAT', 'Use digits only, like 450 or 450.50.'],
])('amount %s gives %s', (amountText, code, message) => {
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText, description: 'x' }, ctx, 0);
  if (r.ok) throw new Error('expected errors');
  expect(r.errors[0]).toEqual({ field: 'amount', code });
  expect(entryErrorMessage(r.errors[0], ctx)).toBe(message);
});

test('the payer-date rule shows under "Who paid" with the first allowed date', () => {
  const r = validateEntry({ ...emptyEntry('2026-10-03', 'b'), amountText: '100', description: 'Tea' }, ctx, 0);
  if (r.ok) throw new Error('expected errors');
  expect(r.errors).toEqual([{ field: 'payer', code: 'BEFORE_JOIN', date: '2026-10-05' }]);
  expect(r.first).toBe('payer');
});

test('a date before the group started is refused', () => {
  const r = validateEntry({ ...emptyEntry('2026-09-30', 'a'), amountText: '100', description: 'Tea' }, ctx, 0);
  expect(!r.ok && r.errors).toEqual([{ field: 'date', code: 'BEFORE_START' }]);
});

test('a valid card builds an exact same-currency expense with an AUTO category', () => {
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText: '1,234.50', description: '  Hotel booking ' }, ctx, 77);
  expect(r).toEqual({
    ok: true,
    expense: {
      groupId: 'g1',
      description: 'Hotel booking',
      expenseDate: '2026-10-08',
      payerParticipantId: 'a',
      splitMode: 'AUTO_ELIGIBLE',
      originalCurrencyCode: 'INR',
      originalAmountMinor: 123450,
      originalCurrencyExponent: 2,
      rateToGroupCurrency: '1',
      rateSource: 'SAME_CURRENCY',
      rateEnteredAt: 77,
      convertedGroupAmountMinor: 123450,
      categoryId: 'stay',
      categorySource: 'AUTO',
    },
  });
});

test('AT-018: a quick pick prefills an editable description and its category, saved as the user’s choice', () => {
  const pick = quickPicks([], BUILT_IN_CATEGORIES.map((c) => ({ categoryId: c.id, label: c.label, isBuiltIn: true }))).visible[1];
  expect(pick).toMatchObject({ label: 'Petrol', categoryId: 'fuel' });
  const state = { ...emptyEntry('2026-10-08', 'a'), amountText: '900', description: pick.label, chosenCategoryId: pick.categoryId };
  // Still editable: the user adds detail and the chosen category stays.
  const edited = { ...state, description: 'Petrol to Hampi' };
  const r = validateEntry(edited, ctx, 0);
  expect(r.ok && [r.expense.description, r.expense.categoryId, r.expense.categorySource]).toEqual(['Petrol to Hampi', 'fuel', 'USER']);
});

test('the shown category follows the description until the user picks one', () => {
  expect(categoryFor({ description: 'dinner at beach shack', chosenCategoryId: null }, ctx).categoryId).toBe('food');
  expect(categoryFor({ description: 'dinner at beach shack', chosenCategoryId: 'gifts' }, ctx).categoryId).toBe('gifts');
});

test('editing starts from the saved expense and round-trips it', () => {
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText: '0.05', description: 'Toffee', chosenCategoryId: 'food' }, ctx, 5);
  if (!r.ok) throw new Error('expected ok');
  const state = entryFromExpense({ ...r.expense, expenseId: 'e1' });
  expect(state).toEqual({ amountText: '0.05', description: 'Toffee', chosenCategoryId: 'food', payerId: 'a', expenseDate: '2026-10-08', receiptId: null });
  const again = validateEntry(state, ctx, 5);
  expect(again.ok && again.expense).toEqual(r.expense);
});

test('zero-decimal currencies refuse decimals with their own message', () => {
  const jpy = { ...ctx, currencyCode: 'JPY' };
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText: '10.5', description: 'Tea' }, jpy, 0);
  if (r.ok) throw new Error('expected errors');
  expect(entryErrorMessage(r.errors[0], jpy)).toBe('JPY has no decimals.');
});
