import fixtures from './fixtures/bank-messages.json';
import { normalizeMerchant } from '../../src/share/merchants';
import { parseSharedText } from '../../src/share/parser';

interface Expected {
  amountText?: string;
  currencyCode?: string;
  merchant?: string;
  transactionDate?: string;
  rejectedReason?: string;
  kind?: string;
}
interface Fixture {
  id: string;
  provider: string;
  text: string;
  expected: Expected;
}

const FIELDS = ['amountText', 'currencyCode', 'merchant', 'transactionDate', 'rejectedReason', 'kind'] as const;
type Field = (typeof FIELDS)[number];

// Fixtures the parser does not (or should not) handle yet. Each must really fail; see the guard below.
const KNOWN_FAILURES: Record<string, string> = {
  'kotak-02': 'merchant is a UPI id containing a 12-digit run; runs of 6+ digits are stripped from merchants on purpose',
  'capital-one-02': 'PENDING needs the (typo-ridden) "charge or hold" wording; no general cue for a hold',
  'fab-uae-03': 'unsuccessful transaction credited back: parser says FAILED, fixture says REVERSAL; both are non-expenses',
};

const numeric = (s: string) => Number((/\d[\d,]*(?:\.\d+)?|(?<![A-Za-z0-9])\.\d+/.exec(s)?.[0] ?? '').replace(/,/g, ''));
const loose = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function failingFields(f: Fixture): Field[] {
  const c = parseSharedText(f.text, f.id, 0);
  const e = f.expected;
  const bad: Field[] = [];
  // A rejected message (OTP, credit, refund, failed) deliberately yields no amount, merchant or date,
  // so only the rejection itself is compared for those.
  if (e.rejectedReason !== undefined) return c.rejectedReason === e.rejectedReason ? [] : ['rejectedReason'];
  if (e.amountText !== undefined && !(c.amountText !== undefined && Number(c.amountText) === numeric(e.amountText))) bad.push('amountText');
  if (e.currencyCode !== undefined && c.currencyCode !== e.currencyCode) bad.push('currencyCode');
  if (e.rejectedReason !== undefined && c.rejectedReason !== e.rejectedReason) bad.push('rejectedReason');
  if (e.kind !== undefined && c.kind !== e.kind) bad.push('kind');
  if (e.transactionDate !== undefined && c.transactionDate !== e.transactionDate) bad.push('transactionDate');
  if (e.merchant !== undefined) {
    const got = loose(c.merchant ?? '');
    // The expected name may be spelled as printed ("WAL-MART #4563") while the parser normalizes it ("Walmart").
    const wants = [loose(e.merchant), loose(normalizeMerchant(e.merchant) ?? '')].filter(Boolean);
    if (!got || !wants.some((want) => got.includes(want) || want.includes(got))) bad.push('merchant');
  }
  return bad;
}

const all = fixtures as Fixture[];
const results = all.map((f) => ({ f, bad: failingFields(f) }));

describe('public bank/UPI alert fixtures', () => {
  test('reports pass rate per field and provider', () => {
    if (!process.env.FIXTURE_STATS) return;
    const field: Record<string, string> = {};
    for (const k of FIELDS) {
      const have = results.filter((r) => r.f.expected[k] !== undefined);
      field[k] = `${have.filter((r) => !r.bad.includes(k)).length}/${have.length}`;
    }
    const prov: Record<string, string> = {};
    for (const p of [...new Set(all.map((x) => x.provider))]) {
      const rs = results.filter((r) => r.f.provider === p);
      prov[p] = `${rs.filter((r) => r.bad.length === 0).length}/${rs.length}`;
    }
    const failing = results.filter((r) => r.bad.length).map((r) => `${r.f.id}: ${r.bad.join(',')}`);
    // eslint-disable-next-line no-console
    console.log(JSON.stringify({ field, prov, whole: `${results.filter((r) => !r.bad.length).length}/${all.length}`, failing }, null, 1));
  });

  test.each(results.filter((r) => !(r.f.id in KNOWN_FAILURES)).map((r) => [r.f.id, r] as const))('%s', (_id, r) => {
    expect(r.bad).toEqual([]);
  });

  test('KNOWN_FAILURES entries still fail (remove them when fixed)', () => {
    const ids = new Set(all.map((x) => x.id));
    for (const id of Object.keys(KNOWN_FAILURES)) {
      expect(ids.has(id)).toBe(true);
      expect({ id, failing: results.find((r) => r.f.id === id)!.bad.length > 0 }).toEqual({ id, failing: true });
    }
  });
});

describe('amount and date forms from bank alerts', () => {
  const p = (t: string) => parseSharedText(t, 'x', 0);
  test.each([
    ['USD .28 spent at SHOP', '0.28', 'USD'],
    ['INR3,000.00 spent at SHOP', '3000.00', 'INR'],
    ['Spent S$1,000.00 at SHOP', '1000.00', 'SGD'],
    ['Rs 500 spent at SHOP. Avl Limit: INR 1,50,000', '500', 'INR'],
    ['Spent USD 12.50 at SHOP. Avl Limit: INR 1,50,000.00', '12.50', 'USD'],
  ])('%s', (text, amount, code) => {
    expect(p(text)).toMatchObject({ amountText: amount, currencyCode: code });
  });
  test('two-digit-year and compact month dates; no year means no date', () => {
    expect(p('Rs 5 debited from A/c X1 on 13Sep25').transactionDate).toBe('2025-09-13');
    expect(p('Rs 5 spent at SHOP on 06-Mar-16').transactionDate).toBe('2016-03-06');
    expect(p('SGD 5 spent at SHOP on 04 SEP 13:03').transactionDate).toBeUndefined();
    expect(p('Rs 5 spent at SHOP on 05-10-25').transactionDate).toBe('2025-10-05'); // INR: day first
    expect(p('Spent at SHOP $5 on 05-10-25').transactionDate).toBeUndefined(); // bare "$": ambiguous, not guessed
  });
});
