// Split by amount / percentage / shares in the entry form (roadmap E3): typed values become the canonical
// splitShares the server accepts, the remainder is exact, and a saved share split round-trips through edit.
import { allocate, type Participant } from '../../src/domain/allocate';
import { parseExpenseFields } from '../../src/domain/expenseCommands';
import { emptyEntry, entryErrorMessage, entryFromExpense, lateInSplit, validateEntry, type EntryContext, type EntryState } from '../../src/features/expenses/entryForm';
import { splitLabelOf } from '../../src/features/expenses/ExpenseForm';
import { parseShare, percentText, summarizeShares } from '../../src/features/expenses/shareSplit';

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
  ...emptyEntry('2026-10-08', 'a'), amountText: '450', description: 'Dinner', ...patch,
});

test('typed values parse to their stored form', () => {
  expect(parseShare('EXACT', '300.5', 'INR')).toBe(30050);
  expect(parseShare('EXACT', '1,200', 'INR')).toBe(120000);
  expect(parseShare('EXACT', '1.234', 'INR')).toBeNull();
  expect(parseShare('EXACT', '', 'INR')).toBe(0);
  expect(parseShare('PERCENT', '033.50', 'INR')).toBe('33.5');
  expect(parseShare('PERCENT', '0.000000001', 'INR')).toBeNull();
  expect(parseShare('PERCENT', '100.01', 'INR')).toBeNull();
  expect(parseShare('PERCENT', '', 'INR')).toBe('0');
  expect(parseShare('WEIGHTED', '2', 'INR')).toBe(2);
  expect(parseShare('WEIGHTED', '1.5', 'INR')).toBeNull();
  expect(parseShare('WEIGHTED', '1000001', 'INR')).toBeNull();
});

test('the remainder is exact', () => {
  const s = summarizeShares('PERCENT', { a: '33.33333333', b: '33.33333333', c: '' }, null, 'INR');
  expect(percentText(s.remaining!)).toBe('33.33333334');
  expect(summarizeShares('EXACT', { a: '300', b: '100' }, 45000, 'INR').remaining).toBe(5000n);
  expect(summarizeShares('EXACT', { a: '300', b: '100' }, null, 'INR').remaining).toBeNull();
});

test('a split by amount saves canonical shares the server accepts', () => {
  const r = validateEntry(entry({ shareMode: 'EXACT', shareTexts: { a: '300', b: '150.00', c: '0' } }), ctx, 0);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.expense.splitMode).toBe('EXACT');
  expect(r.expense.splitShares).toEqual([{ participantId: 'a', value: 30000 }, { participantId: 'b', value: 15000 }]);
  expect(r.expense.explicitParticipantIds).toBeUndefined();
  const { groupId: _, ...fields } = r.expense;
  const parsed = parseExpenseFields({ ...fields, expenseId: 'e1' });
  expect(parsed.splitShares).toEqual(r.expense.splitShares);
  expect([...allocate({ ...r.expense, expenseId: 'e1' }, people, '2026-10-01')]).toEqual([['a', 30000], ['b', 15000]]);
});

test('amounts that do not add up are a split error with what is left', () => {
  const r = validateEntry(entry({ shareMode: 'EXACT', shareTexts: { a: '300', b: '100' } }), ctx, 0);
  expect(r.ok).toBe(false);
  if (r.ok) return;
  expect(r.first).toBe('split');
  expect(entryErrorMessage(r.errors[0], ctx)).toBe('₹50.00 is still to be split.');
  const over = validateEntry(entry({ shareMode: 'PERCENT', shareTexts: { a: '60', b: '50' } }), ctx, 0);
  expect(!over.ok && entryErrorMessage(over.errors[0], ctx)).toBe('That is 10% more than the total.');
});

test('unreadable values name the person', () => {
  const r = validateEntry(entry({ shareMode: 'WEIGHTED', shareTexts: { a: '1', b: '1.5' } }), ctx, 0);
  expect(!r.ok && entryErrorMessage(r.errors[0], ctx)).toBe('Check the shares for Balu: whole numbers, like 1 or 2.');
});

test('all zeros is an empty split', () => {
  const r = validateEntry(entry({ shareMode: 'WEIGHTED', shareTexts: { a: '0', b: '' } }), ctx, 0);
  expect(!r.ok && r.errors.map((e) => e.code)).toEqual(['EMPTY']);
});

test('a share for someone who joins later needs the "include anyway" answer', () => {
  const state = entry({ shareMode: 'PERCENT', shareTexts: { a: '50', c: '50' } });
  expect(lateInSplit(state, ctx)).toEqual(['c']);
  const r = validateEntry(state, ctx, 0);
  expect(!r.ok && r.errors.map((e) => e.code)).toEqual(['BEFORE_JOIN']);
});

test('editing a saved share split round-trips it', () => {
  const r = validateEntry(entry({ paidCurrency: 'USD', rateText: '83', amountText: '10', shareMode: 'EXACT', shareTexts: { a: '7.5', b: '2.50' } }), ctx, 0);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  const back = entryFromExpense({ ...r.expense, expenseId: 'e1' }, ctx);
  expect(back.shareMode).toBe('EXACT');
  expect(back.shareTexts).toEqual({ a: '7.50', b: '2.50' });
  const again = validateEntry(back, ctx, 0);
  expect(again.ok && again.expense.splitShares).toEqual(r.expense.splitShares);
});

test('labels show each person\'s part', () => {
  expect(splitLabelOf({ splitMode: 'EXACT', splitShares: [{ participantId: 'a', value: 30000 }], originalCurrencyCode: 'INR' }, people)).toBe('Asha ₹300.00');
  expect(splitLabelOf({ splitMode: 'PERCENT', splitShares: [{ participantId: 'a', value: '60' }, { participantId: 'b', value: '40' }] }, people)).toBe('Asha 60%, Balu 40%');
  expect(splitLabelOf({ splitMode: 'WEIGHTED', splitShares: [{ participantId: 'a', value: 1 }, { participantId: 'b', value: 2 }] }, people)).toBe('Asha 1 share, Balu 2 shares');
  expect(splitLabelOf({ splitMode: 'AUTO_ELIGIBLE' }, people)).toBe('Everyone sharing on this date');
});

test.each(['EXACT', 'PERCENT', 'WEIGHTED'] as const)('%s rejects malformed grouping rather than increasing a typed value', (mode) => {
  expect(parseShare(mode, '1,5', 'INR')).toBeNull();
  expect(parseShare(mode, '1,,000', 'INR')).toBeNull();
});
