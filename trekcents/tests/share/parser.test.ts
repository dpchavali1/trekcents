import { parseSharedText } from '../../src/share/parser';

describe('Share to MoniSplit parser', () => {
  test('extracts explicit INR expense without card/reference details', () => {
    const c = parseSharedText('INR 1,850.00 spent at UBER using card ending 1234. Ref 987654321.', 'c1');
    expect(c.rejectedReason).toBeUndefined();
    expect(c.amountText).toBe('1850.00');
    expect(c.currencyCode).toBe('INR');
    expect(c.merchant).toBe('Uber');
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
    expect(c.merchant).toBe('Costco');
  });

  test.each([
    ['OTP 123456 for purchase of INR 900.', 'OTP'],
    ['Your transaction for INR 850 at SWIGGY was reversed.', 'REVERSAL'],
    ['INR 500 transaction failed at SHOP.', 'FAILED'],
    ['You received INR 2,500 from Ravi.', 'INCOMING'],
    ['Refund of INR 300 from ZOMATO processed.', 'REFUND'],
    ['Payment of Rs 5,000 has been credited to your credit card XX1234.', 'CARD_PAYMENT'],
    ['Payment of INR 1577 on your card is due on 13-07-26.', 'NON_EXPENSE'],
  ])('rejects non-completed-expense text: %s', (text, reason) => {
    expect(parseSharedText(text, 'c5').rejectedReason).toBe(reason);
  });

  test('fills the candidate schema without keeping raw text', () => {
    const c = parseSharedText('INR 1,850.00 spent at UBER using card ending 1234. Ref 987654321.', 'c6', 1000);
    expect(c.amountMinor).toBe(185000);
    expect(c.parserVersion).toBe('share-parser-v2');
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

  describe('amount selection', () => {
    test('ignores the available balance after the purchase', () => {
      const c = parseSharedText('Spent INR 500.00 at SWIGGY. Avl Bal INR 12,345.67', 'a1');
      expect(c.amountText).toBe('500.00');
      expect(c.amountAlternatives).toBeUndefined();
      expect(c.confidence.amount).toBe('HIGH');
    });
    test('ignores the balance even when it comes first', () => {
      expect(parseSharedText('Available balance $900.00. $42.18 charged at COSTCO.', 'a2').amountText).toBe('42.18');
    });
    test('spec 4.2 example: purchase beats balance and rewards', () => {
      const c = parseSharedText('Purchase $42.18\nAvailable balance $4,812.77\nRewards earned $0.84', 'a2b');
      expect(c.amountText).toBe('42.18');
    });
    test('ignores a remaining limit or balance', () => {
      expect(parseSharedText('Remaining limit $1,950.00. You paid $50.00 at TARGET.', 'a2c').amountText).toBe('50.00');
      expect(parseSharedText('Payment of INR 300 to ZOMATO. Remaining INR 2,700', 'a2d').amountText).toBe('300');
    });
    test('a balance-only message gives no amount', () => {
      const c = parseSharedText('Your available balance is INR 5,000.', 'a3');
      expect(c.amountText).toBeUndefined();
      expect(c.confidence.amount).toBe('NONE');
    });
    test('prefers the receipt total over subtotal, tax and tip', () => {
      const c = parseSharedText('Joes Diner\nSubtotal $20.00\nTax $1.60\nTip $4.00\nTotal $25.60', 'a4');
      expect(c.amountText).toBe('25.60');
    });
    test('cashback and rewards are not the purchase', () => {
      expect(parseSharedText('You paid Rs 799 to Netflix. Cashback Rs 20 will be credited soon', 'a5').amountText).toBe('799');
    });
    test('equally plausible amounts are offered as alternatives with reduced confidence', () => {
      const c = parseSharedText('Paid INR 500 to Ravi. Paid INR 600 to Sita.', 'a6');
      expect(c.amountText).toBe('500');
      expect(c.amountAlternatives).toEqual([{ amountText: '600', currencyCode: 'INR' }]);
      expect(c.confidence.amount).toBe('MEDIUM');
    });
    test('the same amount repeated is not an alternative', () => {
      expect(parseSharedText('INR 500 debited. Txn of INR 500.00 at SHOP', 'a7').amountAlternatives).toBeUndefined();
    });
  });

  describe('transaction kinds', () => {
    test.each([
      ['ATM cash withdrawal of INR 2,000 at HDFC ATM', 'CASH_WITHDRAWAL'],
      ['Annual fee of $95.00 charged to your card', 'FEE'],
      ['INR 5,000 transferred via NEFT to Ravi', 'TRANSFER'],
      ['Your Netflix subscription renewal: $15.49 charged', 'SUBSCRIPTION'],
      ['Pending: $31.44 at ROYAL TEA ONE', 'PENDING'],
    ])('%s', (text, kind) => {
      const c = parseSharedText(text, 'k');
      expect(c.kind).toBe(kind);
      expect(c.rejectedReason).toBeUndefined();
    });
    test('a plain purchase has no kind', () => {
      expect(parseSharedText('$12.00 charged at COSTCO', 'k2').kind).toBeUndefined();
    });
    test('a refund is flagged for review', () => {
      expect(parseSharedText('Refund of $12.00 from COSTCO has been issued', 'k3').rejectedReason).toBe('REFUND');
    });
  });

  describe('merchant cleanup', () => {
    test.each([
      ['$31.44 charged at SQ *JOES COFFEE #3291 CHICAGO IL', 'Joes Coffee'],
      ['$12.00 charged at UBER *TRIP HELP.UBER.COM', 'Uber'],
      ['$23.10 spent at AMZN Mktp US*AB12C3', 'Amazon'],
    ])('%s', (text, merchant) => {
      expect(parseSharedText(text, 'm').merchant).toBe(merchant);
    });
    test('mixed-case names are left as typed', () => {
      expect(parseSharedText('Paid Rs.500 to Ramesh Stores', 'm2').merchant).toBe('Ramesh Stores');
    });
    test('an alias does not swallow a longer, different name', () => {
      expect(parseSharedText('$9.00 charged at Target Hardware Store', 'm3').merchant).toBe('Target Hardware Store');
    });
  });

  describe('numeric dates', () => {
    test('a part above 12 settles the order', () => {
      expect(parseSharedText('INR 500 spent at SHOP on 18/09/2026', 'd1').transactionDate).toBe('2026-09-18');
      expect(parseSharedText('$5.00 charged at SHOP on 09/18/2026', 'd2').transactionDate).toBe('2026-09-18');
    });
    test('an ambiguous date uses the sender profile', () => {
      const hdfc = parseSharedText('HDFC Bank: Spent Rs.500 at SHOP on 10/11/2026', 'd3');
      expect(hdfc.transactionDate).toBe('2026-11-10');
      expect(hdfc.confidence.date).toBe('HIGH');
      expect(parseSharedText('Chase: $5.00 charged at SHOP on 10/11/2026', 'd4').transactionDate).toBe('2026-10-11');
    });
    test('an ambiguous date falls back to the currency, at lower confidence', () => {
      const c = parseSharedText('INR 500 spent at SHOP on 10/11/2026', 'd5');
      expect(c.transactionDate).toBe('2026-11-10');
      expect(c.confidence.date).toBe('MEDIUM');
    });
    test('an ambiguous date with an assumed currency is left empty, not guessed', () => {
      expect(parseSharedText('$5.00 charged at SHOP on 10/11/2026', 'd6').transactionDate).toBeUndefined();
    });
    test('impossible dates are dropped', () => {
      expect(parseSharedText('INR 500 spent at SHOP on 31/02/2026', 'd7').transactionDate).toBeUndefined();
    });
  });

  describe('ISO dates', () => {
    const iso = (date: string) => parseSharedText(`INR 500 paid to Cafe on ${date}`, `iso-${date}`);
    test.each(['2026-02-30', '2026-02-29', '2025-02-29', '2026-04-31', '2026-06-31', '2026-01-00', '2026-11-31'])(
      'impossible %s is dropped, not claimed at high confidence',
      (date) => {
        const c = iso(date);
        expect(c.transactionDate).toBeUndefined();
        expect(c.confidence.date).toBe('NONE');
      },
    );
    test.each(['2028-02-29', '2024-02-29', '2026-01-31', '2026-03-31', '2026-04-30', '2026-12-31'])('real %s is kept', (date) => {
      const c = iso(date);
      expect(c.transactionDate).toBe(date);
      expect(c.confidence.date).toBe('HIGH');
    });
    test('slashes are normalised', () => {
      expect(iso('2026/10/11').transactionDate).toBe('2026-10-11');
    });
  });

  describe('provider profiles', () => {
    test('HDFC card alert', () => {
      const c = parseSharedText('Spent Rs.500.00 On HDFC Bank Card x1234 At ZOMATO On 2026-10-11:12:30:00', 'p1');
      expect(c.amountText).toBe('500.00');
      expect(c.merchant).toBe('Zomato');
      expect(c.transactionDate).toBe('2026-10-11');
    });
    test('Chase alert', () => {
      const c = parseSharedText('Chase: A $31.44 transaction was made at ROYAL TEA ONE on card ending in 1234.', 'p2');
      expect(c.merchant).toBe('Royal Tea One');
      expect(c.amountText).toBe('31.44');
    });
  });
});

// ML Kit's real read of a PDF receipt (personal lines removed): "Amount paid" is followed by the unit price and the
// totals column is a bare run of figures much later. The run adds up (subtotal + tax), so its largest is the total,
// the same rule the scan reader uses.
test('a totals column read apart from its labels gives the total, not the unit price', () => {
  const lines = require('./fixtures/receipt-scrambled-columns.json') as string[];
  const c = parseSharedText(lines.join('\n'), 'col', 0, { sourceKind: 'IMAGE' });
  expect(c.amountText).toBe('23999.01');
  expect(c.currencyCode).toBe('INR');
  expect(c.confidence.amount).not.toBe('LOW');
});
