import { buildSplitwiseExpense, parseCsv, parseSplitwiseCsv, splitwiseExpenseId, summarizeSplitwise } from '../../src/import/splitwise';

describe('Splitwise CSV adapter', () => {
  const csv = [
    'Date,Description,Category,Cost,Currency,Alice,Bob,Carol',
    '10/12/2026,Dinner,Food & drink,90.00,USD,60.00,-30.00,-30.00',
    '10/13/2026,"Museum, tickets",Entertainment,45.00,USD,30.00,-15.00,-15.00',
    '10/14/2026,Alice paid Bob,Payment,20.00,USD,20.00,-20.00,0.00',
    '10/15/2026,Euro hotel,Accommodation,100.00,EUR,50.00,-25.00,-25.00',
  ].join('\n');

  test('RFC4180-style quoted commas are parsed', () => {
    expect(parseCsv('a,b\n"x,y",z\n')).toEqual([['a', 'b'], ['x,y', 'z']]);
  });

  test('previews ordinary expenses and identifies payment rows separately', () => {
    const p = parseSplitwiseCsv(csv);
    expect(p.participantNames).toEqual(['Alice', 'Bob', 'Carol']);
    expect(p.rows).toHaveLength(3);
    expect(p.rows[1].description).toBe('Museum, tickets');
    expect(p.skipped).toEqual([{ rowIndex: 4, reason: 'PAYMENT', description: 'Alice paid Bob' }]);
  });

  test('builds one canonical EXACT split for a same-currency row', () => {
    const row = parseSplitwiseCsv(csv).rows[0];
    const r = buildSplitwiseExpense(row, { Alice: 'p1', Bob: 'p2', Carol: 'p3' }, 'USD', 123);
    expect(r).toEqual({
      ok: true,
      expense: expect.objectContaining({
        description: 'Dinner',
        expenseDate: '2026-10-12',
        payerParticipantId: 'p1',
        splitMode: 'EXACT',
        splitShares: [
          { participantId: 'p1', value: 3000 },
          { participantId: 'p2', value: 3000 },
          { participantId: 'p3', value: 3000 },
        ],
        originalAmountMinor: 9000,
        convertedGroupAmountMinor: 9000,
        rateToGroupCurrency: '1',
        categoryId: 'other',
      }),
    });
  });

  test('refuses foreign-currency rows without silently inventing an FX rate', () => {
    const row = parseSplitwiseCsv(csv).rows[2];
    expect(buildSplitwiseExpense(row, { Alice: 'p1', Bob: 'p2', Carol: 'p3' }, 'USD', 1)).toEqual({ ok: false, reason: 'CURRENCY' });
  });

  test('requires every participating Splitwise name to be mapped', () => {
    const row = parseSplitwiseCsv(csv).rows[0];
    expect(buildSplitwiseExpense(row, { Alice: 'p1', Bob: 'p2' }, 'USD', 1)).toEqual({ ok: false, reason: 'MAPPING' });
  });

  test('stable expense ids dedupe a re-import of the same row', () => {
    const first = parseSplitwiseCsv(csv).rows[0];
    const second = parseSplitwiseCsv(csv).rows[0];
    expect(splitwiseExpenseId(first.fingerprint)).toBe(splitwiseExpenseId(second.fingerprint));
    expect(splitwiseExpenseId(first.fingerprint)).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  });

  test('multiple positive net columns are refused because payer contributions are not uniquely recoverable', () => {
    const p = parseSplitwiseCsv([
      'Date,Description,Category,Cost,Currency,Alice,Bob,Carol',
      '10/12/2026,Shared booking,Travel,100.00,USD,20.00,10.00,-30.00',
    ].join('\n'));
    expect(buildSplitwiseExpense(p.rows[0], { Alice: 'p1', Bob: 'p2', Carol: 'p3' }, 'USD', 1)).toEqual({ ok: false, reason: 'MULTI_PAYER' });
  });
});

describe('summarizeSplitwise', () => {
  const text = [
    'Date,Description,Category,Cost,Currency,Alice,Bob,Cy',
    '10/12/2026,Dinner,Food,90.00,USD,60.00,-30.00,-30.00',
    '10/13/2026,Taxi,Transport,20.00,USD,10.00,-10.00,',
    '10/14/2026,Pizza,Food,30.00,EUR,15.00,-15.00,',
    '10/15/2026,Alice paid Bob,Payment,20.00,USD,20.00,-20.00,',
    '13/13/2026,Bad,Food,5.00,USD,5.00,-5.00,',
  ].join('\n');
  it('counts people, currencies, importable rows and the reason for each row left out', () => {
    const { summarizeSplitwise, parseSplitwiseCsv } = require('../../src/import/splitwise');
    const s = summarizeSplitwise(parseSplitwiseCsv(text), { Alice: 'a', Bob: 'b' }, 'USD');
    expect(s).toMatchObject({ people: 3, unmappedPeople: ['Cy'], expenseRows: 3, willImport: 1 });
    expect(s.currencies).toEqual([{ code: 'USD', count: 2 }, { code: 'EUR', count: 1 }]);
    expect(s.notImported).toEqual({ CURRENCY: 1, MAPPING: 1, MULTI_PAYER: 0, ALLOCATION: 0 });
    expect(s.skippedRows).toMatchObject({ PAYMENT: 1, BAD_DATE: 1 });
  });
});

test('an explicit 0.00 for a person outside the expense is a zero share, not a bad row', () => {
  const p = parseSplitwiseCsv(['Date,Description,Category,Cost,Currency,Alice,Bob,Cy', '10/12/2026,Taxi,Transport,20.00,USD,10.00,-10.00,0.00'].join('\n'));
  expect(p.skipped).toEqual([]);
  expect(p.rows[0].netByName).toEqual({ Alice: 1000, Bob: -1000, Cy: 0 });
});

describe('explicit zero nets (R03)', () => {
  const head = 'Date,Description,Category,Cost,Currency,Alice,Bob,Carol';
  test('a $60 dinner with Carol at 0.00 imports with Carol as a zero-share bystander', () => {
    const p = parseSplitwiseCsv(`${head}\n10/12/2026,Dinner,Food,60.00,USD,30.00,-30.00,0.00`);
    expect(p.skipped).toEqual([]);
    const r = buildSplitwiseExpense(p.rows[0], { Alice: 'a', Bob: 'b', Carol: 'c' }, 'USD', 1);
    expect(r.ok && r.expense.splitShares).toEqual([{ participantId: 'a', value: 3000 }, { participantId: 'b', value: 3000 }]);
  });
  test.each(['0', '-0', '+0', '0.0', '0.00', '-0.00', '.0'])('zero spelling %s is accepted in a zero-decimal currency', (zero) => {
    const p = parseSplitwiseCsv(`${head}\n10/12/2026,Ramen,Food,1000,JPY,500,-500,${zero}`);
    expect(p.skipped).toEqual([]);
    expect(p.rows[0].netByName).toEqual({ Alice: 500, Bob: -500, Carol: 0 });
  });
  test('zero-decimal rows keep exact whole-unit nets and still reject fractions', () => {
    const ok = parseSplitwiseCsv(`${head}\n10/12/2026,Ramen,Food,1000,JPY,1000,-500,-500`);
    expect(ok.rows[0].costMinor).toBe(1000);
    const bad = parseSplitwiseCsv(`${head}\n10/12/2026,Ramen,Food,1000,JPY,500.50,-500.50,0`);
    expect(bad.skipped[0].reason).toBe('BAD_NETS');
  });
  test('a negative-cost refund is refused, not imported as positive spending (review finding 7)', () => {
    const p = parseSplitwiseCsv(`${head}\n10/12/2026,Refund,General,-20.00,USD,-10.00,10.00,0.00`);
    expect(p.rows).toEqual([]);
    expect(p.skipped).toEqual([{ rowIndex: 2, reason: 'REFUND', description: 'Refund' }]);
    expect(summarizeSplitwise(p, { Alice: 'a', Bob: 'b', Carol: 'c' }, 'USD').skippedRows.REFUND).toBe(1);
  });
  test('a non-zero sum that is not balanced is still refused', () => {
    const p = parseSplitwiseCsv(`${head}\n10/12/2026,Dinner,Food,60.00,USD,30.00,-20.00,0.00`);
    expect(p.skipped[0].reason).toBe('BAD_NETS');
  });
});

describe('identical purchases in one export (R04)', () => {
  const head = 'Date,Description,Category,Cost,Currency,Alice,Bob';
  const row = '10/12/2026,Coffee,Food,10.00,USD,5.00,-5.00';
  const map = { Alice: 'a', Bob: 'b' };
  const ids = (text: string) => parseSplitwiseCsv(text).rows.map((r) => { const d = buildSplitwiseExpense(r, map, 'USD', 1); return d.ok ? d.expense.expenseId : null; });

  test('two identical rows get two distinct ids', () => {
    const got = ids(`${head}\n${row}\n${row}`);
    expect(new Set(got).size).toBe(2);
  });
  test('re-importing the same file yields the same ids', () => {
    const text = `${head}\n${row}\n${row}\n${row}`;
    expect(ids(text)).toEqual(ids(text));
    expect(new Set(ids(text)).size).toBe(3);
  });
  test('the first of a run keeps the id a single-row export had, so earlier imports still dedupe', () => {
    expect(ids(`${head}\n${row}\n${row}`)[0]).toBe(ids(`${head}\n${row}`)[0]);
  });
  test('ordinals count per identical content, not per file position', () => {
    const other = '10/13/2026,Taxi,Transport,20.00,USD,10.00,-10.00';
    const got = ids(`${head}\n${row}\n${other}\n${row}`);
    expect(new Set(got).size).toBe(3);
    expect(ids(`${head}\n${other}`)[0]).toBe(got[1]);
  });
  test('the summary counts repeats so the preview can show them', () => {
    const { summarizeSplitwise } = require('../../src/import/splitwise');
    const s = summarizeSplitwise(parseSplitwiseCsv(`${head}\n${row}\n${row}\n${row}`), map, 'USD');
    expect(s).toMatchObject({ expenseRows: 3, willImport: 3, repeatedRows: 2 });
  });
});
