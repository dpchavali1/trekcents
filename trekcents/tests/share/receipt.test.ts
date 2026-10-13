import { parseSharedText } from '../../src/share/parser';

const NOW = Date.UTC(2026, 9, 12);
const parse = (t: string) => parseSharedText(t, 'c1', NOW, { sourceKind: 'IMAGE' });

const GROCERY = `TRADER JOE'S
1234 Main Street
Springfield, IL 62704
(217) 555-0142
10/18/2026 06:42 PM
Bananas 1.29
Almond Milk 3.49
Pasta 1.99
SUBTOTAL $6.77
TAX $0.54
TOTAL $7.31
VISA ****1234
Thank you for shopping
Refunds accepted within 30 days`;

const RESTAURANT = `The Corner Bistro
88 Elm Ave
Tel 415-555-0199
Server: Dana  Table 12
Oct 11, 2026
Burger 14.00
Fries 5.00
Subtotal 19.00
Tax 1.62
Tip 4.00
Total 24.62
Total savings 2.00
Thank you`;

const INDIA = `Reliance Fresh
Plot 12, MG Road, Pune 411001
GSTIN 27ABCDE1234F1Z5
Date 18-09-2026
Rice  ₹120.00
Oil ₹210.00
Sub Total ₹330.00
GST ₹16.50
Grand Total ₹346.50
Savings ₹20.00`;

test('a grocery receipt uses the Total line, the store header and the printed date', () => {
  const c = parse(GROCERY);
  expect(c.isReceipt).toBe(true);
  expect(c.amountText).toBe('7.31');
  expect(c.currencyAssumed).toBe(true);
  expect(c.merchant).toBe("Trader Joe's");
  expect(c.transactionDate).toBe('2026-10-18');
  expect(c.rejectedReason).toBeUndefined();
  expect(c.kind).toBeUndefined();
});

test('a restaurant receipt picks Total, not the tip, subtotal or total savings', () => {
  const c = parse(RESTAURANT);
  expect(c.isReceipt).toBe(true);
  expect(c.amountText).toBe('24.62');
  expect(c.merchant).toBe('The Corner Bistro');
  expect(c.transactionDate).toBe('2026-10-11');
  expect(c.currencyCode).toBeUndefined(); // no symbol or code printed: the group currency decides
});

test('an Indian receipt reads rupees, skips address and GSTIN lines, and uses Grand Total', () => {
  const c = parse(INDIA);
  expect(c.amountText).toBe('346.50');
  expect(c.currencyCode).toBe('INR');
  expect(c.currencyAssumed).toBeUndefined();
  expect(c.merchant).toBe('Reliance Fresh');
  expect(c.transactionDate).toBe('2026-09-18');
});

test('balance due is the total on a receipt but a zero balance after payment is skipped', () => {
  const c = parse(`Joe's Diner\nBurger $9.00\nSubtotal $9.00\nTax $0.80\nAmount due $9.80\nPaid $9.80\nBalance due $0.00\nThank you`);
  expect(c.isReceipt).toBe(true);
  expect(c.amountText).toBe('9.80');
});

test('a card statement with a balance due and no receipt cues is not a receipt', () => {
  const c = parse(`Acme Card\nStatement balance due $450.00\nMinimum due $25.00\nDue date Oct 30, 2026`);
  expect(c.isReceipt).toBeUndefined();
});

test('short messages and bank texts are never receipts', () => {
  expect(parse('INR 1,850.00 spent at UBER using card ending 1234.').isReceipt).toBeUndefined();
  expect(parse('Total $20 incl tax').isReceipt).toBeUndefined();
});

test('a receipt without a recognizable store header leaves the merchant empty rather than guessing an address', () => {
  const c = parse(`12 High Street\n(555) 123-4567\nSubtotal 10.00\nTax 1.00\nTotal 11.00\nThank you`);
  expect(c.isReceipt).toBe(true);
  expect(c.amountText).toBe('11.00');
  expect(c.merchant ?? '').not.toMatch(/High Street|555/);
});
