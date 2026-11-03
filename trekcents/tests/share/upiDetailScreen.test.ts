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

// A person-to-person PhonePe transfer (Nov 2026 tester report). Its transaction ID is "T" plus 21 digits on a
// line of its own, which the misread-rupee repair turned into "₹2611011251100000000001" and picked as the amount.
const TRANSFER = `Transaction Successful
12:51 PM on 01 Nov 2026
Paid to
SA
RAVI KUMAR REDDY
vyapar.100000000001@hdfcbank
₹4,600
Transfer Details
PhonePe Transaction ID
T2611011251100000000001
Debited from
XXXX4321
₹4,600
UTR: 000000000001`;

describe('PhonePe transfer with a T-prefixed transaction ID', () => {
  test.each([['₹'], ['T'], ['Z'], ['']])('rupee sign read as "%s": amount is 4600, never the transaction ID', (glyph) => {
    const t = repairOcrText(TRANSFER.split('₹4,600').join(`${glyph}4,600`));
    expect(t).toContain('T2611011251100000000001');
    const parsed = parseSharedText(t, 'c1', NOW, { sourceKind: 'IMAGE' });
    expect(parsed.amountText).toBe('4600');
    expect(parsed.currencyCode).toBe('INR');
  });

  test('a 22-digit number after a real rupee sign is never taken as an amount', () => {
    const parsed = parseSharedText(TRANSFER.replace('T2611', '₹2611'), 'c1', NOW, { sourceKind: 'IMAGE' });
    expect(parsed.amountText).toBe('4600');
  });
});

// Exact ML Kit output from the tester's phone (Samsung S948U1, Nov 2026): the rupee sign came out as "F" on the
// payee row and as "7" under "Debited from".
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

test('PhonePe transfer as read on device: ₹ misread as "F" still gives 4600 INR, not 74,600 or the ID', () => {
  const parsed = parseSharedText(repairOcrText(TRANSFER_DEVICE), 'c1', NOW, { sourceKind: 'IMAGE' });
  expect(parsed.amountText).toBe('4600');
  expect(parsed.currencyCode).toBe('INR');
  expect(parsed.descriptionSuggestion).toBe('Ravi Kumar Reddy');
});
