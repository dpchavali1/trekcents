// Repo + sync worker against real SQLite files. AT numbers are spec §12.
import { DB_VERSION, migrate } from '../../src/data/db';
import { createRepo, newExpenseDraftIds } from '../../src/data/repo';
import { createGroupStore } from '../../src/data/groups';
import { createSyncWorker, recoverInterrupted, syncPass } from '../../src/data/sync';
import { expenseInput, FakeServer, GROUP, localReceipt, openTestDb, seedGroup, testDeps, type TestDb } from './harness';

const U1 = 'uid-1';

async function setup() {
  const db = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(db, deps);
  await seedGroup(repo);
  const server = new FakeServer();
  const opts = (uid = U1) => ({ uid, send: server.send, now: deps.now, random: () => 0.5 });
  return { db, deps, repo, server, opts };
}

async function relaunch(db: TestDb, deps: ReturnType<typeof testDeps>) {
  db.kill();
  const reopened = await openTestDb(db.path);
  await recoverInterrupted(reopened, deps.now());
  return { db: reopened, repo: createRepo(reopened, deps) };
}

test('discard during an in-flight send cancels later operations and ignores the late ACK', async () => {
  const { db, deps, repo, server, opts } = await setup();
  const groups = createGroupStore(db, repo, deps);
  await repo.addExpense(U1, expenseInput('e1', 100), 'op1');
  await repo.addExpense(U1, expenseInput('e2', 200), 'op2');
  await syncPass(db, { ...opts(), send: async (op) => {
    await groups.removeFromPhone(U1, GROUP, { discardPending: true });
    return server.send(op);
  } });
  expect(server.calls.map((op) => op.entityId)).toEqual(['e1']);
  expect(await repo.listOperations(U1)).toEqual([]);
  expect(await db.getAllAsync('SELECT * FROM expenses', [])).toEqual([]);
  db.kill();
});

describe('schema', () => {
  test('migrations are versioned and idempotent', async () => {
    const db = await openTestDb();
    expect(await migrate(db)).toBe(DB_VERSION);
    const v = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version', []);
    expect(v?.user_version).toBe(DB_VERSION);
  });

  test('refuses a database from a newer app version', async () => {
    const db = await openTestDb();
    await db.execAsync(`PRAGMA user_version = ${DB_VERSION + 1}`);
    await expect(migrate(db)).rejects.toThrow('newer');
  });
});

describe('local writes', () => {
  test('expense and outbox row commit together, or not at all', async () => {
    const { db, repo, deps } = await setup();
    const ids = newExpenseDraftIds(deps);
    await repo.addExpense(U1, expenseInput(ids.expenseId, 50000), ids.clientOperationId);
    const [op] = await repo.listOperations(U1);
    expect(op).toMatchObject({ state: 'LOCAL_SAVED', op_type: 'create', expected_revision: 0, entity_id: ids.expenseId });
    expect(op.content_hash).toMatch(/^[0-9a-f]{64}$/);

    // Second create for the same expense id fails inside the transaction:
    // no orphan outbox row is left behind.
    await expect(repo.addExpense(U1, expenseInput(ids.expenseId, 50000), deps.uuid())).rejects.toThrow('already exists');
    expect(await repo.listOperations(U1)).toHaveLength(1);
    const n = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM expenses', []);
    expect(n?.n).toBe(1);
  });

  test('rejects non-integer or unsafe money before touching the database', async () => {
    const { repo } = await setup();
    await expect(repo.addExpense(U1, expenseInput('x', 12.5), 'op')).rejects.toThrow('positive safe integer');
    await expect(repo.addExpense(U1, expenseInput('x', 2 ** 53), 'op')).rejects.toThrow('positive safe integer');
    expect(await repo.listOperations(U1)).toHaveLength(0);
  });

  test('AT-033 rapid double tap creates exactly one operation and expense', async () => {
    const { db, repo, deps, server, opts } = await setup();
    const ids = newExpenseDraftIds(deps);
    const input = expenseInput(ids.expenseId, 50000);
    const results = await Promise.all([1, 2, 3].map(() => repo.addExpense(U1, input, ids.clientOperationId)));
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect(await repo.listOperations(U1)).toHaveLength(1);
    const n = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM expenses', []);
    expect(n?.n).toBe(1);
    await syncPass(db, opts());
    expect(server.liveCount()).toBe(1);
  });

  test('reusing an operation id for different content is a bug, not a duplicate', async () => {
    const { repo, deps } = await setup();
    const ids = newExpenseDraftIds(deps);
    await repo.addExpense(U1, expenseInput(ids.expenseId, 50000), ids.clientOperationId);
    await expect(repo.addExpense(U1, expenseInput(ids.expenseId, 60000), ids.clientOperationId)).rejects.toThrow(
      'different content',
    );
  });

  test('AT-044 dashboard totals include pending changes and flag them', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    await syncPass(db, opts());
    server.mode = 'offline';
    await repo.addExpense(U1, expenseInput('e2', 30000, { payerParticipantId: 'b' }), 'op2');

    const dash = await repo.groupDashboard(U1, GROUP);
    expect(dash.summary.totalMinor).toBe(40000);
    expect(dash.summary.people.get('b')).toEqual({ paidMinor: 30000, shareMinor: 20000, balanceMinor: 10000 });
    expect(dash.pendingCount).toBe(1);
    const views = await repo.listExpenses(U1, GROUP);
    expect(views.map((v) => [v.expense.expenseId, v.status])).toEqual([
      ['e1', 'SYNCED'],
      ['e2', 'WAITING'],
    ]);

    // A pending delete drops out of totals immediately but stays flagged.
    await repo.deleteExpense(U1, GROUP, 'e1', 'op3');
    const after = await repo.groupDashboard(U1, GROUP);
    expect(after.summary.totalMinor).toBe(30000);
    expect(after.pendingCount).toBe(2);
  });

  test('another account never sees or sends this account\'s queued changes', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    expect(await repo.listExpenses('uid-2', GROUP)).toEqual([]);
    expect(await repo.pendingOperationCount('uid-2')).toBe(0);
    expect(await repo.pendingOperationCount(U1)).toBe(1);
    await syncPass(db, opts('uid-2'));
    expect(server.calls).toHaveLength(0);
  });
});

describe('kill and relaunch', () => {
  test('AT-019 offline save → kill → reopen keeps the expense and photo draft', async () => {
    const { db, repo, deps } = await setup();
    await repo.addExpense(
      U1,
      expenseInput('e1', 25000, { receiptId: 'r1' }),
      'op1',
      localReceipt('r1', undefined, 'file:///data/app/receipts/r1.jpg'),
    );
    const after = await relaunch(db, deps);
    const views = await after.repo.listExpenses(U1, GROUP);
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ status: 'WAITING', expense: { expenseId: 'e1', convertedGroupAmountMinor: 25000 } });
    expect(await after.repo.listReceiptDrafts(U1, 'e1')).toEqual([
      expect.objectContaining({ receipt_id: 'r1', local_uri: 'file:///data/app/receipts/r1.jpg' }),
    ]);
  });

  test('AT-040 killed offline with queued writes: outbox survives and resumes on next launch', async () => {
    const { db, repo, deps, server } = await setup();
    server.mode = 'offline';
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    await repo.addExpense(U1, expenseInput('e2', 20000), 'op2');
    await syncPass(db, { uid: U1, send: server.send, now: deps.now, random: () => 0 });
    // Offline stops the pass after the first failure instead of hammering.
    expect(server.calls).toHaveLength(1);

    const after = await relaunch(db, deps);
    expect(await after.repo.pendingOperationCount(U1)).toBe(2);
    server.mode = 'up';
    deps.clock.t += 60_000;
    const res = await syncPass(after.db, { uid: U1, send: server.send, now: deps.now, random: () => 0 });
    expect(res.synced).toBe(2);
    expect(server.liveCount()).toBe(2);
    expect(await after.repo.pendingOperationCount(U1)).toBe(0);
  });

  test('killed mid-send: recovered and replayed without a duplicate', async () => {
    const { db, repo, deps, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    server.mode = 'hang';
    void syncPass(db, opts());
    await new Promise<void>((r) => setImmediate(r));
    expect((await repo.listOperations(U1))[0].state).toBe('SYNCING');

    const after = await relaunch(db, deps);
    expect((await after.repo.listOperations(U1))[0].state).toBe('PENDING_UPLOAD');
    server.mode = 'up';
    await syncPass(after.db, opts());
    expect(server.liveCount()).toBe(1);
  });
});

describe('sync worker', () => {
  test('AT-020 lost response then retry: exactly one server expense, device Synced', async () => {
    const { db, repo, deps, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    server.mode = 'lose-response';
    await syncPass(db, opts());
    expect((await repo.listOperations(U1))[0]).toMatchObject({ state: 'PENDING_UPLOAD', last_error_code: 'TRANSIENT' });

    // Not retried before the backoff expires.
    server.mode = 'up';
    await syncPass(db, opts());
    expect(server.calls).toHaveLength(1);

    deps.clock.t += 10_000;
    await syncPass(db, opts());
    expect(server.calls.map((c) => c.clientOperationId)).toEqual(['op1', 'op1']);
    expect(server.calls[1].entityId).toBe('e1'); // same expense id, never re-minted
    expect(server.liveCount()).toBe(1);
    const [view] = await repo.listExpenses(U1, GROUP);
    expect(view).toMatchObject({ status: 'SYNCED', serverRevision: 1 });
  });

  test('queued edits chain revisions and replay in order', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    await repo.updateExpense(U1, expenseInput('e1', 12000), 'op2');
    await repo.updateExpense(U1, expenseInput('e1', 15000), 'op3');
    expect((await repo.listOperations(U1)).map((o) => o.expected_revision)).toEqual([0, null, null]);

    const res = await syncPass(db, opts());
    expect(res).toMatchObject({ synced: 3, failed: 0 });
    expect(server.calls.map((c) => [c.opType, c.expectedRevision])).toEqual([
      ['create', 0],
      ['update', 1],
      ['update', 2],
    ]);
    expect(server.expenses.get('e1')?.doc.convertedGroupAmountMinor).toBe(15000);
    const [view] = await repo.listExpenses(U1, GROUP);
    expect(view).toMatchObject({ status: 'SYNCED', serverRevision: 3, expense: { convertedGroupAmountMinor: 15000 } });
  });

  test('conflict keeps my edit, records the server version, and blocks later edits to it only', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    await repo.addExpense(U1, expenseInput('e2', 20000), 'op2');
    await syncPass(db, opts());
    server.editElsewhere('e1', { convertedGroupAmountMinor: 11111 });

    await repo.updateExpense(U1, expenseInput('e1', 99900), 'op3');
    await repo.updateExpense(U1, expenseInput('e1', 99999), 'op4');
    await repo.updateExpense(U1, expenseInput('e2', 22000), 'op5');
    const res = await syncPass(db, opts());
    expect(res).toMatchObject({ synced: 1, failed: 1, waiting: 1 });

    const views = await repo.listExpenses(U1, GROUP);
    expect(views[0]).toMatchObject({
      status: 'NEEDS_ATTENTION',
      reason: 'This expense changed on another phone',
      serverRevision: 2,
      expense: { convertedGroupAmountMinor: 99999 },
    });
    expect(views[1]).toMatchObject({ status: 'SYNCED' });

    // "Review mine": resend against the latest server revision.
    await repo.retryOperation(U1, 'op3', { rebase: true });
    await syncPass(db, opts());
    expect(server.expenses.get('e1')).toMatchObject({ revision: 4, doc: { convertedGroupAmountMinor: 99999 } });
    expect((await repo.listExpenses(U1, GROUP))[0].status).toBe('SYNCED');
  });

  test('edit vs delete: deletion wins and the edit is kept with a reason, not resurrected', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    await syncPass(db, opts());
    server.editElsewhere('e1', { deletedAt: 1 });
    await repo.updateExpense(U1, expenseInput('e1', 12000), 'op2');
    await syncPass(db, opts());
    await syncPass(db, opts());
    expect(server.liveCount()).toBe(0);
    const [view] = await repo.listExpenses(U1, GROUP);
    expect(view).toMatchObject({ status: 'NEEDS_ATTENTION', reason: 'This expense was deleted' });
  });

  test('"Use latest" drops my refused edit and the edits queued on it, and shows the server version', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    await syncPass(db, opts());
    server.editElsewhere('e1', { convertedGroupAmountMinor: 11111 });
    await repo.updateExpense(U1, expenseInput('e1', 99900), 'op2');
    await repo.updateExpense(U1, expenseInput('e1', 99999), 'op3');
    await syncPass(db, opts());

    await expect(repo.useLatest(U1, 'op3')).rejects.toThrow('Only a refused change');
    await repo.useLatest(U1, 'op2');
    expect(await repo.pendingOperationCount(U1)).toBe(0);
    const [view] = await repo.listExpenses(U1, GROUP);
    expect(view).toMatchObject({ status: 'SYNCED', serverRevision: 2, expense: { convertedGroupAmountMinor: 11111 } });
  });

  test('"Use latest" on a refused create removes the never-shared expense', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
    server.next = { kind: 'failed', failure: { kind: 'permission-denied', message: 'removed' } };
    await syncPass(db, opts());
    await repo.useLatest(U1, 'op1');
    expect(await repo.listExpenses(U1, GROUP)).toEqual([]);
    expect(await repo.listReceiptDrafts(U1, 'e1')).toEqual([]);
  });

  test('permission denied and rate limits are surfaced distinctly', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    server.next = { kind: 'failed', failure: { kind: 'rate-limited', retryAfterMs: 30_000 } };
    await syncPass(db, opts());
    expect((await repo.listOperations(U1))[0]).toMatchObject({ state: 'PENDING_UPLOAD', last_error_code: 'RATE_LIMITED' });

    await repo.retryOperation(U1, 'op1');
    server.next = { kind: 'failed', failure: { kind: 'permission-denied', message: 'Access revoked' } };
    await syncPass(db, opts());
    expect((await repo.listExpenses(U1, GROUP))[0]).toMatchObject({ status: 'NEEDS_ATTENTION', reason: 'Access revoked' });
    expect(await repo.pendingOperationCount(U1)).toBe(1);
  });

  test('membership changes queued for a group hold back that group\'s expenses', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    // No participant command exists until T06; insert the queued row directly.
    await db.runAsync(
      `INSERT INTO sync_outbox (client_operation_id, uid, group_id, entity_type, entity_id, op_type, payload_json,
         content_hash, expected_revision, state, created_at, updated_at, local_sequence)
       VALUES ('p-op', ?, ?, 'participant', 'c', 'create', '{}', 'h', 0, 'NEEDS_ATTENTION', 0, 0, 0)`,
      [U1, GROUP],
    );
    const res = await syncPass(db, opts());
    expect(res).toMatchObject({ synced: 0, waiting: 1, stuck: 1 });
    expect(server.calls).toHaveLength(0);
  });

  test('pausing drains the current ACK and leaves later operations queued', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 100), 'op1');
    await repo.addExpense(U1, expenseInput('e2', 200), 'op2');
    let active = true;
    let started!: () => void;
    const sending = new Promise<void>((r) => { started = r; });
    let release!: () => void;
    const wait = new Promise<void>((r) => { release = r; });
    const worker = createSyncWorker(db, { ...opts(), send: async (op) => { started(); await wait; return server.send(op); } }, () => active);
    const pass = worker.trigger();
    await sending;
    active = false;
    void worker.trigger(); // even a queued rerun must remain paused
    let drained = false;
    const settled = worker.settled().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false);
    release(); await pass; await settled;
    expect(server.calls.map((op) => op.entityId)).toEqual(['e1']);
    active = true;
    await worker.trigger();
    expect(server.calls.map((op) => op.entityId)).toEqual(['e1', 'e2']);
    db.kill();
  });

  test('single-flight worker coalesces triggers', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 10000), 'op1');
    const worker = createSyncWorker(db, opts());
    await Promise.all([worker.trigger(), worker.trigger(), worker.trigger()]);
    expect(server.calls).toHaveLength(1);
    expect(server.liveCount()).toBe(1);
  });
});

describe('create filed as an approval request', () => {
  const sentForApproval = { kind: 'failed' as const, failure: { kind: 'rejected' as const, code: 'APPROVAL_SENT', message: 'Sent for approval' } };
  const serverDoc = (id: string) => ({ ...expenseInput(id, 500), revision: 1, createdByUid: U1, updatedByUid: U1, updatedAt: 1 }) as never;

  test('the approved server doc replaces the local copy: no duplicate, counted once, outbox cleared', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('r1', 500), 'op1');
    server.next = sentForApproval;
    await syncPass(db, opts());
    expect((await repo.listExpenses(U1, GROUP)).map((v) => v.status)).toEqual(['NEEDS_ATTENTION']);

    await repo.upsertServerExpense(serverDoc('r1'));
    const views = await repo.listExpenses(U1, GROUP);
    expect(views).toHaveLength(1);
    expect(views[0].status).toBe('SYNCED');
    expect(await repo.listOperations(U1)).toEqual([]);
    expect((await repo.groupDashboard(U1, GROUP)).attentionCount).toBe(0);
    db.kill();
  });

  test('discarding after the server doc arrived is harmless, and discarding before keeps no ghost row', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('r2', 500), 'op2');
    server.next = sentForApproval;
    await syncPass(db, opts());
    await repo.useLatest(U1, 'op2');
    expect(await repo.listExpenses(U1, GROUP)).toEqual([]);
    await repo.upsertServerExpense(serverDoc('r2'));
    expect((await repo.listExpenses(U1, GROUP)).map((v) => v.status)).toEqual(['SYNCED']);
    db.kill();
  });

  test('an unrelated attention create is left alone by an unrelated server doc', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('r3', 500), 'op3');
    server.next = sentForApproval;
    await syncPass(db, opts());
    await repo.upsertServerExpense(serverDoc('other'));
    expect((await repo.listOperations(U1)).map((o) => o.state)).toEqual(['NEEDS_ATTENTION']);
    db.kill();
  });
});

describe('payment request closed without approval', () => {
  const sentForApproval = { kind: 'failed' as const, failure: { kind: 'rejected' as const, code: 'APPROVAL_SENT', message: 'Sent for approval' } };
  const resolved = (id: string, status: string, kind = 'EXPENSE_CREATE') => ({ requestId: `q-${id}`, kind, expenseId: id, status, resolvedAt: 1 });

  test.each(['rejected', 'cancelled', 'expired', 'stale'])('%s: the parked create and its local copy disappear', async (status) => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('q1', 500), 'opq1');
    server.next = sentForApproval;
    await syncPass(db, opts());
    expect((await repo.listExpenses(U1, GROUP)).map((v) => v.status)).toEqual(['NEEDS_ATTENTION']);
    await repo.applyRequestResolved(GROUP, resolved('q1', status));
    expect(await repo.listExpenses(U1, GROUP)).toEqual([]);
    expect(await repo.listOperations(U1)).toEqual([]);
    expect((await repo.groupDashboard(U1, GROUP)).attentionCount).toBe(0);
    db.kill();
  });

  test('leaves alone: approved status, other kinds, a different expense, and a create with edits queued behind it', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('q2', 500), 'opq2');
    server.next = sentForApproval;
    await syncPass(db, opts());
    await repo.applyRequestResolved(GROUP, resolved('q2', 'approved'));
    await repo.applyRequestResolved(GROUP, resolved('q2', 'rejected', 'EXPENSE_UPDATE'));
    await repo.applyRequestResolved(GROUP, resolved('other', 'rejected'));
    expect((await repo.listOperations(U1)).map((o) => o.state)).toEqual(['NEEDS_ATTENTION']);
    await repo.applyRequestResolved(GROUP, resolved('q2', 'rejected'));
    expect(await repo.listOperations(U1)).toEqual([]);
    db.kill();
  });
});


describe('edit started from an older copy', () => {
  const MINE = { revision: 1, chained: false };

  async function syncedExpense() {
    const s = await setup();
    await s.repo.addExpense(U1, expenseInput('e1', 1000), 'op1');
    await syncPass(s.db, s.opts());
    return s;
  }

  test("someone else's change while editing is not overwritten: nothing is queued", async () => {
    const { repo, server } = await syncedExpense();
    await repo.upsertServerExpense({ ...server.expenses.get('e1')!.doc, revision: 2, updatedByUid: 'uid-2', convertedGroupAmountMinor: 2000 } as never);

    await expect(repo.updateExpense(U1, expenseInput('e1', 1500), 'op2', undefined, MINE)).rejects.toMatchObject({ name: 'ExpenseChangedError', revision: 2 });
    expect((await repo.listOperations(U1)).map((o) => o.client_operation_id)).toEqual(['op1']);
    expect((await repo.listExpenses(U1, GROUP))[0].expense.convertedGroupAmountMinor).toBe(2000);
  });

  test('"Save mine over theirs" sends against their revision', async () => {
    const { db, repo, server, opts } = await syncedExpense();
    server.editElsewhere('e1', { convertedGroupAmountMinor: 2000 });
    await repo.upsertServerExpense({ ...server.expenses.get('e1')!.doc, updatedByUid: 'uid-2' } as never);

    await repo.updateExpense(U1, expenseInput('e1', 1500), 'op2', undefined, { revision: 2, chained: false });
    expect((await repo.listOperations(U1)).filter((o) => o.client_operation_id === 'op2').map((o) => o.expected_revision)).toEqual([2]);
    await syncPass(db, opts());
    expect(server.expenses.get('e1')).toMatchObject({ revision: 3, doc: { convertedGroupAmountMinor: 1500 } });
  });

  test('an unchanged copy saves as before', async () => {
    const { repo } = await syncedExpense();
    await repo.updateExpense(U1, expenseInput('e1', 1500), 'op2', undefined, MINE);
    expect((await repo.listOperations(U1)).filter((o) => o.client_operation_id === 'op2').map((o) => o.expected_revision)).toEqual([1]);
  });

  test('my own queued change landing while I edit is not a conflict', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 1000), 'op1');
    const base = { revision: null, chained: true }; // sheet opened while op1 was still queued
    server.next = { kind: 'ok', revision: 1, doc: { ...expenseInput('e1', 1000), revision: 1, updatedByUid: U1 } };
    await syncPass(db, opts());

    await repo.updateExpense(U1, expenseInput('e1', 1500), 'op2', undefined, base);
    expect((await repo.listOperations(U1)).filter((o) => o.client_operation_id === 'op2').map((o) => o.expected_revision)).toEqual([1]);
  });

  test('a queued copy that someone else changed after it landed is still a conflict', async () => {
    const { db, repo, server, opts } = await setup();
    await repo.addExpense(U1, expenseInput('e1', 1000), 'op1');
    server.next = { kind: 'ok', revision: 1, doc: { ...expenseInput('e1', 1000), revision: 1, updatedByUid: U1 } };
    await syncPass(db, opts());
    await repo.upsertServerExpense({ ...expenseInput('e1', 2000), revision: 2, updatedByUid: 'uid-2' } as never);

    await expect(repo.updateExpense(U1, expenseInput('e1', 1500), 'op2', undefined, { revision: null, chained: true })).rejects.toMatchObject({ revision: 2 });
  });
});
