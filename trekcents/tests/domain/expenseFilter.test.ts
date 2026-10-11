import { filtersActive, matchesFilters, NO_FILTERS } from '../../src/domain/expenseFilter';

const lunch = { description: 'Beach LUNCH', categoryId: 'food', payerParticipantId: 'a' };
const taxi = { description: 'Taxi', payerParticipantId: 'b' }; // no category means Other

test('no filters match everything and are not "active"', () => {
  expect(matchesFilters(lunch, NO_FILTERS)).toBe(true);
  expect(filtersActive(NO_FILTERS)).toBe(false);
  expect(filtersActive({ ...NO_FILTERS, text: '   ' })).toBe(false);
});

test('text is a case-insensitive substring of the description, ignoring surrounding spaces', () => {
  expect(matchesFilters(lunch, { ...NO_FILTERS, text: ' lunch ' })).toBe(true);
  expect(matchesFilters(lunch, { ...NO_FILTERS, text: 'dinner' })).toBe(false);
});

test('the row label is searched too', () => {
  expect(matchesFilters({ description: 'Repayment', categoryId: 'settlement', payerParticipantId: 'b' }, { ...NO_FILTERS, text: 'asha' }, 'Bala paid Asha')).toBe(true);
});

test('category and payer must both match; a missing category is Other', () => {
  expect(matchesFilters(lunch, { ...NO_FILTERS, categoryId: 'food', payerId: 'a' })).toBe(true);
  expect(matchesFilters(lunch, { ...NO_FILTERS, categoryId: 'food', payerId: 'b' })).toBe(false);
  expect(matchesFilters(taxi, { ...NO_FILTERS, categoryId: 'other' })).toBe(true);
  expect(matchesFilters(taxi, { ...NO_FILTERS, categoryId: 'food' })).toBe(false);
  expect(filtersActive({ ...NO_FILTERS, payerId: 'a' })).toBe(true);
});
