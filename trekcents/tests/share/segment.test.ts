import { MAX_SEGMENTS, segmentTransactions } from '../../src/share/segment';

const NOW = Date.UTC(2026, 9, 12);
const seg = (t: string) => segmentTransactions(t, 'base', NOW, { sourceKind: 'IMAGE' });

test('merchant-then-amount list with date trailers yields one candidate per transaction', () => {
  const r = seg(`STARBUCKS #1234
-$5.40
Oct 11, 2026
Pending
SHELL OIL 5512
-$42.10
Oct 10, 2026
Whole Foods Market
-$87.33
Oct 9, 2026`)!;
  expect(r.map((c) => [c.merchant, c.amountText, c.transactionDate])).toEqual([
    ['Starbucks', '5.40', '2026-10-11'],
    ['Shell Oil', '42.10', '2026-10-10'],
    ['Whole Foods Market', '87.33', '2026-10-09'],
  ]);
  expect(r.map((c) => c.candidateId)).toEqual(['base-1', 'base-2', 'base-3']);
  expect(r.every((c) => c.sourceKind === 'IMAGE' && c.expiresAt === NOW + 30 * 60 * 1000)).toBe(true);
});

test('date headers carry over to following rows; Today/Yesterday never invent a date', () => {
  const r = seg(`Today
Uber Eats $18.20
Netflix $15.49
Yesterday
Target $64.00
October 8, 2026
CVS Pharmacy $12.75
Lyft $9.80`)!;
  expect(r.map((c) => [c.merchant, c.transactionDate])).toEqual([
    ['Uber Eats', undefined],
    ['Netflix', undefined],
    ['Target', undefined],
    ['CVS Pharmacy', '2026-10-08'],
    ['Lyft', '2026-10-08'],
  ]);
});

test('amount-first lists attach the following merchant line', () => {
  const r = seg(`-$5.40
Starbucks
-$42.10
Shell Oil`)!;
  expect(r.map((c) => [c.merchant, c.amountText])).toEqual([['Starbucks', '5.40'], ['Shell Oil', '42.10']]);
});

test('credits, failed rows and balance-only lines are dropped', () => {
  const r = seg(`Payroll Deposit
+$2,500.00
Starbucks
-$5.40
Declined: Apple Store
-$99.00
Corner Deli
-$11.00
Available balance $1,204.00`)!;
  expect(r.map((c) => c.merchant)).toEqual(['Starbucks', 'Corner Deli']);
});

test('fewer than two usable transactions is not a list', () => {
  expect(seg('Starbucks\n-$5.40\nOct 11, 2026')).toBeNull();
  expect(seg('Payroll\n+$2,500.00\nStarbucks\n-$5.40')).toBeNull();
  expect(seg('INR 1,850.00 spent at UBER using card ending 1234.')).toBeNull();
  expect(seg('')).toBeNull();
});

test('a receipt or an amount/tip/total breakdown is never split into a list', () => {
  expect(seg(`Corner Cafe\nLatte $4.50\nMuffin $3.50\nSubtotal $8.00\nTax $0.70\nTotal $8.70\nThank you`)).toBeNull();
  expect(seg(`Dinner\nAmount $50.00\nTip $10.00\nTotal $60.00`)).toBeNull();
});

test('caps the list at the maximum', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `Shop ${String.fromCharCode(65 + (i % 26))}${i}x\n-$${i + 1}.00`).join('\n');
  expect(seg(lines)!.length).toBe(MAX_SEGMENTS);
});

test('raw lines never appear on the candidates', () => {
  const r = seg(`Starbucks\n-$5.40\nShell Oil\n-$42.10`)!;
  expect(JSON.stringify(r)).not.toMatch(/-\$5\.40|Shell Oil\\n/);
});
