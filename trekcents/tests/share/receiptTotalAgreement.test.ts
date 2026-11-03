// One fixture set, three readers: sharing (receiptTotal), bill check/scan (findReceiptTotal) and itemization
// (parseReceiptItems) must agree on which printed amount is the bill's final total.
import { findReceiptTotal } from '../../src/domain/receiptTotal';
import { receiptTotal } from '../../src/share/receipt';
import { parseReceiptItems } from '../../src/share/receiptItems';

const FIXTURES: { name: string; lines: string[]; totalMinor: number; mismatchMinor: number }[] = [
  {
    name: 'a total including tip after an intermediate total',
    lines: ['CAFE', 'Food USD 100.00', 'Subtotal 100.00', 'Total USD 100.00', 'Tip 20.00', 'Total including tip USD 120.00', 'Thank you'],
    totalMinor: 12000,
    mismatchMinor: 0,
  },
  {
    name: 'a plain total re-printed after a service charge',
    lines: ['BISTRO', 'Pasta 100.00', 'Total 100.00', 'Service charge 10.00', 'Total 110.00'],
    totalMinor: 11000,
    mismatchMinor: 0,
  },
  {
    name: 'a grand total whose label mentions tax',
    lines: ['KIOSK', 'Coffee 4.00', 'Subtotal 4.00', 'Tax 0.40', 'Grand Total (incl. tax) 4.40'],
    totalMinor: 440,
    mismatchMinor: 0,
  },
  {
    name: 'money handed over after the total is never the total',
    lines: ['DELI', 'Sandwich 80.00', 'Total 80.00', 'Amount paid 100.00', 'Change 20.00'],
    totalMinor: 8000,
    mismatchMinor: 0,
  },
];

describe.each(FIXTURES)('$name', ({ lines, totalMinor, mismatchMinor }) => {
  test('sharing', () => {
    expect(receiptTotal(lines)).toBe((totalMinor / 100).toFixed(2));
  });
  test('bill check and scan', () => {
    expect(findReceiptTotal(lines, 'USD')?.amountMinor).toBe(totalMinor);
  });
  test('itemization', () => {
    const r = parseReceiptItems(lines, 'USD');
    expect(r?.totalMinor).toBe(totalMinor);
    expect(r?.mismatchMinor).toBe(mismatchMinor);
  });
});
