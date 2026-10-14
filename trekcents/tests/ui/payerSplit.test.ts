// Several payers on the "Add an expense" card (roadmap E4c): typed amounts per payer become canonical
// payerContributions the server accepts, with the largest payer as payerParticipantId.
import { paidAmounts, type Participant } from '../../src/domain/allocate';
import { parseExpenseFields } from '../../src/domain/expenseCommands';
import { matchesFilters, NO_FILTERS } from '../../src/domain/expenseFilter';
import { emptyEntry, entryErrorMessage, entryFromExpense, fieldsTouchedBy, validateEntry, type EntryContext, type EntryState } from '../../src/features/expenses/entryForm';
import { payerLabelOf } from '../../src/features/expenses/ExpenseForm';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const people: Participant[] = [
  { participantId: 'a', displayName: 'Asha', effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' },
  { participantId: 'b', displayName: 'Balu', effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' },
  { participantId: 'c', displayName: 'Chitra', effectiveFromDate: '2026-10-10', joiningPolicy: 'PROSPECTIVE' },
];
const ctx: EntryContext = { groupId: 'g1', currencyCode: 'INR', accountingStartDate: '2026-10-01', participants: people };
const entry = (patch: Partial<EntryState>): EntryState => ({
  ...emptyEntry('2026-10-08', 'a'), amountText: '1000', description: 'Hotel', ...patch,
});

test('several payers save canonical contributions with the largest as the payer', () => {
  const r = validateEntry(entry({ payerTexts: { a: '400', b: '600', c: '' } }), ctx, 0);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.expense.payerParticipantId).toBe('b');
  expect(r.expense.payerContributions).toEqual([{ participantId: 'a', amountMinor: 40000 }, { participantId: 'b', amountMinor: 60000 }]);
  const { groupId: _, ...fields } = r.expense;
  expect(parseExpenseFields({ ...fields, expenseId: 'e1' }).payerContributions).toEqual(r.expense.payerContributions);
  expect([...paidAmounts({ ...r.expense, expenseId: 'e1' }, people)]).toEqual([['a', 40000], ['b', 60000]]);
});

test('a tie goes to the lowest participant id, as the server requires', () => {
  const r = validateEntry(entry({ payerId: 'b', payerTexts: { b: '500', a: '500' } }), ctx, 0);
  expect(r.ok && r.expense.payerParticipantId).toBe('a');
});

test('one person paying everything is saved as a single payer', () => {
  const r = validateEntry(entry({ payerId: 'a', payerTexts: { a: '0', b: '1000' } }), ctx, 0);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.expense.payerParticipantId).toBe('b');
  expect(r.expense.payerContributions).toBeUndefined();
});

test('payments that do not add up are a payer error with what is left', () => {
  const r = validateEntry(entry({ payerTexts: { a: '400', b: '500' } }), ctx, 0);
  if (r.ok) throw new Error('expected errors');
  expect(r.first).toBe('payer');
  expect(entryErrorMessage(r.errors[0], ctx)).toBe('₹100.00 is still to be paid by someone.');
  const over = validateEntry(entry({ payerTexts: { a: '400', b: '700' } }), ctx, 0);
  if (over.ok) throw new Error('expected errors');
  expect(entryErrorMessage(over.errors[0], ctx)).toBe('That is ₹100.00 more than the total.');
});

test('unreadable or missing payments are payer errors', () => {
  const bad = validateEntry(entry({ payerTexts: { a: '4.005', b: '600' } }), ctx, 0);
  if (bad.ok) throw new Error('expected errors');
  expect(entryErrorMessage(bad.errors[0], ctx)).toBe('Check the amount Asha paid.');
  const none = validateEntry(entry({ payerTexts: { a: '', b: '0' } }), ctx, 0);
  if (none.ok) throw new Error('expected errors');
  expect(entryErrorMessage(none.errors[0], ctx)).toBe('Choose who paid.');
});

test('every payer must have joined by the date', () => {
  const r = validateEntry(entry({ payerTexts: { a: '400', c: '600' } }), ctx, 0);
  if (r.ok) throw new Error('expected errors');
  expect(r.errors).toEqual([{ field: 'payer', code: 'BEFORE_JOIN', date: '2026-10-10', participantId: 'c' }]);
});

test('editing starts from the saved payments and round-trips them', () => {
  const saved = validateEntry(entry({ payerTexts: { a: '400', b: '600' } }), ctx, 0);
  if (!saved.ok) throw new Error('expected ok');
  const state = entryFromExpense({ ...saved.expense, expenseId: 'e1' }, ctx);
  expect(state.payerTexts).toEqual({ a: '400.00', b: '600.00' });
  const again = validateEntry(state, ctx, 0);
  expect(again.ok && again.expense).toEqual(saved.expense);
  // Back to one payer drops the contributions.
  const single = validateEntry({ ...state, payerTexts: null, payerId: 'a' }, ctx, 0);
  expect(single.ok && single.expense.payerContributions).toBeUndefined();
});

test('the amount and the payments clear payer messages', () => {
  expect(fieldsTouchedBy({ payerTexts: {} })).toContain('payer');
  expect(fieldsTouchedBy({ amountText: '1' })).toContain('payer');
});

test('the payer label names each payment', () => {
  expect(payerLabelOf({ payerParticipantId: 'b', payerContributions: [{ participantId: 'a', amountMinor: 40000 }, { participantId: 'b', amountMinor: 60000 }], originalCurrencyCode: 'INR' }, people))
    .toBe('Asha ₹400.00, Balu ₹600.00');
  expect(payerLabelOf({ payerParticipantId: 'b', originalCurrencyCode: 'INR' }, people)).toBe('Balu');
});

test('the Paid by and With filters find every payer', () => {
  const e = { description: 'Hotel', payerParticipantId: 'b', payerContributions: [{ participantId: 'a', amountMinor: 40000 }, { participantId: 'b', amountMinor: 60000 }] };
  expect(matchesFilters(e, { ...NO_FILTERS, payerId: 'a' })).toBe(true);
  expect(matchesFilters(e, { ...NO_FILTERS, involvesId: 'a' }, { involved: ['c'] })).toBe(true);
  expect(matchesFilters(e, { ...NO_FILTERS, payerId: 'c' })).toBe(false);
});
