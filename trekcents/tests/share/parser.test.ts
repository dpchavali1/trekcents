import { parseSharedText } from '../../src/share/parser';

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

  test('a bare dollar symbol defaults to USD with LOW confidence and is flagged as assumed', () => {
    const c = parseSharedText('$42.18 charged at COSTCO.', 'c3');
    expect(c.amountText).toBe('42.18');
    expect(c.amountMinor).toBe(4218);
    expect(c.currencyCode).toBe('USD');
    expect(c.currencyAssumed).toBe(true);
    expect(c.confidence.currency).toBe('LOW');
  });

  test('an explicit USD code is not flagged as assumed', () => {
    expect(parseSharedText('USD 42.18 charged at COSTCO.', 'c3b').currencyAssumed).toBeUndefined();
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

  test('fills the candidate schema without keeping raw text', () => {
    const c = parseSharedText('INR 1,850.00 spent at UBER using card ending 1234. Ref 987654321.', 'c6', 1000);
    expect(c.amountMinor).toBe(185000);
    expect(c.parserVersion).toBe('share-parser-v1');
    expect(c.createdAt).toBe(1000);
    expect(c.expiresAt).toBeGreaterThan(1000);
    expect(JSON.stringify(c)).not.toMatch(/1234|987654321/);
  });

  test('USD fixture yields minor units', () => {
    expect(parseSharedText('USD 42.18 charged at COSTCO.', 'c7').amountMinor).toBe(4218);
  });

  test('a bare-dollar amount carries an assumed USD minor amount', () => {
    const c = parseSharedText('Paid $42.18 at SHOP', 'c8');
    expect(c.amountMinor).toBe(4218);
    expect(c.currencyCode).toBe('USD');
    expect(c.currencyAssumed).toBe(true);
  });

  test('text over the parser limit is truncated, not scanned', () => {
    const c = parseSharedText(`${'x '.repeat(5000)} INR 500 spent at LATE`, 'c9');
    expect(c.amountText).toBeUndefined();
  });
});
