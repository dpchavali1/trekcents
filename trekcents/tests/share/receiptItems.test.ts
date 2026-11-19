// Receipt line items (roadmap F2): item lines, quantities, subtotal, tax / service / tip / discount and the total,
// read from OCR lines, plus the "totals don't match" check. Pure; nothing here is stored.
import { cleanAmount } from '../../src/share/amounts';
import type { RecognizedLine } from '../../src/share/ocr';
import { finalTotalRow, receiptTotal } from '../../src/share/receipt';
import { mergeLayoutRows, parseReceiptItems } from '../../src/share/receiptItems';
import { draftFromReceipt } from '../../src/features/expenses/itemizeForm';

const us = [
  'LUIGI\'S TRATTORIA',
  '123 Main St, Springfield IL 62701',
  'Table 12   Server: Ann',
  '10/12/2026 8:14 PM',
  'Pizza                 18.00',
  'Pasta                 16.00',
  '2 x Beer               8.00',
  'Dessert                7.00',
  'Subtotal              49.00',
  'Sales Tax 8.5%         4.20',
  'Tip                   10.00',
  'TOTAL                 63.20',
  'VISA ****1234         63.20',
  'Thank you!',
];

test('a restaurant receipt: items, quantities, extras and total', () => {
  const r = parseReceiptItems(us, 'USD')!;
  expect(r.merchant).toBe('LUIGI\'S TRATTORIA');
  expect(r.items).toEqual([
    { name: 'Pizza', quantity: 1, amountMinor: 1800 },
    { name: 'Pasta', quantity: 1, amountMinor: 1600 },
    { name: 'Beer', quantity: 2, amountMinor: 800 },
    { name: 'Dessert', quantity: 1, amountMinor: 700 },
  ]);
  expect(r.subtotalMinor).toBe(4900);
  expect(r.extras).toEqual([
    { kind: 'TAX', label: 'Sales Tax 8.5%', amountMinor: 420 },
    { kind: 'TIP', label: 'Tip', amountMinor: 1000 },
  ]);
  expect(r.totalMinor).toBe(6320);
  expect(r.mismatchMinor).toBe(0);
  expect(r.subtotalMismatchMinor).toBe(0);
});

test('an Indian bill: qty / rate / amount columns, split GST, service charge and a discount', () => {
  const r = parseReceiptItems([
    'Hotel Saravana Bhavan',
    'GSTIN 33AAAAA0000A1Z5',
    'Item            Qty   Rate    Amount',
    'Masala Dosa      2    90.00   180.00',
    'Filter Coffee    3    40.00   120.00',
    'Paneer Tikka x1          250.00',
    'Sub Total                550.00',
    'Discount                 -50.00',
    'Service Charge 5%         25.00',
    'CGST 2.5%                 12.50',
    'SGST 2.5%                 12.50',
    'Grand Total ₹            550.00',
  ], 'INR')!;
  expect(r.items).toEqual([
    { name: 'Masala Dosa', quantity: 2, amountMinor: 18000 },
    { name: 'Filter Coffee', quantity: 3, amountMinor: 12000 },
    { name: 'Paneer Tikka', quantity: 1, amountMinor: 25000 },
  ]);
  expect(r.extras.map((x) => [x.kind, x.amountMinor])).toEqual([
    ['DISCOUNT', -5000], ['SERVICE', 2500], ['TAX', 1250], ['TAX', 1250],
  ]);
  expect(r.totalMinor).toBe(55000);
  expect(r.mismatchMinor).toBe(0);
});

test('totals that do not add up are reported, not hidden', () => {
  const lines = us.map((l) => (l.startsWith('Pasta') ? 'Pasta                 15.00' : l));
  const r = parseReceiptItems(lines, 'USD')!;
  expect(r.mismatchMinor).toBe(100); // the receipt says 1.00 more than its lines
  expect(r.subtotalMismatchMinor).toBe(100);
});

test('payment lines after the total are not items', () => {
  const r = parseReceiptItems(us, 'USD')!;
  expect(r.items.map((i) => i.name)).not.toContain('VISA ****1234');
});

test('trailing tax flags and currency signs around a price are allowed', () => {
  const r = parseReceiptItems(['STORE', 'Milk 2% $4.99 F', 'Bread $3.50 T', 'Total $8.49'], 'USD')!;
  expect(r.items).toEqual([
    { name: 'Milk 2%', quantity: 1, amountMinor: 499 },
    { name: 'Bread', quantity: 1, amountMinor: 350 },
  ]);
});

test('no item lines means no itemized receipt', () => {
  expect(parseReceiptItems(['Paid to Ravi', '₹500.00', 'UPI ref 1234'], 'INR')).toBeNull();
});

test('no total still returns the items, with nothing to compare against', () => {
  const r = parseReceiptItems(['Pizza 18.00', 'Pasta 16.00'], 'USD')!;
  expect(r.totalMinor).toBeUndefined();
  expect(r.mismatchMinor).toBe(0);
});

test('iOS layout: a name and its price on the same row become one line', () => {
  const at = (text: string, left: number, top: number): RecognizedLine => ({ text, left, top, width: 0.2, height: 0.02 });
  expect(mergeLayoutRows([
    at('Pizza', 0.1, 0.300), at('18.00', 0.8, 0.302),
    at('Pasta', 0.1, 0.330), at('16.00', 0.8, 0.329),
    at('TOTAL', 0.1, 0.400), at('34.00', 0.8, 0.401),
  ])).toEqual(['Pizza  18.00', 'Pasta  16.00', 'TOTAL  34.00']);
});

describe('signed adjustments', () => {
  it.each([
    ['Tax -5.00'],
    ['Tax (5.00)'],
    ['Service charge -5.00'],
    ['Tip -5.00'],
  ])('a printed reduction "%s" stays a reduction', (line) => {
    const r = parseReceiptItems(['DINER', 'Food 100.00', line, 'Total 95.00'], 'USD');
    expect(r?.extras).toEqual([{ kind: 'DISCOUNT', label: line.replace(/\s*[-(].*$/, ''), amountMinor: -500 }]);
    expect(r?.mismatchMinor).toBe(0);
  });
  it('the draft subtracts it instead of adding a positive charge', () => {
    const r = parseReceiptItems(['DINER', 'Food 100.00', 'Tax -5.00', 'Total 95.00'], 'USD')!;
    const d = draftFromReceipt(r, 'USD');
    expect(d.extras.TAX.amountText).toBe('');
    expect(d.extras.DISCOUNT.amountText).toBe('5.00');
  });
});

test('a dot-decimal price keeps Western and Indian comma grouping, and rejects any other', () => {
  expect(cleanAmount('1,234.56')).toBe('1234.56');
  expect(cleanAmount('1,23,456.78')).toBe('123456.78');
  expect(cleanAmount('1,23.45')).toBeNull();
  const ok = parseReceiptItems(['STORE', 'Product 1,234.56', 'Gift 1,23,456.78', 'Total 1,24,691.34'], 'INR');
  expect(ok?.items.map((i) => i.amountMinor)).toEqual([123456, 12345678]);
  expect(ok?.totalMinor).toBe(12469134);
  expect(parseReceiptItems(['STORE', 'Product 1,23.45', 'Total 1,23.45'], 'USD')).toBeNull();
});

test.each(['VAT', 'GST', 'Tax', 'CGST', 'SGST', 'IGST', 'HST'])('a trailing "Total %s" summary is not the bill total', (tax) => {
  const lines = ['BISTRO', 'Food 100.00', 'Total 120.00', `Total ${tax} 20.00`];
  expect(finalTotalRow(lines)).toBe(2);
  expect(receiptTotal(lines)).toBe('120.00');
  expect(parseReceiptItems(lines, 'USD')?.totalMinor).toBe(12000);
});

test('"Total incl. VAT" is still the bill total', () => {
  expect(receiptTotal(['CAFE', 'Food 100.00', 'VAT 20.00', 'Total incl. VAT 120.00'])).toBe('120.00');
});

describe('grocery receipts (weight lines and product codes)', () => {
  // A US grocery receipt as read on a phone: product codes after names, "N"/"F" tax flags, weighed produce with
  // the price on the next line, an "O" flag read as "0" and "lb" read as "1b".
  const lines = [
    'Walmart', '# ITEMS SOLD 9',
    'MAND 3 BAG 681131305300 F 4.97 N', 'MKS LOAF 194346196480 F 4.97 N', 'FRENCH BREAD 200989000000 F 1.47 N',
    'GUAVA CLAM 614360000480 F 3.37 N',
    'BANANAS 000000040110 F', '4.75 lb. @ 1.00 1b. / 0.38 1.81 0',
    'GALA APPLES 736264041350 F', '2.85lb.@ 1.00 1b. / 1.14 3.25 N',
    'PAPAYA 000000031120 F', '3.10 lb. @ 1.00 lb. / 1.24 3.84 N',
    'BG PINEA 194346194000 F 3.93 N', 'BG PINEA 194346194000 F 3.93 N',
    'SUBTOTAL 31.54', 'TOTAL 31.54', 'MCARD TEND 31.54', 'CHANGE DUE 0.00',
  ];

  test('every item is read, named without its code, and the items add up', () => {
    const r = parseReceiptItems(lines, 'USD')!;
    expect(r.items.map((i) => [i.name, i.amountMinor])).toEqual([
      ['MAND 3 BAG', 497], ['MKS LOAF', 497], ['FRENCH BREAD', 147], ['GUAVA CLAM', 337],
      ['BANANAS', 181], ['GALA APPLES', 325], ['PAPAYA', 384], ['BG PINEA', 393], ['BG PINEA', 393],
    ]);
    expect(r.subtotalMismatchMinor).toBe(0);
    expect(r.mismatchMinor).toBe(0);
  });

  test('a kg line and a count line take the name above', () => {
    const r = parseReceiptItems(['TOMATO', '0.512 kg @ 2.40/kg 1.23', 'LIMES', '3 @ 0.50 1.50', 'Total 2.73'], 'EUR')!;
    expect(r.items.map((i) => [i.name, i.amountMinor])).toEqual([['TOMATO', 123], ['LIMES', 150]]);
  });

  test('a weight line with no name above keeps its own text, and a short number is not a product code', () => {
    const r = parseReceiptItems(['2.00 lb @ 1.50/lb 3.00', 'Room 12 Coffee 4.00', 'Total 7.00'], 'USD')!;
    expect(r.items.map((i) => i.name)).toEqual(['2.00 lb @ 1.50/lb', 'Room 12 Coffee']);
  });
});
