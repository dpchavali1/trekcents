// UPI detail-screen amounts as on-device OCR reads them. The rupee sign comes out as ₹, a stray glyph ("F"),
// the digit 7, or nothing (all seen on a Samsung S948U1, Nov 2026); the amount is printed twice, on the payee
// row and on the "Debited from" row.
import { repairOcrText } from '../../src/share/ocr';
import { parseSharedText } from '../../src/share/parser';
import { readingsOf, upiDetailAmount } from '../../src/share/upiAmount';

const NOW = Date.UTC(2026, 10, 3);
const parse = (text: string) => parseSharedText(repairOcrText(text), 'c1', NOW, { sourceKind: 'IMAGE' });

// Exact ML Kit output from the tester's phone.
const SHOP_DEVICE = `Transaction Successful
12:47 PM on 01 Nov 2026
Paid to
Corner tea stall  7102
Q100000002@ybl
Payment Details  <
PhonePe Transaction ID
T2611011247100000000002
Debited from
XXXX4321  102
UTR: 000000000002
Powered by
UPIAXIS BANK`;

const TRANSFER_DEVICE = `Transaction Successful
12:51 PM on 01 Nov 2026
Paid to
RAVI KUMAR REDDY  F4,600
SA
vyapar.100000000001 @hdfcbank
Transfer Details
PhonePe Transaction ID
T2611011251100000000001
Debited from
XXXX4321  74,600
UTR: 000000000001
Powered by
UPIAXIS BANK`;

describe('device OCR of PhonePe receipts', () => {
  test('"7102" on the payee row and "102" under Debited from: 102 INR, currency not assumed', () => {
    const p = parse(SHOP_DEVICE);
    expect(p.amountText).toBe('102');
    expect(p.currencyCode).toBe('INR');
    expect(p.currencyAssumed).toBeUndefined();
    expect(p.descriptionSuggestion).toBe('Corner tea stall');
    // No ₹ was read on either row, so the image flow sends it to review rather than claiming certainty.
    expect(p.confidence.amount).toBe('MEDIUM');
  });

  test('"F4,600" on the payee row and "74,600" under Debited from: 4600 INR, not 74,600', () => {
    const p = parse(TRANSFER_DEVICE);
    expect(p.amountText).toBe('4600');
    expect(p.currencyCode).toBe('INR');
    expect(p.amountAlternatives).toBeUndefined();
  });
});

describe('readingsOf', () => {
  test.each([
    ['Corner tea stall  ₹102', [['102', 'rupee']]],
    ['Corner tea stall  F4,600', [['4,600'.replace(',', ''), 'glyph']]],
    ['Corner tea stall  102', [['102', 'none']]],
    ['Corner tea stall  7102', [['7102', 'none'], ['102', 'seven']]],
    ['XXXX  7,500', [['7500', 'none']]], // ",500" is not a number: a real 7 stays
    ['Shop 70', [['70', 'none']]], // "0" is not an amount
    ['T2611011251100000000001', []], // over the expense limit
  ])('%s', (line, want) => {
    expect(readingsOf(line).map((r) => [r.value, r.sign])).toEqual(want);
  });

  test('marks whether the number is printed the way UPI apps print rupees', () => {
    expect(readingsOf('7102').map((r) => r.formatted)).toEqual([false, true]);
    expect(readingsOf('74,600').map((r) => r.formatted)).toEqual([true, true]);
  });
});

describe('every way the sign is read, on both rows', () => {
  const AMOUNTS = ['102', '139', '75', '4,600', '7,500', '1,25,000', '70', '999.50'];
  // How the sign before the amount comes out of the recognizer.
  const PAYEE_SIGNS = ['₹', 'F', 'T', '7', ''];
  const DEBIT_SIGNS = ['₹', '7', '', '%'];
  const screen = (amount: string, ps: string, ds: string, joined: boolean) =>
    joined
      ? `Transaction Successful\nPaid to\nAB Some Merchant  ${ps}${amount}\nmerchant@ybl\nPayment Details\nPhonePe Transaction ID\nT2611011247100000000002\nDebited from\nXXXX4321  ${ds}${amount}\nUTR: 000000000002\nPowered by\nUPI`
      : `Transaction Successful\nPaid to\nAB\nSome Merchant\nmerchant@ybl\n${ps}${amount}\nPayment Details\nPhonePe Transaction ID\nT2611011247100000000002\nDebited from\nXXXX4321\n${ds}${amount}\nUTR: 000000000002\nPowered by\nUPI`;

  const cases = AMOUNTS.flatMap((a) => PAYEE_SIGNS.flatMap((ps) => DEBIT_SIGNS.flatMap((ds) => [true, false].map((j) => [a, ps, ds, j] as const))));
  test.each(cases)('%s with payee sign "%s", debit sign "%s", rows joined %s', (amount, ps, ds, joined) => {
    const want = amount.replace(/,/g, '');
    const p = parse(screen(amount, ps, ds, joined));
    const offered = [p.amountText, ...(p.amountAlternatives ?? []).map((a) => a.amountText)];
    expect(p.currencyCode).toBe('INR');
    expect(p.currencyAssumed).toBeUndefined();
    // Never confidently wrong, and the right amount is always on offer.
    expect(offered).toContain(want);
    if (p.confidence.amount === 'HIGH') expect(p.amountText).toBe(want);
    // Whenever one row's sign was read as anything but a bare 7-or-nothing, the first choice is right.
    if (!['7', ''].includes(ps) || !['7', ''].includes(ds)) expect(p.amountText).toBe(want);
  });
});

describe('upiDetailAmount', () => {
  test('no "Paid to" block: not a UPI detail screen', () => {
    expect(upiDetailAmount(['PhonePe', 'Wallet balance ₹500'])).toBeNull();
  });

  test('the two rows disagree with no common reading: low confidence, both offered, payee first', () => {
    const r = upiDetailAmount(['Paid to', 'Shop  ₹250', 'Debited from', 'XXXX4321  ₹300']);
    expect(r).toMatchObject({ amountText: '250', confidence: 'LOW', alternatives: [{ amountText: '300' }] });
  });

  test.each([
    ['explicit amount after a name ending in digits', ['Paid to', 'Apollo Pharmacy 24', '₹150'], '150'],
    ['bare amount line after a name ending in digits', ['Paid to', 'Apollo Pharmacy 24', 'F150'], '150'],
    ['sign dropped on its own line', ['Paid to', 'Apollo Pharmacy 24', '150'], '150'],
    ['amount line before the name (OCR order)', ['Paid to', '₹150', 'Apollo Pharmacy 24'], '150'],
    ['name with digits, amount joined on the same row', ['Paid to', 'Apollo Pharmacy 24  ₹150'], '150'],
  ])('payee name ending in digits is not the amount: %s', (_label, payee, want) => {
    expect(upiDetailAmount(payee)?.amountText).toBe(want);
    // With the "Debited from" row too, still the amount and not the name's number.
    expect(upiDetailAmount([...payee, 'Debited from', 'XXXX4321  150'])).toMatchObject({ amountText: want });
  });

  test('UTR, transaction ID, UPI ID and phone lines are never the amount', () => {
    const r = upiDetailAmount(['Paid to', 'Ravi', '+91 98765 43210', 'ravi@okaxis', 'Transaction ID', '123456', 'Debited from', 'UTR: 000000000002']);
    expect(r).toBeNull();
  });
});
