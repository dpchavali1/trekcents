// One fixture set, three readers: sharing (receiptTotal), bill check/scan (findReceiptTotal) and itemization
// (parseReceiptItems) must agree on which printed amount is the bill's final total.
import { findReceiptTotal } from '../../src/domain/receiptTotal';
import { receiptCurrency, receiptTotal } from '../../src/share/receipt';
import { parseReceiptItems } from '../../src/share/receiptItems';

const FIXTURES: { name: string; lines: string[]; currency?: string; total?: string; totalMinor: number; mismatchMinor: number }[] = [
  {
    name: 'decimal-comma euro receipt',
    lines: ['CAFÉ', 'Coffee €8,10', 'Subtotal €8,10', 'Tax €0,90', 'Total €9,00'],
    currency: 'EUR',
    totalMinor: 900,
    mismatchMinor: 0,
  },
  {
    name: 'decimal-comma euro receipt with dot grouping',
    lines: ['HOTEL', 'Room EUR 1.200,00', 'Tax EUR 34,56', 'Total EUR 1.234,56'],
    currency: 'EUR',
    total: '1234.56',
    totalMinor: 123456,
    mismatchMinor: 0,
  },
  {
    name: 'Swiss apostrophe grouping',
    lines: ['UHREN AG', 'Watch CHF 1’200.00', 'VAT 34.50', 'Total CHF 1’234.50'],
    currency: 'CHF',
    total: '1234.50',
    totalMinor: 123450,
    mismatchMinor: 0,
  },
  {
    name: 'Indian lakh grouping',
    lines: ['JEWELLERS', 'Necklace ₹1,25,000.00', 'GST ₹6,250.50', 'Total Amount ₹1,31,250.50'],
    currency: 'INR',
    total: '131250.50',
    totalMinor: 13125050,
    mismatchMinor: 0,
  },
  {
    name: 'zero-decimal yen',
    lines: ['RAMEN YA', 'Ramen ¥900', 'Gyoza ¥900', 'Total ¥1,800'],
    currency: 'JPY',
    total: '1800',
    totalMinor: 1800,
    mismatchMinor: 0,
  },
  {
    name: 'three-decimal dinar',
    lines: ['CAFE', 'Coffee KWD 4.115', 'Tea KWD 8.230', 'Total KWD 12.345'],
    currency: 'KWD',
    total: '12.345',
    totalMinor: 12345,
    mismatchMinor: 0,
  },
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
  {
    name: 'a tax summary printed after the total is not the total',
    lines: ['BISTRO', 'Food 100.00', 'Total 120.00', 'Total VAT 20.00'],
    totalMinor: 12000,
    mismatchMinor: 2000,
  },
];

describe.each(FIXTURES)('$name', ({ lines, currency = 'USD', total, totalMinor, mismatchMinor }) => {
  test('sharing', () => {
    expect(receiptTotal(lines)).toBe(total ?? (totalMinor / 100).toFixed(2));
  });
  test('bill check and scan', () => {
    expect(findReceiptTotal(lines, currency)?.amountMinor).toBe(totalMinor);
  });
  test('itemization', () => {
    const r = parseReceiptItems(lines, currency);
    expect(r?.totalMinor).toBe(totalMinor);
    expect(r?.mismatchMinor).toBe(mismatchMinor);
  });
});

// A format no reader supports must fail everywhere, never become a fragment of the number.
describe.each([
  { name: 'comma decimals without a decimal-comma currency', lines: ['CAFE', 'Coffee 8,10', 'Tax 0,90', 'Total 9,00'], currency: 'USD' },
  { name: 'broken comma grouping', lines: ['STORE', 'Product 1,23.45', 'Total 1,23.45'], currency: 'USD' },
  { name: 'broken apostrophe grouping', lines: ['SHOP', 'Item CHF 12’34.50', 'VAT 1.00', 'Total CHF 12’34.50'], currency: 'CHF' },
])('unsupported: $name', ({ lines, currency }) => {
  test('no reader returns a total', () => {
    expect(receiptTotal(lines)).toBeNull();
    expect(findReceiptTotal(lines, currency)).toBeNull();
    expect(parseReceiptItems(lines, currency)?.totalMinor).toBeUndefined();
  });
});

test('itemization counts a capitalised charge label, not as a currency code', () => {
  const r = parseReceiptItems(['DINER', 'Burger 10.00', 'VAT 2.00', 'TIP 1.00', 'Total 13.00'], 'USD');
  expect(r?.extras.map((x) => [x.kind, x.amountMinor])).toEqual([['TAX', 200], ['TIP', 100]]);
  expect(r?.mismatchMinor).toBe(0);
});

describe('country-prefixed dollars', () => {
  const sgd = ['CAFE', 'Coffee S$8.00', 'Subtotal S$8.00', 'Tax S$1.00', 'Total S$9.00'];
  test('the receipt currency is the named dollar, not assumed USD', () => {
    expect(receiptCurrency(sgd.join('\n'))).toEqual({ code: 'SGD', assumed: false });
    expect(receiptCurrency('Flat white A$5.50\nTotal A$5.50')).toEqual({ code: 'AUD', assumed: false });
    expect(receiptCurrency('Dim sum HK$88.00\nTotal HK$88.00')).toEqual({ code: 'HKD', assumed: false });
  });
  test('an explicit prefix outranks bare dollar signs on the same receipt', () => {
    expect(receiptCurrency('Coffee $8.00\nTax $1.00\nTotal S$9.00')).toEqual({ code: 'SGD', assumed: false });
  });
  test('bare dollars alone are still assumed USD', () => {
    expect(receiptCurrency('Coffee $8.00\nTotal $8.00')).toEqual({ code: 'USD', assumed: true });
  });
  test('itemization reads the S$ item syntax', () => {
    const r = parseReceiptItems(sgd, 'SGD');
    expect(r?.items).toEqual([{ name: 'Coffee', quantity: 1, amountMinor: 800 }]);
    expect(r?.totalMinor).toBe(900);
    expect(r?.mismatchMinor).toBe(0);
  });
});
