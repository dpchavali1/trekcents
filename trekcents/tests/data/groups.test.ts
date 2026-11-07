// T09 data for Home and the Group screen: which groups this phone shows,
// card totals that include pending local changes, and "Remove from this
// phone" never silently dropping unsent work (spec 2.3, 6.4; AT-025 UI half).
import { createGroupStore } from '../../src/data/groups';
import { createRepo } from '../../src/data/repo';
import { expenseInput, GROUP, localReceipt, openTestDb, seedGroup, testDeps } from './harness';

async function setup() {
  const db = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(db, deps);
  const groups = createGroupStore(db, repo, deps);
  await seedGroup(repo);
  return { db, deps, repo, groups };
}

test('a group appears on Home only once this account is a member', async () => {
  const { groups } = await setup();
  expect(await groups.homeCards('u1')).toEqual([]);
  await groups.upsertMembership('u1', GROUP, 'owner', false);
  const [card] = await groups.homeCards('u1');
  expect(card).toMatchObject({ groupId: GROUP, name: 'Trip', currencyCode: 'INR', peopleCount: 2, totalMinor: 0, latest: null });
  expect(await groups.homeCards('u2')).toEqual([]);
});

test('card totals include changes saved on this phone and count them as waiting', async () => {
  const { groups, repo } = await setup();
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  await repo.addExpense('u1', expenseInput('e1', 1000), 'op1');
  await repo.addExpense('u1', expenseInput('e2', 2550, { description: 'Taxi', expenseDate: '2026-10-03' }), 'op2');
  const [card] = await groups.homeCards('u1');
  expect(card.totalMinor).toBe(3550);
  expect(card.pendingCount).toBe(2);
  expect(card.latest).toEqual({ description: 'Taxi', expenseDate: '2026-10-03' });
});

test('a revoked group stays visible, marked, and is no longer followed', async () => {
  const { groups } = await setup();
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  expect(await groups.activeGroupIds('u1')).toEqual([GROUP]);
  await groups.upsertMembership('u1', GROUP, 'editor', true);
  expect((await groups.homeCards('u1'))[0].revoked).toBe(true);
  expect(await groups.activeGroupIds('u1')).toEqual([]);
});

test('a group gone from the server shows as removed, keeps its data, and a removed one stays removed', async () => {
  const { groups } = await setup();
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  await groups.goneFromServer('u1', GROUP);
  expect(await groups.membershipState('u1', GROUP)).toBe('REVOKED');
  expect((await groups.homeCards('u1'))[0]).toMatchObject({ groupId: GROUP, revoked: true });
  expect(await groups.activeGroupIds('u1')).toEqual([]);
  await groups.goneFromServer('u2', GROUP); // another account's row is untouched (none here)
  expect(await groups.membershipState('u2', GROUP)).toBeNull();
});

test('Remove from this phone refuses while changes are unsent, then purges on explicit discard', async () => {
  const { groups, repo, db } = await setup();
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  await repo.addExpense('u1', expenseInput('e1', 1000, { receiptId: 'r1' }), 'op1', localReceipt('r1'));

  expect(await groups.removeFromPhone('u1', GROUP)).toEqual({ ok: false, pendingCount: 1 });
  expect(await groups.homeCards('u1')).toHaveLength(1);
  expect(await repo.pendingOperationCount('u1')).toBe(1);

  expect(await groups.removeFromPhone('u1', GROUP, { discardPending: true })).toEqual({ ok: true });
  expect(await groups.homeCards('u1')).toEqual([]);
  expect(await repo.pendingOperationCount('u1')).toBe(0);
  for (const table of ['expenses', 'participants', 'groups', 'receipt_local']) {
    expect(await db.getFirstAsync(`SELECT 1 FROM ${table} WHERE group_id = ?`, [GROUP])).toBeNull();
  }
});

test('a removed group is not brought back by the listener, only by joining again', async () => {
  const { groups, repo } = await setup();
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  await groups.removeFromPhone('u1', GROUP);
  await seedGroup(repo); // listener still delivering for a moment
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  expect(await groups.membershipState('u1', GROUP)).toBe('REMOVED');
  expect(await groups.homeCards('u1')).toEqual([]);

  await groups.joinedOnThisPhone('u1', GROUP, 'editor');
  expect(await groups.activeGroupIds('u1')).toEqual([GROUP]);
});

test.each(['PENDING', 'UPLOADED', 'FAILED'])('removal requires discard for a %s photo after its expense synced', async (state) => {
  const { groups, repo, db } = await setup();
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  await repo.addExpense('u1', expenseInput('e1', 1000, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
  await db.runAsync("UPDATE sync_outbox SET state = 'SYNCED'", []);
  await db.runAsync('UPDATE receipt_local SET state = ?', [state]);
  expect(await groups.removeFromPhone('u1', GROUP)).toEqual({ ok: false, pendingCount: 1 });
  expect(await db.getAllAsync('SELECT * FROM receipt_local', [])).toHaveLength(1);
  expect(await groups.removeFromPhone('u1', GROUP, { discardPending: true })).toEqual({ ok: true });
  expect(await db.getAllAsync('SELECT * FROM receipt_local', [])).toHaveLength(0);
  db.kill();
});

test('removing keeps shared caches another account on this phone still shows', async () => {
  const { groups } = await setup();
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  await groups.upsertMembership('u2', GROUP, 'viewer', false);
  await groups.removeFromPhone('u1', GROUP);
  expect(await groups.homeCards('u2')).toHaveLength(1);
});

test('group detail lists people by name and the last payer is remembered per group', async () => {
  const { groups } = await setup();
  await groups.upsertMembership('u1', GROUP, 'owner', false);
  const detail = await groups.groupDetail('u1', GROUP);
  expect(detail?.participants.map((p) => p.displayName)).toEqual(['A', 'B']);
  expect(await groups.lastPayer('u1', GROUP)).toBeNull();
  await groups.setLastPayer('u1', GROUP, 'b');
  expect(await groups.lastPayer('u1', GROUP)).toBe('b');
  expect(await groups.lastPayer('u2', GROUP)).toBeNull();
});

const link = (repo: ReturnType<typeof createRepo>, id: string, uid: string) =>
  repo.upsertServerParticipant(GROUP, {
    participantId: id, displayName: id.toUpperCase(), effectiveFromDate: '2026-10-01', joiningPolicy: 'RETROACTIVE', claimedByUid: uid,
    addedAt: 0, addedByUid: 'u1', isActive: true, revision: 2, updatedAt: 0, updatedByUid: 'u1',
  });

test('a card shows this account\'s net position and the payments it is part of, matching the Dashboard', async () => {
  const { groups, repo } = await setup();
  await groups.upsertMembership('u1', GROUP, 'editor', false);
  expect((await groups.homeCards('u1'))[0]).toMatchObject({ myBalanceMinor: null, settlement: null }); // not linked to a person yet
  await link(repo, 'a', 'u1');
  expect((await groups.homeCards('u1'))[0]).toMatchObject({ myBalanceMinor: 0, settlement: { toPay: 0, toReceive: 0 } }); // nothing spent: all settled
  await repo.addExpense('u1', expenseInput('e1', 1000), 'op1'); // a pays 1000, split a/b
  const [card] = await groups.homeCards('u1');
  expect(card.myBalanceMinor).toBe(500);
  expect(card.settlement).toEqual({ toPay: 0, toReceive: 1 });
  const dash = await repo.groupDashboard('u1', GROUP);
  expect(card.myBalanceMinor).toBe(dash.summary.people.get('a')!.balanceMinor);
});

test('the other side of the same group owes, and a repayment settles the card only once its receiver has it', async () => {
  const { groups, repo } = await setup();
  await groups.upsertMembership('u2', GROUP, 'editor', false);
  await link(repo, 'b', 'u2');
  await repo.addExpense('u2', expenseInput('e1', 1000), 'op1');
  expect((await groups.homeCards('u2'))[0]).toMatchObject({ myBalanceMinor: -500, settlement: { toPay: 1, toReceive: 0 } });
  // B's own record of paying A waits for A to confirm (UX_REFRESH_PLAN phase 0).
  await repo.addExpense('u2', expenseInput('e2', 500, { payerParticipantId: 'b', categoryId: 'settlement', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], description: 'Paid A' }), 'op2');
  expect((await groups.homeCards('u2'))[0]).toMatchObject({ myBalanceMinor: -500, settlement: { toPay: 1, toReceive: 0 } });
});

test('a repayment its receiver records settles their card straight away', async () => {
  const { groups, repo } = await setup();
  await groups.upsertMembership('u1', GROUP, 'owner', false);
  await link(repo, 'a', 'u1');
  await repo.addExpense('u1', expenseInput('e1', 1000), 'op1'); // B owes A 500
  await repo.addExpense('u1', expenseInput('e2', 500, { payerParticipantId: 'b', categoryId: 'settlement', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], description: 'From B' }), 'op2');
  expect((await groups.homeCards('u1'))[0]).toMatchObject({ myBalanceMinor: 0, settlement: { toPay: 0, toReceive: 0 } });
});
