import type { HomeGroupCard } from '../../src/data/groups';
import { positionLines } from '../../src/features/groups/homePosition';

const card = (more: Partial<HomeGroupCard>): HomeGroupCard => ({
  groupId: 'g', name: 'Trip', currencyCode: 'INR', role: 'editor', revoked: false, archived: false, pinned: false, addedAt: 0, peopleCount: 3, totalMinor: 0, latest: null,
  myBalanceMinor: null, settlement: null, pendingCount: 0, attentionCount: 0, ...more,
});

test('no position until the account is linked, and none on a revoked group', () => {
  expect(positionLines(card({}))).toBeNull();
  expect(positionLines(card({ revoked: true, myBalanceMinor: 500, settlement: { toPay: 0, toReceive: 1 } }))).toBeNull();
});

test('get back, owe and settled each get one headline and at most one status line', () => {
  expect(positionLines(card({ myBalanceMinor: 235000, settlement: { toPay: 0, toReceive: 2 } }))).toMatchObject({ headline: expect.stringContaining('2,350'), status: '2 people owe you', tone: 'good' });
  expect(positionLines(card({ myBalanceMinor: 100, settlement: { toPay: 0, toReceive: 1 } }))?.status).toBe('1 person owes you');
  expect(positionLines(card({ myBalanceMinor: -4250, settlement: { toPay: 1, toReceive: 0 } }))).toMatchObject({ headline: expect.stringContaining('You owe'), status: '1 payment to settle', tone: 'bad' });
  expect(positionLines(card({ myBalanceMinor: -4250, settlement: { toPay: 2, toReceive: 0 } }))?.status).toBe('2 payments to settle');
  expect(positionLines(card({ myBalanceMinor: 0, settlement: { toPay: 0, toReceive: 0 } }))).toEqual({ headline: 'All settled', label: 'All settled', amount: '', status: '', tone: 'neutral' });
});
