import { compactCardEligible } from '../../src/share/batchCard';
import { segmentTransactions } from '../../src/share/segment';

const [clear] = segmentTransactions('Starbucks\n-₹540.00\nOct 18, 2026\nShell Oil\n-₹4,210.00\nOct 17, 2026', 'c', 0) ?? [];

test('a clear same-currency transaction with a known payer and no duplicate is eligible', () => {
  expect(compactCardEligible(clear, 'INR', true, null)).toBe(true);
});

test.each([
  ['payer unknown', () => compactCardEligible(clear, 'INR', false, null)],
  ['possible duplicate', () => compactCardEligible(clear, 'INR', true, 'POSSIBLE')],
  ['other currency', () => compactCardEligible(clear, 'USD', true, null)],
  ['no merchant', () => compactCardEligible({ ...clear, merchant: undefined }, 'INR', true, null)],
  ['unusual kind', () => compactCardEligible({ ...clear, kind: 'TRANSFER' }, 'INR', true, null)],
  ['ambiguous amount', () => compactCardEligible({ ...clear, amountAlternatives: [] as never }, 'INR', true, null)],
  ['inferred currency', () => compactCardEligible(clear, 'INR', true, null, { currencyInferred: true })],
  ['alternative amount chosen', () => compactCardEligible(clear, 'INR', true, null, { altChosen: true })],
  ['group only guessed from last use', () => compactCardEligible(clear, 'INR', true, null, { groupSuggestionPending: true })],
  ['assumed currency', () => compactCardEligible({ ...clear, currencyAssumed: true }, 'INR', true, null)],
  ['no amount', () => compactCardEligible({ ...clear, amountText: undefined }, 'INR', true, null)],
  ['no currency', () => compactCardEligible({ ...clear, currencyCode: undefined }, 'INR', true, null)],
  ['no description', () => compactCardEligible({ ...clear, descriptionSuggestion: undefined }, 'INR', true, null)],
  ['amount not high confidence', () => compactCardEligible({ ...clear, confidence: { ...clear.confidence, amount: 'MEDIUM' } }, 'INR', true, null)],
  ['rejected as not an expense', () => compactCardEligible({ ...clear, rejectedReason: 'OTP' } as never, 'INR', true, null)],
  ['whole-receipt capture', () => compactCardEligible({ ...clear, isReceipt: true }, 'INR', true, null)],
])('%s falls back to the full form', (_name, run) => {
  expect(run()).toBe(false);
});
