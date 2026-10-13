import { createRepo } from '../../src/data/repo';
import { createSyncWorker } from '../../src/data/sync';
import { expenseInput, GROUP, openTestDb, seedGroup, testDeps } from './harness';
import type { ExpenseDoc } from '../../src/domain/schema';

const sent = { kind: 'failed' as const, failure: { kind: 'rejected' as const, code: 'APPROVAL_SENT', message: 'Sent for approval' } };

async function setup() {
  const db = await openTestDb(); const deps = testDeps(); const repo = createRepo(db, deps);
  await seedGroup(repo);
  const first = { ...expenseInput('e1', 1000), revision: 1, createdAt: 0, createdByUid: 'u1', updatedAt: 0, updatedByUid: 'u1', schemaVersion: 2, clientOperationId: 'old' } as ExpenseDoc;
  await repo.upsertServerExpense(first);
  return { db, deps, repo, first };
}

describe('update/delete filed as an approval request', () => {
  it('an approved edit settles and the next edit chains onto the new revision and sends', async () => {
    const { db, deps, repo, first } = await setup();
    await repo.updateExpense('u1', expenseInput('e1', 2000), 'requested-edit');
    const send = jest.fn(async () => sent);
    const worker = createSyncWorker(db, { uid: 'u1', send, now: deps.now, random: () => 0 });
    await worker.trigger();
    expect((await repo.listExpenses('u1', GROUP))[0].status).toBe('NEEDS_ATTENTION');
    await repo.upsertServerExpense({ ...first, ...expenseInput('e1', 2000), revision: 2, clientOperationId: 'cr-approved' });
    expect((await repo.listOperations('u1')).find((o) => o.client_operation_id === 'requested-edit')).toBeUndefined();
    await repo.updateExpense('u1', expenseInput('e1', 3000), 'later-edit');
    expect((await repo.listOperations('u1')).find((o) => o.client_operation_id === 'later-edit')?.expected_revision).toBe(2);
    send.mockImplementation((async () => ({ kind: 'ok', revision: 3, doc: { ...first, ...expenseInput('e1', 3000), revision: 3 } })) as never);
    const pass = await worker.trigger();
    expect(pass.synced).toBe(1);
    db.kill();
  });

  it('an edit queued behind a parked edit is chained when the approval lands', async () => {
    const { db, deps, repo, first } = await setup();
    await repo.updateExpense('u1', expenseInput('e1', 2000), 'requested-edit');
    const worker = createSyncWorker(db, { uid: 'u1', send: jest.fn(async () => sent), now: deps.now, random: () => 0 });
    await worker.trigger();
    await repo.updateExpense('u1', expenseInput('e1', 3000), 'later-edit');
    await repo.upsertServerExpense({ ...first, ...expenseInput('e1', 2000), revision: 2 });
    expect((await repo.listOperations('u1')).find((o) => o.client_operation_id === 'later-edit')?.expected_revision).toBe(2);
    db.kill();
  });

  it('a still-pending request (server doc not advanced) stays parked', async () => {
    const { db, deps, repo, first } = await setup();
    await repo.updateExpense('u1', expenseInput('e1', 2000), 'requested-edit');
    const worker = createSyncWorker(db, { uid: 'u1', send: jest.fn(async () => sent), now: deps.now, random: () => 0 });
    await worker.trigger();
    await repo.upsertServerExpense(first);
    expect((await repo.listOperations('u1')).some((o) => o.client_operation_id === 'requested-edit')).toBe(true);
    db.kill();
  });

  it('an approved delete settles when the tombstone arrives', async () => {
    const { db, deps, repo, first } = await setup();
    await repo.deleteExpense('u1', GROUP, 'e1', 'requested-del');
    const worker = createSyncWorker(db, { uid: 'u1', send: jest.fn(async () => sent), now: deps.now, random: () => 0 });
    await worker.trigger();
    await repo.upsertServerExpense({ ...first, revision: 2, deletedAt: 5 } as ExpenseDoc);
    expect((await repo.listOperations('u1')).some((o) => o.client_operation_id === 'requested-del')).toBe(false);
    db.kill();
  });
});
