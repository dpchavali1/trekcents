import { findReceiptTotal, looksTransposed } from '../../src/domain/receiptTotal';

const total = (lines: string[], cur = 'USD') => findReceiptTotal(lines, cur);

test('restaurant bill: grand total beats subtotal, tax and tip', () => {
  expect(total(['Burger 12.00', 'Fries 6.50', 'Subtotal 18.50', 'Tax 1.64', 'Tip 3.00', 'Grand Total $23.14', 'Cash 30.00', 'Change 6.86'])).toEqual({
    amountMinor: 2314,
    confidence: 'HIGH',
  });
});

test('grocery bill: plain TOTAL is medium confidence; item count line is ignored', () => {
  expect(total(['Milk 3.49', 'Eggs 4.20', 'Total items: 2', 'TOTAL 7.69', 'VISA 7.69'])).toEqual({ amountMinor: 769, confidence: 'MEDIUM' });
});

test('INR: rupee sign, lakh grouping and a misread R', () => {
  expect(total(['Paneer 1,250.00', 'Total Amount ₹1,31,250.50'], 'INR')?.amountMinor).toBe(13125050);
  expect(total(['UPI payment', 'Amount Due R1,850.00'], 'INR')?.amountMinor).toBe(185000);
});

test('zero-decimal currency', () => {
  expect(total(['Ramen 900', 'Total 1,800'], 'JPY')?.amountMinor).toBe(1800);
});

test('three-decimal currencies read the whole number, not its tail', () => {
  expect(total(['Grand Total KWD 12.345'], 'KWD')).toEqual({ amountMinor: 12345, confidence: 'HIGH' });
  expect(total(['Total BHD 1,234.500'], 'BHD')?.amountMinor).toBe(1234500);
  expect(total(['Amount Due OMR 7.250'], 'OMR')?.amountMinor).toBe(7250);
  expect(total(['Total 5.5'], 'KWD')?.amountMinor).toBe(5500);
});

test('a number with more decimals than the currency allows is rejected, not split', () => {
  // Previously "12.345" in USD read as 12 then 345, and 345.00 won.
  expect(total(['Total USD 12.345'])).toBeNull();
  expect(total(['Total 9.99', 'Grand Total 12.3456'], 'KWD')?.amountMinor).toBe(9990);
  expect(total(['Total 1.2.3'])).toBeNull();
  expect(total(['Total 12.34.'])?.amountMinor).toBe(1234); // sentence punctuation still allowed
  expect(total(['Total Rs.500'], 'INR')?.amountMinor).toBe(50000);
});

test('label alone on a line takes the figure from the next line', () => {
  expect(total(['Subtotal', '40.00', 'Total', '43.20'])?.amountMinor).toBe(4320);
  expect(total(['Visit us again', 'Total', '84.20'])?.amountMinor).toBe(8420);
  // A figure with its currency after it, or as a code, is still a figure.
  expect(total(['Total', '43,20 €'], 'EUR')?.amountMinor).toBe(4320);
  expect(total(['Total', 'EUR 43.20'], 'EUR')?.amountMinor).toBe(4320);
  expect(total(['Total', '43.20 EUR'], 'EUR')?.amountMinor).toBe(4320);
  expect(total(['Total', '₹ 1,250.00 INR'], 'INR')?.amountMinor).toBe(125000);
  expect(total(['Subtotal', 'Total', '40.00 EUR', '43.20 EUR'], 'EUR')?.amountMinor).toBe(4320);
});

// ML Kit's real read of a PDF receipt (personal lines removed): the labels sit among other columns, "Total" is
// followed by the unit price, and the totals column is a bare run of figures much later. That run adds up
// (subtotal + tax = total), so its largest figure is the total.
test('a totals column read apart from its labels is found by its arithmetic', () => {
  const lines = ['Receipt', 'Invoice number', 'Date paid', 'November 4, 2026', 'Description', 'Claude Ultra', 'Nov 4-Dec 4, 2026',
    'Payment history', 'Visa - 4737', 'Tax Invoice', '23,999.01 paid on November 4, 2026', 'Bill to', 'Subtotal', 'Qty',
    'Total excluding tax', 'Date', '1', 'November 4, 2026', 'Unit price', 'GST - India (18% on 20,338.14)', 'Total', 'Amount paid',
    '₹20,338.14', 'Amount paid', '23,999.01', 'Tax', '18%', 'A', 'Amount', '20,338.14', 'F20,338.14', '20,338.14', '3,660.87',
    '23,999.01', '23,999.01', 'Receipt number', '2040-5672-', '3104', 'Page 1 of 1'];
  expect(total(lines, 'INR')).toEqual({ amountMinor: 2399901, confidence: 'MEDIUM' });
  // Figures that do not add up, or no total label anywhere: nothing.
  expect(total(['Page total', 'Date 01/02', '10.00', '20.00', '45.00'])).toBeNull();
  expect(total(['Items', '10.00', '0.80', '10.80'])).toBeNull();
  // A "total" label that is a part of the bill, not what is paid, doesn't open the arithmetic fallback.
  expect(total(['Total items: 3', 'Unit price', '10.00', '20.00', '30.00'])).toBeNull();
  expect(total(['Total savings', '10.00', '20.00', '30.00'])).toBeNull();
  expect(total(['Total tax', '10.00', '20.00', '30.00'])).toBeNull();
});

// A right-aligned totals table often comes back from OCR as the label column, then the amount column.
// "Total" then pairs with its own row's figure, not the first figure after the labels (the subtotal).
test('labels and amounts read as two columns pair row by row', () => {
  const head = ['Claude Ultra 1 ₹20,338.14 18% ₹20,338.14'];
  const labels = ['Subtotal', 'Total excluding tax', 'GST - India (18% on ₹20,338.14)', 'Total'];
  const amounts = ['₹20,338.14', '₹20,338.14', '₹3,660.87', '₹23,999.01'];
  // The bold last row read as its own block, after the others.
  expect(total([...head, ...labels, ...amounts, 'Amount paid', '₹23,999.01'], 'INR')?.amountMinor).toBe(2399901);
  // All five labels, then all five amounts.
  expect(total([...head, ...labels, 'Amount paid', ...amounts, '₹23,999.01'], 'INR')?.amountMinor).toBe(2399901);
  // A heading above the labels has no amount of its own: amounts line up from the bottom.
  expect(total(['Summary', 'Subtotal', 'Tax', 'Total', '10.00', '0.80', '10.80'])?.amountMinor).toBe(1080);
});

test('a total with no label (or only part-of-bill labels) returns null', () => {
  expect(total(['Burger 12.00', 'Fries 6.50', '18.50'])).toBeNull();
  expect(total(['Subtotal 18.50', 'Tax 1.64', 'Tip 3.00'])).toBeNull();
});

test('garbage and empty input return null', () => {
  expect(total([])).toBeNull();
  expect(total(['', '***', 'Thank you!', 'Total'])).toBeNull();
  expect(total(['Total 99999999999999999.99'])).toBeNull();
});

test('ties go to the lowest line, so a later re-print wins over an earlier one', () => {
  expect(total(['Total 10.00', 'Total 12.00'])?.amountMinor).toBe(1200);
});

test('looksTransposed', () => {
  expect(looksTransposed(4820, 8420)).toBe(true);
  expect(looksTransposed(4820, 4820)).toBe(false);
  expect(looksTransposed(4820, 4850)).toBe(false);
  expect(looksTransposed(482, 8420)).toBe(false);
  expect(looksTransposed(1234, 4321)).toBe(false); // more than one swap
});

test('card-slip identifiers are never read as the total (refund slip)', () => {
  const slip = ['VISA ************1234', 'AID A0000000031010', 'Auth 884213', 'REFUND', 'Total', 'AID: A0000000031010', 'Total Refund $12.50'];
  expect(total(slip)?.amountMinor).toBe(1250);
  expect(total(['Total', 'AID A0000000031010'])).toBeNull();
  expect(total(['Total', '************1234'])).toBeNull();
  expect(total(['Total A0000000031010'])).toBeNull();
  expect(total(['Total 4111 1111 1111 1111'])).toBeNull();
  expect(total(['Total 0000031010'])).toBeNull();
});
