// AT-035: host SQLite durability/scale evidence, not a device benchmark.
import { createGroupStore } from '../../src/data/groups';
import { createRepo } from '../../src/data/repo';
import { suggestTransfers } from '../../src/domain/settle';
import type { ExpenseDoc, ParticipantDoc } from '../../src/domain/schema';
import { expenseInput, GROUP, openTestDb, seedGroup, START, testDeps } from './harness';

test('AT-035: 20 people / 1,000 expenses retain exact totals and pending edits after cold SQLite reopen', async () => {
  let db = await openTestDb();
  const deps = testDeps();
  let repo = createRepo(db, deps);
  let groups = createGroupStore(db, repo, deps);
  try {
    await seedGroup(repo);
    const ids = ['a', 'b', ...Array.from({ length: 18 }, (_, i) => `p${String(i).padStart(2, '0')}`)];
    for (const participantId of ids.slice(2)) {
      const p: ParticipantDoc = { participantId, displayName: participantId, effectiveFromDate: START,
        joiningPolicy: 'RETROACTIVE', isActive: true, addedAt: 0, addedByUid: 'u1', revision: 1, updatedAt: 0, updatedByUid: 'u1' };
      await repo.upsertServerParticipant(GROUP, p);
    }
    await groups.upsertMembership('u1', GROUP, 'owner', false);
    const expectedPaid = new Map(ids.map(id => [id, 0]));
    const expectedShare = new Map(ids.map(id => [id, 0]));
    let expectedTotal = 0;
    const count = (amount: number, payer: string, direction = 1) => {
      expectedTotal += direction * amount;
      expectedPaid.set(payer, expectedPaid.get(payer)! + direction * amount);
      ids.forEach((id, index) => expectedShare.set(id, expectedShare.get(id)! + direction * (Math.floor(amount / 20) + (index < amount % 20 ? 1 : 0))));
    };
    const docs: ExpenseDoc[] = [];
    for (let i = 0; i < 1000; i++) {
      const amount = 2001 + i;
      const payer = ids[i % 20];
      const doc: ExpenseDoc = { ...expenseInput(`scale-${i}`, amount, { payerParticipantId: payer }), schemaVersion: 2,
        createdAt: 0, createdByUid: 'u1', clientOperationId: `server-${i}`, revision: 1, updatedAt: 0, updatedByUid: 'u1', deletedAt: null };
      docs.push(doc); await repo.upsertServerExpense(doc); count(amount, payer);
    }
    await repo.updateExpense('u1', { ...docs[0], originalAmountMinor: 99999, convertedGroupAmountMinor: 99999 }, 'scale-edit');
    count(2001, ids[0], -1); count(99999, ids[0]);
    await repo.deleteExpense('u1', GROUP, docs[1].expenseId, 'scale-delete'); count(2002, ids[1], -1);
    await repo.addExpense('u1', expenseInput('scale-new', 12345), 'scale-create'); count(12345, 'a');
    const before = await repo.groupDashboard('u1', GROUP);
    expect(before.pendingCount).toBe(3);
    const operations = await repo.listOperations('u1');
    const path = db.path;
    db.kill(); db = await openTestDb(path); repo = createRepo(db, deps); groups = createGroupStore(db, repo, deps);
    const dashboardStart = performance.now();
    const after = await repo.groupDashboard('u1', GROUP);
    const dashboardMs = performance.now() - dashboardStart;
    expect(after).toEqual(before);
    expect(after.summary.totalMinor).toBe(expectedTotal);
    for (const id of ids) expect(after.summary.people.get(id)).toEqual({ paidMinor: expectedPaid.get(id), shareMinor: expectedShare.get(id), balanceMinor: expectedPaid.get(id)! - expectedShare.get(id)! });
    expect(await repo.listOperations('u1')).toEqual(operations);
    const views = await repo.listExpenses('u1', GROUP);
    expect(views.filter(v => !v.deleted)).toHaveLength(1000);
    const homeStart = performance.now();
    expect((await groups.homeCards('u1'))[0]).toMatchObject({ totalMinor: expectedTotal, peopleCount: 20, pendingCount: 3 });
    const homeReadMs = performance.now() - homeStart;
    const remaining = new Map([...after.summary.people].map(([id, totals]) => [id, totals.balanceMinor]));
    for (const transfer of suggestTransfers(after.summary.people)) {
      remaining.set(transfer.fromParticipantId, remaining.get(transfer.fromParticipantId)! + transfer.amountMinor);
      remaining.set(transfer.toParticipantId, remaining.get(transfer.toParticipantId)! - transfer.amountMinor);
    }
    expect([...remaining.values()]).toEqual(ids.map(() => 0));
    console.info('QA HOST SQLITE ONLY', JSON.stringify({ participants: 20, activeExpenses: 1000, dashboardMs, homeReadMs }));
  } finally { db.kill(); }
});
