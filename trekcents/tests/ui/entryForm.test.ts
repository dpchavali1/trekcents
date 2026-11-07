// The "Add an expense" card's rules (spec 2.4, 2.5, 4.3–4.4): inline,
// field-specific errors in focus order; a quick pick prefills an editable,
// correctly categorised expense (AT-018 logic half); exact amounts.
import type { Participant } from '../../src/domain/allocate';
import { quickPicks } from '../../src/domain/quickpicks';
import { BUILT_IN_CATEGORIES } from '../../src/domain/categories';
import {
  categoryFor,
  conversionPreview,
  emptyEntry,
  entryErrorMessage,
  entryFromExpense,
  fieldsTouchedBy,
  preJoinKey,
  splitPreview,
  suggestedTags,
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
  ['12a', 'INVALID_FORMAT', 'Use digits, with a point for decimals, like 450 or 1,250.50.'],
])('amount %s gives %s', (amountText, code, message) => {
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText, description: 'x' }, ctx, 0);
  if (r.ok) throw new Error('expected errors');
  expect(r.errors[0]).toEqual({ field: 'amount', code, currencyCode: 'INR' });
  expect(entryErrorMessage(r.errors[0], ctx)).toBe(message);
});

test('the payer-date rule shows under "Who paid" with the first allowed date', () => {
  const r = validateEntry({ ...emptyEntry('2026-10-03', 'b'), amountText: '100', description: 'Tea' }, ctx, 0);
  if (r.ok) throw new Error('expected errors');
  expect(r.errors).toEqual([{ field: 'payer', code: 'BEFORE_JOIN', date: '2026-10-05', participantId: 'b' }]);
  expect(r.first).toBe('payer');
  // Spec 10.3 "Join date mismatch" copy.
  expect(entryErrorMessage(r.errors[0], ctx)).toBe('Balu joined on 5 Oct 2026. Choose that date or later to make Balu the payer.');
});

test('a date before the group started is accepted and kept as entered', () => {
  const r = validateEntry({ ...emptyEntry('2026-09-30', 'a'), amountText: '100', description: 'Tea' }, ctx, 0);
  expect(r.ok && r.expense.expenseDate).toBe('2026-09-30');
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
  expect(state).toMatchObject({ amountText: '0.05', description: 'Toffee', chosenCategoryId: 'food', payerId: 'a', expenseDate: '2026-10-08', receiptId: null });
  expect(state).toMatchObject({ paidCurrency: null, rateText: '', splitIds: null });
  const again = validateEntry(state, ctx, 5);
  expect(again.ok && again.expense).toEqual(r.expense);
});

test('zero-decimal currencies refuse decimals with their own message', () => {
  const jpy = { ...ctx, currencyCode: 'JPY' };
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText: '10.5', description: 'Tea' }, jpy, 0);
  if (r.ok) throw new Error('expected errors');
  expect(entryErrorMessage(r.errors[0], jpy)).toBe('JPY has no decimals.');
});

// ---- T10: paid in another currency (spec 4.1 #2, 5.1) ----

const usd = (amountText: string, rateText: string) => ({
  ...emptyEntry('2026-10-08', 'a'),
  amountText,
  description: 'Dinner',
  paidCurrency: 'USD',
  rateText,
});

test('AT-010: USD 25 at 83.2 in an INR group keeps the original and freezes the converted amount', () => {
  const r = validateEntry(usd('25', '83.20'), ctx, 99);
  if (!r.ok) throw new Error('expected ok');
  expect(r.expense).toMatchObject({
    originalCurrencyCode: 'USD',
    originalAmountMinor: 2500,
    originalCurrencyExponent: 2,
    rateToGroupCurrency: '83.2',
    rateSource: 'MANUAL',
    rateEnteredAt: 99,
    convertedGroupAmountMinor: 208000,
  });
  expect(conversionPreview(usd('25', '83.2'), ctx)).toBe('USD 25.00 × 83.2 = INR 2,080.00');
  // Edit rehydrates the original amount, currency and typed rate.
  const back = entryFromExpense({ ...r.expense, expenseId: 'e1' }, ctx);
  expect(back).toMatchObject({ amountText: '25.00', paidCurrency: 'USD', rateText: '83.2' });
  const again = validateEntry(back, ctx, 99);
  expect(again.ok && again.expense).toEqual(r.expense);
});

test('AT-012: amounts parse in the paid currency (JPY 0 and KWD 3 decimals)', () => {
  const jpy = validateEntry({ ...usd('1500', '0.56'), paidCurrency: 'JPY' }, ctx, 0);
  expect(jpy.ok && [jpy.expense.originalAmountMinor, jpy.expense.convertedGroupAmountMinor]).toEqual([1500, 84000]);
  const kwd = validateEntry({ ...usd('1.234', '271.5'), paidCurrency: 'KWD' }, ctx, 0);
  expect(kwd.ok && [kwd.expense.originalAmountMinor, kwd.expense.convertedGroupAmountMinor]).toEqual([1234, 33503]);
  const bad = validateEntry({ ...usd('10.5', '0.56'), paidCurrency: 'JPY' }, ctx, 0);
  expect(!bad.ok && entryErrorMessage(bad.errors[0], ctx)).toBe('JPY has no decimals.');
});

test.each([
  ['', 'Enter the rate: how many INR one unit was worth.'],
  ['83,2x', 'Type the rate as a number, like 0.012. Your entry is kept.'],
  ['0', 'The rate must be more than zero.'],
  ['1.12345678901', 'Use at most 10 digits after the point.'],
  ['0.0000000001', 'At this rate the amount is less than the smallest INR unit.'],
  ['999999999999', 'At this rate the amount is more than ₹1,00,00,00,000.00.'],
])('AT-013: rate %p is refused inline with the draft kept', (rateText, message) => {
  const state = usd('25', rateText);
  const r = validateEntry(state, ctx, 0);
  if (r.ok) throw new Error('expected errors');
  expect(r.first).toBe('rate');
  expect(r.errors.map((e) => entryErrorMessage(e, ctx))).toEqual([message]);
  expect(state.rateText).toBe(rateText);
});

test('the rate is checked after the amount, description, payer, date and split', () => {
  const r = validateEntry({ ...usd('', ''), description: '', payerId: null, splitIds: [] }, ctx, 0);
  expect(!r.ok && r.errors.map((e) => e.field)).toEqual(['amount', 'description', 'payer', 'split', 'rate']);
});

test('UX phase 3: a bad rate is focused before a missing description, since it sits under the amount', () => {
  const r = validateEntry({ ...usd('25', ''), description: '' }, ctx, 0);
  expect(!r.ok && r.first).toBe('rate');
});

test('UX phase 3: the split preview shows each share in the group currency once the entry is valid', () => {
  const ready = { ...emptyEntry('2026-10-08', 'a'), amountText: '301', description: 'Cab' };
  expect(splitPreview(ready, ctx)).toEqual([
    { name: 'Asha', amount: '₹150.50' },
    { name: 'Balu', amount: '₹150.50' },
  ]);
  // Before Balu joins only Asha shares; a foreign amount previews converted.
  expect(splitPreview({ ...ready, expenseDate: '2026-10-02' }, ctx)).toEqual([{ name: 'Asha', amount: '₹301.00' }]);
  expect(splitPreview({ ...usd('10', '83.2'), expenseDate: '2026-10-02' }, ctx)).toEqual([{ name: 'Asha', amount: '₹832.00' }]);
  // Nothing to preview while the entry has a problem.
  expect(splitPreview({ ...ready, amountText: '' }, ctx)).toBeNull();
});

// ---- T10: split with some people (spec 4.2, 3.3) ----

test('an explicit split is saved sorted and without duplicates', () => {
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText: '90', description: 'Cab', splitIds: ['b', 'a', 'b'] }, ctx, 0);
  expect(r.ok && [r.expense.splitMode, r.expense.explicitParticipantIds]).toEqual(['EXPLICIT_EQUAL', ['a', 'b']]);
});

test('an empty explicit split is refused', () => {
  const r = validateEntry({ ...emptyEntry('2026-10-08', 'a'), amountText: '90', description: 'Cab', splitIds: [] }, ctx, 0);
  expect(!r.ok && r.errors).toEqual([{ field: 'split', code: 'EMPTY' }]);
});

test('including someone before they joined needs a one-time confirmation for that date', () => {
  const state = { ...emptyEntry('2026-10-03', 'a'), amountText: '90', description: 'Cab', splitIds: ['a', 'b'] };
  const r = validateEntry(state, ctx, 0);
  if (r.ok) throw new Error('expected errors');
  expect(r.errors).toEqual([{ field: 'split', code: 'BEFORE_JOIN', participantIds: ['b'], key: '2026-10-03|b' }]);
  expect(entryErrorMessage(r.errors[0], ctx)).toBe('This cost is before Balu joined. Include them anyway?');
  expect(preJoinKey(state, ctx)).toBe('2026-10-03|b');
  expect(validateEntry({ ...state, preJoinOk: '2026-10-03|b' }, ctx, 0).ok).toBe(true);
  // A different date is a different question.
  expect(validateEntry({ ...state, expenseDate: '2026-10-02', preJoinOk: '2026-10-03|b' }, ctx, 0).ok).toBe(false);
  // The payer-date rule is never overridden by it.
  const payer = validateEntry({ ...state, payerId: 'b', preJoinOk: '2026-10-03|b' }, ctx, 0);
  expect(!payer.ok && payer.errors.map((e) => e.code)).toEqual(['BEFORE_JOIN']);
});

test('fixing a field clears only its own messages', () => {
  expect(fieldsTouchedBy({ rateText: '1' })).toEqual(['rate']);
  expect(fieldsTouchedBy({ expenseDate: '2026-10-09' }).sort()).toEqual(['date', 'payer', 'split']);
});

test('the Suggested tag shows only while the field still holds the remembered value', () => {
  const base = { ...emptyEntry('2026-10-02', 'a'), chosenCategoryId: 'food', splitIds: ['a', 'b'], suggested: { categoryId: 'food', splitIds: ['b', 'a'] } };
  expect(suggestedTags(base)).toEqual({ category: true, split: true });
  expect(suggestedTags({ ...base, chosenCategoryId: 'transport' })).toEqual({ category: false, split: true });
  expect(suggestedTags({ ...base, splitIds: ['a'] })).toEqual({ category: true, split: false });
  expect(suggestedTags({ ...base, splitIds: null })).toEqual({ category: true, split: false });
  expect(suggestedTags({ ...base, shareMode: 'EXACT' })).toMatchObject({ split: false });
  expect(suggestedTags(emptyEntry('2026-10-02', 'a'))).toEqual({ category: false, split: false });
});

test('explicit splits before the group start do not ask for consent from founding members', () => {
  const state = { ...emptyEntry('2026-09-30', 'a'), amountText: '100', description: 'Booking', splitIds: ['a'] };
  expect(preJoinKey(state, ctx)).toBeNull();
  expect(validateEntry(state, ctx, 0).ok).toBe(true);
  // Someone joining after the accounting start still needs explicit confirmation.
  expect(preJoinKey({ ...state, splitIds: ['a', 'b'] }, ctx)).toBe('2026-09-30|b');
});
