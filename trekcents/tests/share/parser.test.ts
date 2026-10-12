import { parseAmountToMinor } from '../../src/domain/money';
import { likelyDuplicate, parseSharedText } from '../../src/share/parser';

describe('Share to MoniSplit parser', () => {
  test('extracts explicit INR expense without card/reference details', () => {
    const c = parseSharedText('INR 1,850.00 spent at UBER using card ending 1234. Ref 987654321.', 'c1');
    expect(c.rejectedReason).toBeUndefined();
    expect(c.amountText).toBe('1850.00');
    expect(c.currencyCode).toBe('INR');
    expect(c.merchant).toBe('UBER');
    expect(c.descriptionSuggestion).not.toContain('1234');
    expect(c.descriptionSuggestion).not.toContain('987654321');
  });

  test('extracts rupee-symbol payment', () => {
    const c = parseSharedText('You paid ₹850 to SWIGGY using UPI.', 'c2');
    expect(c.amountText).toBe('850');
    expect(c.currencyCode).toBe('INR');
    expect(c.merchant?.toUpperCase()).toContain('SWIGGY');
  });

  test.each([
    ['Paid Rs.500 to Ramesh Stores', '500'],
    ['Paid Rs 1,250.50 to Ramesh Stores.', '1250.50'],
    ['Rs.500. Paid to Ramesh Stores', '500'],
    ['Payment of ₹ 500 to Ramesh Stores', '500'],
  ])('extracts rupee amount from "%s"', (text, amount) => {
    const c = parseSharedText(text, 'rs');
    expect(c.amountText).toBe(amount);
    expect(c.currencyCode).toBe('INR');
    if (text.includes('Ramesh')) expect(c.merchant).toBe('Ramesh Stores');
  });

  test('does not assume the meaning of a bare dollar symbol', () => {
    const c = parseSharedText('$42.18 charged at COSTCO.', 'c3');
    expect(c.amountText).toBeUndefined();
    expect(c.currencyCode).toBeUndefined();
    expect(c.confidence.currency).toBe('LOW');
  });

  test('extracts an explicit USD amount', () => {
    const c = parseSharedText('USD 42.18 charged at COSTCO.', 'c4');
    expect(c.amountText).toBe('42.18');
    expect(c.currencyCode).toBe('USD');
    expect(c.merchant).toBe('COSTCO');
  });

  test.each([
    ['OTP 123456 for purchase of INR 900.', 'OTP'],
    ['Your transaction for INR 850 at SWIGGY was reversed.', 'REVERSAL'],
    ['INR 500 transaction failed at SHOP.', 'FAILED'],
    ['You received INR 2,500 from Ravi.', 'NON_EXPENSE'],
  ])('rejects non-completed-expense text: %s', (text, reason) => {
    expect(parseSharedText(text, 'c5').rejectedReason).toBe(reason);
  });

  test('detects a likely duplicate without storing raw share text', () => {
    const c = parseSharedText('INR 1,850.00 spent at UBER.', 'c6');
    const dup = likelyDuplicate(
      c,
      { originalCurrencyCode: 'INR', originalAmountMinor: 185000, description: 'Uber', expenseDate: '2026-10-12' },
      (amount, code) => {
        const r = parseAmountToMinor(amount, code);
        return r.ok ? r.value : null;
      },
    );
    expect(dup).toBe(true);
  });
});
