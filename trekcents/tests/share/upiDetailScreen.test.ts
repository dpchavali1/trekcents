// PhonePe's single-payment detail screen (dark design, 2026): "Paid to", an initial-letter avatar, the
// merchant and a whole-rupee amount on one visual row, the same amount again under "Debited from".
// Testers sharing this screen got the merchant but no amount. Text below is shaped like ML Kit output
// for the redacted screenshot; the on-device misread of "₹" is not yet known, so each likely form is covered.
import { repairOcrText } from '../../src/share/ocr';
import { parseSharedText } from '../../src/share/parser';
import { segmentTransactions } from '../../src/share/segment';

const NOW = Date.UTC(2026, 10, 2);

const LINES = `Transaction Successful
07:38 PM on 18 Oct 2026
Paid to
S
SPOTIFY
₹139
AUTOPAY
Payment Details
Message
Execution test
PhonePe Transaction ID
OLEX2610190608577696222485
Debited from
XXXXXXXX6988
₹139
UTR: 104277186713
Check
Balance
View History
Manage AutoPay
Contact PhonePe Support
Powered by
UPI AUTOPAY YES BANK`;

// The same screen with each visual row joined (the layout path used for images).
const ROWS = `Transaction Successful
07:38 PM on 18 Oct 2026
Paid to
S SPOTIFY ₹139
AUTOPAY
Payment Details
Message
Execution test
PhonePe Transaction ID
OLEX2610190608577696222485
Debited from
XXXXXXXX6988 ₹139
UTR: 104277186713
Check Balance View History Split Expense Share Receipt
Manage AutoPay
Contact PhonePe Support
Powered by
UPI AUTOPAY YES BANK`;

const read = (text: string) => {
  const t = repairOcrText(text);
  return {
    parsed: parseSharedText(t, 'c1', NOW, { sourceKind: 'IMAGE' }),
    segments: segmentTransactions(t, 'c1', NOW, { sourceKind: 'IMAGE' }),
  };
};

describe.each([['line by line', LINES], ['rows joined', ROWS]])('PhonePe detail screen, %s', (_name, screen) => {
  test.each([
    ['read correctly', '₹'],
    ['misread as Z', 'Z'],
    ['misread as T', 'T'],
    ['misread as %', '%'],
    ['misread as ?', '?'],
    ['dropped', ''],
  ])('rupee sign %s: amount 139 INR, merchant Spotify', (_label, glyph) => {
    const { parsed } = read(screen.split('₹139').join(`${glyph}139`));
    expect(parsed.rejectedReason).toBeUndefined();
    expect(parsed.amountText).toBe('139');
    expect(parsed.currencyCode).toBe('INR');
    expect(parsed.descriptionSuggestion).toBe('Spotify');
  });

  test('one payment, not a list: the repeated amount under "Debited from" is not a second transaction', () => {
    expect(read(screen).segments).toBeNull();
  });
});
