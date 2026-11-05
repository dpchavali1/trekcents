// T08 app side: the photo upload queue on real SQLite files, with the
// expense outbox (FakeServer) and a scripted receipt transport.
import { createReceiptWorker, retryReceipt, sweepReceiptFiles, syncReceipts, UPLOAD_VERDICT_WAIT_MS, type ReceiptTransport } from '../../src/data/receipts';
import { createRepo } from '../../src/data/repo';
import { syncPass } from '../../src/data/sync';
import type { IssueReceiptUploadRequest, IssueReceiptUploadResult } from '../../src/domain/receipts';
import type { ReceiptDoc } from '../../src/domain/schema';
import { expenseInput, FakeServer, GROUP, localReceipt, openTestDb, seedGroup, testDeps } from './harness';

const U1 = 'uid-1';
const target = { url: 'https://storage.example/put', method: 'PUT' as const, headers: {}, expiresAt: 0 };

class FakeReceipts implements ReceiptTransport {
  issued: IssueReceiptUploadRequest[] = [];
  uploads: string[] = [];
  issueNext: (() => IssueReceiptUploadResult) | null = null;
  uploadNext: (() => number) | null = null;
  issue = async (req: IssueReceiptUploadRequest) => {
    this.issued.push(req);
    const next = this.issueNext;
    this.issueNext = null;
    return next ? next() : { status: 'UPLOAD' as const, revision: 1, target };
  };
  upload = async (uri: string) => {
    this.uploads.push(uri);
    const next = this.uploadNext;
    this.uploadNext = null;
    return next ? next() : 200;
  };
}

const commandError = (code: string) => Object.assign(new Error(code), { details: { code } });
const serverReceipt = (receiptId: string, status: ReceiptDoc['status'], revision: number, more: Partial<ReceiptDoc> = {}) =>
  ({ receiptId, expenseId: 'e1', status, revision, sha256: localReceipt(receiptId).sha256, ...more }) as ReceiptDoc;

async function setup() {
  const db = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(db, deps);
  await seedGroup(repo);
  const server = new FakeServer();
  const receipts = new FakeReceipts();
  const syncExpenses = () => syncPass(db, { uid: U1, send: server.send, now: deps.now, random: () => 0.5 });
  const syncPhotos = () => syncReceipts(db, { uid: U1, transport: receipts, now: deps.now, random: () => 0.5 });
  const photo = async (expenseId = 'e1') => (await repo.listExpenses(U1, GROUP)).find((v) => v.expense.expenseId === expenseId)?.receipt;
  const rows = () => db.getAllAsync<{ receipt_id: string; state: string }>('SELECT receipt_id, state FROM receipt_local', []);
  return { db, deps, repo, server, receipts, syncExpenses, syncPhotos, photo, rows };
}

test('a photo uploads only after its expense is on the server, then READY clears the local copy', async () => {
  const t = await setup();
  await t.repo.addExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
  expect(await t.photo()).toEqual({ receiptId: 'r1', status: 'WAITING', onThisPhone: true, reason: null });

  expect(await t.syncPhotos()).toEqual({ uploaded: 0, ready: 0, failed: 0, waiting: 0, outstanding: 0, stuck: 0 }); // not authorized yet
  expect(t.receipts.issued).toHaveLength(0);

  await t.syncExpenses();
  expect(await t.syncPhotos()).toMatchObject({ uploaded: 1 });
  expect(t.receipts.issued[0]).toEqual({
    groupId: GROUP, expenseId: 'e1', receiptId: 'r1', sha256: localReceipt('r1').sha256, byteSize: 2048,
  });
  expect(await t.rows()).toEqual([{ receipt_id: 'r1', state: 'UPLOADED' }]);
  expect(await t.syncPhotos()).toMatchObject({ uploaded: 0 }); // no re-upload while the verdict is pending

  await t.repo.upsertServerReceipt(GROUP, serverReceipt('r1', 'READY', 2));
  expect(await t.rows()).toEqual([]);
  expect(await t.photo()).toEqual({ receiptId: 'r1', status: 'READY', onThisPhone: false, reason: null });
});

test('the serialized photo worker recovers after a database failure and cancels queued passes when stopped', async () => {
  const t = await setup();
  await t.repo.addExpense(U1, expenseInput('e1', 100, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
  await t.syncExpenses();
  let active = true;
  const onError = jest.fn();
  const worker = createReceiptWorker(t.db, { uid: U1, transport: t.receipts, now: t.deps.now, random: () => 0.5 }, onError, () => active);
  jest.spyOn(t.db, 'getAllAsync').mockRejectedValueOnce(new Error('SQLite busy'));
  expect(await worker.trigger()).toBeNull(); // the diagnostics record a thrown pass as failed
  expect(onError).toHaveBeenCalledTimes(1);
  expect(t.receipts.uploads).toHaveLength(0);
  expect(await worker.trigger()).toMatchObject({ uploaded: 1 });
  expect(t.receipts.uploads).toHaveLength(1);
  const pending = worker.trigger();
  active = false;
  expect(await pending).toBeUndefined();
  expect(t.receipts.issued).toHaveLength(1);
  t.db.kill();
});

describe('AT-022: expense saved, receipt upload fails', () => {
  test('offline upload: expense synced, photo waiting with backoff, then uploads', async () => {
    const t = await setup();
    await t.repo.addExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
    await t.syncExpenses();
    t.receipts.uploadNext = () => {
      throw new TypeError('Network request failed');
    };
    expect(await t.syncPhotos()).toMatchObject({ uploaded: 0, waiting: 1 });
    const [view] = await t.repo.listExpenses(U1, GROUP);
    expect(view).toMatchObject({ status: 'SYNCED', deleted: false, receipt: { status: 'WAITING', onThisPhone: true } });

    expect(await t.syncPhotos()).toMatchObject({ uploaded: 0 }); // still backing off
    t.deps.clock.t += 10 * 60_000;
    expect(await t.syncPhotos()).toMatchObject({ uploaded: 1 });
  });

  test('server rejects: photo FAILED with a reason, Retry sends it again, expense untouched', async () => {
    const t = await setup();
    await t.repo.addExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
    await t.syncExpenses();
    t.receipts.issueNext = () => {
      throw commandError('ROLE_FORBIDDEN');
    };
    expect(await t.syncPhotos()).toMatchObject({ failed: 1 });
    const [view] = await t.repo.listExpenses(U1, GROUP);
    expect(view.status).toBe('SYNCED');
    expect(view.receipt).toMatchObject({ status: 'FAILED', onThisPhone: true, reason: expect.stringContaining("role") });
    expect(await t.syncPhotos()).toMatchObject({ failed: 0, uploaded: 0 }); // waits for the user

    await retryReceipt(t.db, U1, 'r1', t.deps.now());
    expect(await t.syncPhotos()).toMatchObject({ uploaded: 1 });
  });

  test('bytes rejected by the server check: FAILED after upload, Retry re-issues', async () => {
    const t = await setup();
    await t.repo.addExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
    await t.syncExpenses();
    await t.syncPhotos();
    await t.repo.upsertServerReceipt(GROUP, serverReceipt('r1', 'FAILED', 2, { failureCode: 'HASH' }));
    expect(await t.photo()).toMatchObject({ status: 'FAILED', reason: expect.stringContaining('intact') });
    await retryReceipt(t.db, U1, 'r1', t.deps.now());
    expect(await t.syncPhotos()).toMatchObject({ uploaded: 1 });
    expect(t.receipts.issued).toHaveLength(2);
  });

  test('upload response lost: 412 on the retry counts as uploaded; no verdict → ask again → READY', async () => {
    const t = await setup();
    await t.repo.addExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
    await t.syncExpenses();
    t.receipts.uploadNext = () => 412;
    expect(await t.syncPhotos()).toMatchObject({ uploaded: 1 });

    t.deps.clock.t += UPLOAD_VERDICT_WAIT_MS;
    t.receipts.issueNext = () => ({ status: 'READY', revision: 2 });
    expect(await t.syncPhotos()).toMatchObject({ ready: 1 });
    expect(await t.rows()).toEqual([]);
    expect(t.receipts.uploads).toHaveLength(1);
  });

  test('an expense deleted before its photo uploaded drops the photo quietly', async () => {
    const t = await setup();
    await t.repo.addExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
    await t.syncExpenses();
    t.receipts.issueNext = () => {
      throw commandError('EXPENSE_DELETED');
    };
    await t.syncPhotos();
    expect(await t.rows()).toEqual([]);
  });
});

test('replace and remove photo drop the old local copy; the files are swept', async () => {
  const t = await setup();
  await t.repo.addExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
  await t.repo.updateExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r2' }), 'op2', localReceipt('r2'));
  expect(await t.rows()).toEqual([{ receipt_id: 'r2', state: 'PENDING' }]);
  expect(await t.photo()).toMatchObject({ receiptId: 'r2', status: 'WAITING' });

  await t.repo.updateExpense(U1, expenseInput('e1', 500_00), 'op3');
  expect(await t.rows()).toEqual([]);
  expect(await t.photo()).toBeNull();

  // An attached receipt must be the one the expense names.
  await expect(
    t.repo.updateExpense(U1, expenseInput('e1', 500_00, { receiptId: 'r9' }), 'op4', localReceipt('r3')),
  ).rejects.toThrow('receiptId');

  await t.repo.addExpense(U1, expenseInput('e2', 100_00, { receiptId: 'r4' }), 'op5', localReceipt('r4'));
  const day = 24 * 3600_000;
  const files = new Map([
    ['file:///app/receipts/r1.jpg', t.deps.now() - 2 * day], // replaced
    ['file:///app/receipts/r2.jpg', t.deps.now() - 2 * day], // removed
    ['file:///app/receipts/r4.jpg', t.deps.now() - 2 * day], // still pending: kept
    ['file:///app/receipts/new.jpg', t.deps.now() - 60_000], // add sheet still open: kept
  ]);
  const removed = await sweepReceiptFiles(
    t.db,
    {
      list: async () => [...files].map(([uri, modifiedAt]) => ({ uri, modifiedAt })),
      remove: async (uri) => void files.delete(uri),
    },
    t.deps.now(),
  );
  expect(removed).toBe(2);
  expect([...files.keys()]).toEqual(['file:///app/receipts/r4.jpg', 'file:///app/receipts/new.jpg']);
});

test("another phone's photo shows the server's status", async () => {
  const t = await setup();
  await t.repo.upsertServerExpense({ ...expenseInput('e1', 500_00, { receiptId: 'r1' }), revision: 1 } as never);
  expect(await t.photo()).toEqual({ receiptId: 'r1', status: 'WAITING', onThisPhone: false, reason: null });
  await t.repo.upsertServerReceipt(GROUP, serverReceipt('r1', 'PENDING', 1));
  await t.repo.upsertServerReceipt(GROUP, serverReceipt('r1', 'READY', 2));
  await t.repo.upsertServerReceipt(GROUP, serverReceipt('r1', 'PENDING', 1)); // stale listener event
  expect(await t.photo()).toMatchObject({ status: 'READY' });
});
