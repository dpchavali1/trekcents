import { parseSharedText } from '../../src/share/parser';

// Tester feedback (11-17): pasted messages got the amount and date right, but the title came out as
// "bigbasket@ybl" (HDFC SMS) and "Swiggy UPI transaction ID: To: SWIGGY" (Google Pay share), so every title
// had to be retyped. The title is the payee's name: cut at the end of its line or at the first UPI / Ref /
// transaction-ID label, a UPI id turned into its readable name, ALL-CAPS re-cased, and empty rather than junk.
const p = (text: string) => parseSharedText(text, 't', 0);

describe('pasted message titles', () => {
  test.each([
    [
      'HDFC UPI debit SMS (Sent ... To VPA)',
      'Sent Rs.450.00\nFrom HDFC Bank A/C *1234\nTo bigbasket@ybl\nOn 15/11/26\nRef 631912345678\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808',
      'BigBasket',
      '450.00',
    ],
    [
      'HDFC UPI debit SMS, older one-line form',
      'Rs.450.00 debited from a/c **1234 on 15-11-26 to VPA bigbasket@ybl (UPI Ref No 631912345678). Not you? Call on 18002586161 to report',
      'BigBasket',
      '450.00',
    ],
    [
      'Google Pay share text',
      '₹349.00 paid to Swiggy\nUPI transaction ID: 631998765432\nTo: SWIGGY\nswiggy.stores@axb\nFrom: RAVI KUMAR (State Bank of India)\nGoogle transaction ID: CICAgODk2Ymd1Zw\nPaid on 15 Nov 2026, 8:12 pm',
      'Swiggy',
      '349.00',
    ],
    [
      'Google Pay share text, one line',
      '₹349.00 paid to Swiggy UPI transaction ID: 631998765432 To: SWIGGY',
      'Swiggy',
      '349.00',
    ],
    [
      'Paytm share text',
      'Paid Rs.120 to Chai Point\nUPI Ref No: 631912345678\nFrom: Paytm Payments Bank',
      'Chai Point',
      '120',
    ],
    [
      'PhonePe share text',
      'Paid ₹250 to RAMESH KIRANA STORE\nTransaction ID: T2611151230123456789012\nUTR: 631912345678',
      'Ramesh Kirana Store',
      '250',
    ],
    [
      'ICICI UPI debit SMS',
      'ICICI Bank Acct XX123 debited for Rs 250.00 on 15-Nov-26; ZOMATO credited. UPI:631912345678. Call 18002662 for dispute. SMS BLOCK 123 to 9215676766',
      'Zomato',
      '250.00',
    ],
    [
      'SBI UPI debit SMS',
      'Dear UPI user A/C X1234 debited by Rs120.0 on date 15Nov26 trf to CHAI POINT Refno 631912345678. If not u? call 1800111109. -SBI',
      'Chai Point',
      '120.0',
    ],
    [
      'HDFC UPI debit SMS to a person\'s UPI id',
      'Sent Rs.300.00\nFrom HDFC Bank A/C *1234\nTo ravi.kumar99@okaxis\nOn 15/11/26\nRef 631912345678\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808',
      'Ravi Kumar',
      '300.00',
    ],
  ])('%s', (_name, text, title, amount) => {
    const c = p(text);
    expect(c.amountText).toBe(amount);
    expect(c.merchant).toBe(title);
    expect(c.descriptionSuggestion).toBe(title);
  });

  test.each([
    ['merchant QR handle', 'Sent Rs.15.00 from Kotak Bank AC X1234 to paytmqr288005050101t74afkchmxjd@paytm on 14-10-25.UPI Ref 1234567890.'],
    ['short QR handle', 'Sent Rs.15.00\nFrom HDFC Bank A/C *1234\nTo paytmqr28100505@paytm\nOn 15/11/26\nRef 631912345678'],
    ['phone-number handle', 'Sent Rs.15.00\nFrom HDFC Bank A/C *1234\nTo 9876543210@ybl\nOn 15/11/26\nRef 631912345678'],
    ['PhonePe merchant QR handle', 'Sent Rs.15.00\nFrom HDFC Bank A/C *1234\nTo Q123456789@ybl\nOn 15/11/26\nRef 631912345678'],
  ])('a UPI id with no readable name leaves the title empty (%s)', (_name, text) => {
    const c = p(text);
    expect(c.amountText).toBe('15.00');
    expect(c.merchant).toBeUndefined();
    expect(c.descriptionSuggestion).toBeUndefined();
    expect(c.confidence.merchant).toBe('NONE');
  });

  test('a mixed-case name is kept as written', () => {
    expect(p('Paid Rs.500 to McKinsey Cafe\nUPI Ref No 631912345678').merchant).toBe('McKinsey Cafe');
  });
});
