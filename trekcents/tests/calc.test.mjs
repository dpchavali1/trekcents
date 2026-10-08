// No third-party dependencies required: execute the same module source as Expo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const uri = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const categories = uri(await readFile(new URL('../src/categories.js', import.meta.url), 'utf8'));
const calc = (await readFile(new URL('../src/calc.js', import.meta.url), 'utf8'))
  .replace("from './categories'", `from '${categories}'`);
const { parseAmt, money, fmtNum, derive, balances, transfers, summaryText } = await import(uri(calc));

test('accepts only positive amounts with at most 2 decimal places', () => {
  assert.equal(parseAmt('0.01'), 0.01);
  assert.equal(parseAmt('₹1,234.50'), 1234.5);
  assert.equal(parseAmt('.5'), 0.5);
  for (const bad of ['-1', '-1.99', '1.001', '12cats', '.', '0', '999,00', 'abc']) {
    assert.equal(parseAmt(bad), 0, bad);
  }
});

test('displays paise and cents instead of rounding to whole units', () => {
  assert.equal(money(0.01, '$'), '$0.01');
  assert.equal(money(1234567.89, '₹'), '₹12,34,567.89');
  assert.equal(money(1234567.89, '$'), '$1,234,567.89');
  assert.equal(money(-3.4, '€'), '-€3.40');
  assert.equal(fmtNum(103.04, '$'), '103.04');
});

test('tracks totals accurately across multiple decimal expenses', () => {
  const D = derive([
    { amount: 0.1, payer: 'A', cat: 'food', date: '2026-10-08' },
    { amount: 0.2, payer: 'B', cat: 'food', date: '2026-10-08' },
  ], ['A', 'B']);
  assert.equal(D.total, 0.3);
  assert.equal(D.paid.A, 0.1);
  assert.equal(D.paid.B, 0.2);
  assert.equal(D.byCat.food, 0.3);
  assert.equal(D.byDay['2026-10-08'].sum, 0.3);
  assert.equal(D.share, 0.15);
});

test('settles cents correctly for two people', () => {
  const members = ['A', 'B'];
  const D = derive([{ amount: 0.3, payer: 'A', cat: 'food' }], members);
  assert.deepEqual(transfers(D.paid, D.share, members), [{ from: 'B', to: 'A', v: 0.15 }]);
  assert.match(summaryText({ name: 'Trip', currency: '$', members }, D), /B pays A \$0\.15/);
});

test('allocates remainder cents for groups of three', () => {
  const members = ['A', 'B', 'C'];
  const D = derive([{ amount: 100.01, payer: 'A', cat: 'travel' }], members);
  assert.deepEqual(balances(D.paid, D.share, members), { A: 6667, B: -3334, C: -3333 });
  assert.deepEqual(transfers(D.paid, D.share, members), [
    { from: 'B', to: 'A', v: 33.34 },
    { from: 'C', to: 'A', v: 33.33 },
  ]);
});

test('settlements always conserve cents', () => {
  let seed = 42;
  const rnd = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed; };
  for (let people = 2; people <= 12; people++) {
    const members = Array.from({ length: people }, (_, i) => `Person ${i}`);
    for (let round = 0; round < 80; round++) {
      const items = Array.from({ length: 20 }, () => ({
        amount: (rnd() % 100000 + 1) / 100,
        payer: members[rnd() % people], cat: 'other',
      }));
      const D = derive(items, members);
      const original = balances(D.paid, D.share, members);
      assert.equal(Object.values(original).reduce((s, x) => s + x, 0), 0);
      const remaining = { ...original };
      for (const t of transfers(D.paid, D.share, members)) {
        const cents = Math.round(t.v * 100);
        assert.ok(cents > 0);
        remaining[t.from] += cents;
        remaining[t.to] -= cents;
      }
      assert.deepEqual(Object.values(remaining), Array(people).fill(0));
    }
  }
});
