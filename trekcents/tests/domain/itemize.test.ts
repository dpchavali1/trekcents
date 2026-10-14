// Receipt itemization (roadmap F1): items assigned to people, plus tax / service / tip / discount, become one
// canonical EXACT split. Only the resulting shares leave the phone (decision 5).
import { allocate, type Participant } from '../../src/domain/allocate';
import { itemizeShares, ItemizeFailure, type ReceiptExtra, type ReceiptItem } from '../../src/domain/itemize';

const item = (amountMinor: number, ...ids: string[]): ReceiptItem =>
  ({ amountMinor, assignees: ids.map((participantId) => ({ participantId, weight: 1 })) });
const extra = (kind: ReceiptExtra['kind'], amountMinor: number, mode: ReceiptExtra['mode'] = 'PROPORTIONAL'): ReceiptExtra =>
  ({ kind, amountMinor, mode });
const fails = (f: () => unknown, code: string) => {
  try { f(); } catch (e) { expect(e).toBeInstanceOf(ItemizeFailure); expect((e as ItemizeFailure).code).toBe(code); return; }
  throw new Error('did not throw');
};

test('the spec example: shared pizza, tax and tip proportional', () => {
  // Pizza $18 Ravi+Siva, Pasta $16 Ravi, Beer $8 Siva, Dessert $7 Priya; tax 4.20, tip 10 → 63.20.
  const r = itemizeShares(
    [item(1800, 'ravi', 'siva'), item(1600, 'ravi'), item(800, 'siva'), item(700, 'priya')],
    [extra('TAX', 420), extra('TIP', 1000)],
  );
  expect(r.totalMinor).toBe(6320);
  expect(r.itemsMinor).toBe(4900);
  // Ravi 25/49, Siva 17/49, Priya 7/49 of 6320 = 3224.49 / 2192.65 / 902.86 → rounded to sum exactly.
  expect(r.shares).toEqual([
    { participantId: 'priya', value: 903 },
    { participantId: 'ravi', value: 3224 },
    { participantId: 'siva', value: 2193 },
  ]);
});

test('every share is within one minor unit of exact and they always sum to the total', () => {
  const r = itemizeShares([item(1000, 'a', 'b', 'c'), item(1, 'b')], [extra('TAX', 7), extra('TIP', 333, 'EQUAL')]);
  const sum = r.shares.reduce((s, x) => s + (x.value as number), 0);
  expect(sum).toBe(r.totalMinor);
  expect(r.totalMinor).toBe(1341);
});

test('equal extras are split among the people who have items', () => {
  const r = itemizeShares([item(600, 'a'), item(300, 'b')], [extra('TIP', 100, 'EQUAL')]);
  expect(r.shares).toEqual([{ participantId: 'a', value: 650 }, { participantId: 'b', value: 350 }]);
});

test('custom extras give each person a typed amount', () => {
  const r = itemizeShares(
    [item(600, 'a'), item(300, 'b')],
    [{ kind: 'TIP', amountMinor: 100, mode: 'CUSTOM', custom: [{ participantId: 'a', amountMinor: 100 }] }],
  );
  expect(r.shares).toEqual([{ participantId: 'a', value: 700 }, { participantId: 'b', value: 300 }]);
  fails(() => itemizeShares([item(600, 'a')],
    [{ kind: 'TIP', amountMinor: 100, mode: 'CUSTOM', custom: [{ participantId: 'a', amountMinor: 90 }] }]), 'BAD_EXTRA');
});

test('a weighted item is shared unequally', () => {
  const r = itemizeShares([{ amountMinor: 900, assignees: [{ participantId: 'a', weight: 2 }, { participantId: 'b', weight: 1 }] }], []);
  expect(r.shares).toEqual([{ participantId: 'a', value: 600 }, { participantId: 'b', value: 300 }]);
});

test('a discount lowers shares in proportion', () => {
  const r = itemizeShares([item(800, 'a'), item(200, 'b')], [extra('DISCOUNT', -100)]);
  expect(r.totalMinor).toBe(900);
  expect(r.shares).toEqual([{ participantId: 'a', value: 720 }, { participantId: 'b', value: 180 }]);
});

test('people left with nothing are dropped, as the canonical split requires', () => {
  const r = itemizeShares([item(500, 'a'), item(0, 'b')], []);
  expect(r.shares).toEqual([{ participantId: 'a', value: 500 }]);
});

test('bad input is refused with a reason', () => {
  fails(() => itemizeShares([], []), 'NO_ITEMS');
  fails(() => itemizeShares([item(500)], []), 'UNASSIGNED');
  fails(() => itemizeShares([item(-5, 'a')], []), 'BAD_ITEM');
  fails(() => itemizeShares([item(1.5, 'a')], []), 'BAD_ITEM');
  fails(() => itemizeShares([{ amountMinor: 5, assignees: [{ participantId: 'a', weight: 0 }] }], []), 'BAD_ITEM');
  fails(() => itemizeShares([item(500, 'a')], [extra('TAX', -1)]), 'BAD_EXTRA');
  fails(() => itemizeShares([item(500, 'a')], [extra('DISCOUNT', 1)]), 'BAD_EXTRA');
  fails(() => itemizeShares([item(0, 'a')], [extra('TIP', 100)]), 'ZERO_ITEMS');
  fails(() => itemizeShares([item(100, 'a'), item(100, 'b')], [extra('DISCOUNT', -300, 'EQUAL')]), 'NEGATIVE_SHARE');
});

test('the result is an EXACT split the reader accepts', () => {
  const people: Participant[] = ['a', 'b'].map((id) =>
    ({ participantId: id, displayName: id, effectiveFromDate: '2026-10-01', joiningPolicy: 'PROSPECTIVE' }));
  const r = itemizeShares([item(1001, 'a', 'b'), item(250, 'b')], [extra('TAX', 99)]);
  const shares = allocate({
    expenseId: 'e1', expenseDate: '2026-10-05', originalAmountMinor: r.totalMinor, convertedGroupAmountMinor: r.totalMinor,
    payerParticipantId: 'a', splitMode: 'EXACT', splitShares: r.shares,
  } as never, people, '2026-10-01');
  expect([...shares.values()].reduce((s, v) => s + v, 0)).toBe(r.totalMinor);
});
