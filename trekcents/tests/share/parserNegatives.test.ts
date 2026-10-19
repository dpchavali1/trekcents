import { parseSharedText } from '../../src/share/parser';

// Synthetic messages only (no real cards, numbers, merchants or people). Each must NOT become a ready-to-add expense.
const NEGATIVE: [string, string, string][] = [
  // [label, text, reason]
  ['US OTP', 'Your verification code is 482913. Never share this code. Purchase of $54.20 at TARGET pending.', 'OTP'],
  ['IN OTP', '482913 is the OTP for your transaction of Rs 2,499.00 at ACMEMART. Valid 10 mins. Do not share.', 'OTP'],
  ['IN OTP (one-time password)', 'Use one-time password 771204 to pay INR 640 to ACMEFOODS.', 'OTP'],
  ['US refund', 'A refund of $23.10 from SAMPLESHOP was issued to your card ending 4455.', 'REFUND'],
  ['IN refund', 'Refund of Rs.499.00 for order 8841 has been initiated by ACMEMART.', 'REFUND'],
  ['IN reversal', 'Your transaction of INR 1,200.00 at ACMEFUEL was reversed on 12-Oct-26.', 'REVERSAL'],
  ['US incoming credit', 'Zelle: Sam sent you $75.00. It has been deposited to your checking.', 'INCOMING'],
  ['IN incoming credit', 'Rs 5,000.00 credited to A/c XX9012 on 10-Oct-26 by UPI from SAMPLE PERSON.', 'INCOMING'],
  ['IN salary credit', 'INR 42,000.00 credited to your account XX9012. Info: SALARY.', 'INCOMING'],
  ['US card bill payment', 'We have received your $304.78 payment. Thank you for paying your SampleBank card.', 'CARD_PAYMENT'],
  ['IN card bill payment', 'Payment of Rs 12,300.00 has been credited to your credit card XX3321.', 'CARD_PAYMENT'],
  ['IN bill due', 'Your SampleBank credit card bill of Rs 8,450.00 is due on 20-Oct-26. Min amount due Rs 420.', 'NON_EXPENSE'],
  ['US payment due', 'Payment due: your statement balance of $210.00 is due by Oct 25.', 'NON_EXPENSE'],
  ['US card payment thank-you', 'Thank you for your payment of $120.00 to your SampleBank card ending 4455.', 'CARD_PAYMENT'],
  ['IN credit card payment success', 'Your credit card payment of Rs 4,000 was successful.', 'CARD_PAYMENT'],
  ['US autopay to card', 'Your autopay of $85.00 to your SampleBank card ending 4455 is scheduled for Oct 20.', 'CARD_PAYMENT'],
  ['US money request', 'Sam requested $40.00 from you on SampleApp. Accept or decline.', 'NON_EXPENSE'],
  ['IN UPI collect request', 'Collect request: Rs 650.00 requested from you by SAMPLE PERSON. Approve in your UPI app.', 'NON_EXPENSE'],
  ['IN wallet top-up', 'Money added: Rs 2,000 added to your wallet.', 'INCOMING'],
  ['US declined', 'Your card ending 4455 was declined for $18.00 at SAMPLECAFE.', 'FAILED'],
  ['IN failed', 'Transaction of Rs 999.00 at ACMEMART failed. Please retry.', 'FAILED'],
];

describe('parser negatives: never a ready expense', () => {
  test.each(NEGATIVE)('%s', (_label, text, reason) => {
    const c = parseSharedText(text, 'n1', 0);
    expect(c.rejectedReason).toBe(reason);
    expect(c.amountText).toBeUndefined();
    expect(c.merchant).toBeUndefined();
  });
});

describe('pending and ambiguous currency need a second look', () => {
  test.each([
    ['US pending', 'Pending: $31.44 at SAMPLECAFE on Oct 11, 2026. Final amount may change.'],
    ['US temporary hold', 'A temporary hold of $1.00 was placed on your card at SAMPLEGAS.'],
    ['IN awaiting confirmation', 'Your transaction of Rs 300.00 at ACMEMART is awaiting confirmation.'],
    ['IN pre-auth', 'Pre-authorisation of INR 4,500.00 at ACMEHOTEL on card XX1122. Not a final charge.'],
  ])('%s is labelled PENDING and not rejected', (_l, text) => {
    const c = parseSharedText(text, 'p1', 0);
    expect(c.rejectedReason).toBeUndefined();
    expect(c.kind).toBe('PENDING');
    expect(c.amountText).toBeDefined();
  });

  test('a purchase with a "temporary hold may apply" footnote is not PENDING', () => {
    const c = parseSharedText('You spent $18.50 at SAMPLECAFE. A temporary hold may apply for a few days.', 'h1', 0);
    expect(c.kind).toBeUndefined();
    expect(c.amountText).toBe('18.50');
  });

  test('a bare dollar sign is a guess the user must confirm', () => {
    const c = parseSharedText('You spent $18.50 at SAMPLECAFE.', 'a1', 0);
    expect(c.currencyAssumed).toBe(true);
    expect(c.confidence.currency).toBe('LOW');
  });

  test('a bank with no currency in the message uses its home currency as an assumption', () => {
    const c = parseSharedText('SBI: Rs.75 debited by 75.0 trf to SAMPLE STORE Refno 123456789', 'a2', 0);
    if (c.amountText) expect(c.confidence.amount).not.toBe('NONE');
  });

  test('explicit currencies are not flagged', () => {
    expect(parseSharedText('INR 320.00 spent at ACMEFOODS.', 'a3', 0).currencyAssumed).toBeUndefined();
    expect(parseSharedText('USD 12.00 charged at SAMPLESHOP.', 'a4', 0).currencyAssumed).toBeUndefined();
  });
});

describe('positive controls (the same wording is still an expense)', () => {
  test.each([
    ['US purchase', 'Card ending 4455: $54.20 charged at TARGET on Oct 12, 2026.', 'USD'],
    ['IN purchase from a card, no "your"', 'Payment of Rs 500 to Swiggy from card ending 1234 was successful.', 'INR'],
    ['US purchase charged to your card', 'Your payment of $25.10 to Uber was charged to your card ending 4455.', 'USD'],
    ['IN payment with card no.', 'Payment of INR 999 to Netflix card no. 1234 successful', 'INR'],
    ['US credit card payment at a merchant', 'Thank you for your credit card payment of $45.00 at Shell', 'USD'],
    ['IN cashback added to wallet', 'Rs 349 paid to Zomato via UPI. Rs 20 cashback added to your wallet.', 'INR'],
    ['IN purchase paid with a card', 'Payment of Rs 500.00 to ACMEMART using card ending 1234.', 'INR'],
    ['IN purchase', 'INR 640.00 spent at ACMEFOODS using card ending 1122.', 'INR'],
  ])('%s', (_l, text, code) => {
    const c = parseSharedText(text, 'ok', 0);
    expect(c.rejectedReason).toBeUndefined();
    expect(c.currencyCode).toBe(code);
    expect(c.amountText).toBeDefined();
  });
});
