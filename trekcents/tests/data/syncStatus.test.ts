// Review finding 15: the support diagnostics' "Last sync result" comes from what the pass did, not from whether its
// promise resolved. Rejected and unreachable sends resolve normally, with counts.
import { syncReceipts } from '../../src/data/receipts';
import { SAMPLE_GROUP } from '../../src/data/sample';
import { createRepo } from '../../src/data/repo';
import { syncPass } from '../../src/data/sync';
import { lastSync, onReconnect, reachedServer, recordSync, syncOutcome } from '../../src/data/syncStatus';
import type { ReceiptDoc } from '../../src/domain/schema';
import { expenseInput, FakeServer, GROUP, localReceipt, openTestDb, seedGroup, testDeps } from './harness';

const U1 = 'uid-1';

async function setup() {
  const db = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(db, deps);
  await seedGroup(repo);
  const server = new FakeServer();
  const opts = { uid: U1, send: server.send, now: deps.now, random: () => 0.5 };
  return { db, deps, repo, server, opts };
}

test('a pass that resolves with offline, waiting or rejected sends is not reported as ok', async () => {
  const { db, deps, repo, server, opts } = await setup();
  await repo.addExpense(U1, expenseInput('e1', 100), 'op1');

  server.mode = 'offline';
  expect(syncOutcome(await syncPass(db, opts))).toBe('offline');
  server.mode = 'up';
  expect(syncOutcome(await syncPass(db, opts))).toBe('pending'); // still in backoff
  deps.clock.t += 60 * 60_000;
  expect(syncOutcome(await syncPass(db, opts))).toBe('ok');

  server.editElsewhere('e1', { convertedGroupAmountMinor: 111 });
  await repo.updateExpense(U1, expenseInput('e1', 999), 'op2');
  expect(syncOutcome(await syncPass(db, opts))).toBe('failed'); // conflict: needs attention
  expect(syncOutcome(await syncPass(db, opts))).toBe('failed'); // still waiting for the user on later passes
  db.kill();
});

test('the photo pass counts too: a thrown or failed photo pass is failed, waiting photos are pending', () => {
  const clean = { synced: 1, failed: 0, waiting: 0, offline: 0, stuck: 0 };
  const photos = { uploaded: 0, ready: 0, failed: 0, waiting: 0, outstanding: 0, stuck: 0 };
  expect(syncOutcome(clean, undefined)).toBe('ok');
  expect(syncOutcome(clean, photos)).toBe('ok');
  expect(syncOutcome(clean, { ...photos, ready: 1 })).toBe('ok');
  expect(syncOutcome(clean, null)).toBe('failed');
  expect(syncOutcome(clean, { ...photos, failed: 1 })).toBe('failed');
  expect(syncOutcome(clean, { ...photos, waiting: 1, outstanding: 1 })).toBe('pending');
  expect(syncOutcome(clean, { ...photos, uploaded: 1, outstanding: 1 })).toBe('pending'); // awaiting the verdict
  expect(syncOutcome(clean, { ...photos, outstanding: 1 })).toBe('pending'); // nothing was due this pass
  expect(syncOutcome({ ...clean, failed: 2, offline: 1 })).toBe('failed'); // a rejection before the connection dropped
  expect(syncOutcome({ ...clean, stuck: 1 })).toBe('failed'); // rejected on an earlier pass
  expect(syncOutcome(clean, { ...photos, stuck: 1 })).toBe('failed'); // a photo that gave up on an earlier pass
});

test('a photo in backoff or awaiting its verdict keeps the result pending on passes that do nothing', async () => {
  const { db, deps, repo, opts } = await setup();
  let upload: () => number = () => { throw new TypeError('Network request failed'); };
  const transport = {
    issue: async () => ({ status: 'UPLOAD' as const, revision: 1, target: { url: 'u', method: 'PUT' as const, headers: {}, expiresAt: 0 } }),
    upload: async () => upload(),
  };
  const photoPass = () => syncReceipts(db, { uid: U1, transport, now: deps.now, random: () => 0.5 });
  await repo.addExpense(U1, expenseInput('e1', 100, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
  const ops = await syncPass(db, opts);

  expect(syncOutcome(ops, await photoPass())).toBe('pending'); // upload failed: backing off
  expect(syncOutcome(ops, await photoPass())).toBe('pending'); // still backing off: the pass did nothing
  deps.clock.t += 10 * 60_000;
  upload = () => 200;
  expect(syncOutcome(ops, await photoPass())).toBe('pending'); // uploaded, awaiting the server's verdict
  expect(syncOutcome(ops, await photoPass())).toBe('pending'); // verdict not in yet: nothing due

  await repo.upsertServerReceipt(GROUP, { receiptId: 'r1', expenseId: 'e1', status: 'READY', revision: 2, sha256: localReceipt('r1').sha256 } as ReceiptDoc);
  expect(syncOutcome(ops, await photoPass())).toBe('ok');
  db.kill();
});

test('a pass that reaches the server after an offline one signals a reconnect, once', () => {
  const seen: number[] = [];
  const stop = onReconnect(() => seen.push(1));
  recordSync('ok', 1, true);
  recordSync('offline', 2);
  recordSync('offline', 3);
  recordSync('pending', 4, true); // back
  recordSync('ok', 5, true);
  expect(seen).toHaveLength(1);
  stop();
  recordSync('offline', 6);
  recordSync('ok', 7, true);
  expect(seen).toHaveLength(1);
});

test('a pass that sends nothing (backoff) after an offline one is not a reconnect; the next real answer is', async () => {
  const { db, deps, repo, server, opts } = await setup();
  const seen: number[] = [];
  const stop = onReconnect(() => seen.push(1));
  const pass = async () => {
    const ops = await syncPass(db, opts);
    recordSync(syncOutcome(ops), deps.now(), reachedServer(ops));
  };
  await repo.addExpense(U1, expenseInput('e1', 100), 'op1');

  server.mode = 'offline';
  await pass();
  expect(lastSync()?.result).toBe('offline');
  server.mode = 'up';
  await pass(); // still in backoff: no request made
  expect(seen).toHaveLength(0);
  expect(lastSync()?.result).toBe('offline');
  deps.clock.t += 60 * 60_000;
  await pass(); // the send goes through
  expect(seen).toHaveLength(1);
  expect(lastSync()?.result).toBe('ok');
  stop();
  db.kill();
});

test('only applied or rejected sends and photos the server took count as reaching it', () => {
  const none = { synced: 0, failed: 0, waiting: 0, offline: 0, stuck: 0 };
  const photos = { uploaded: 0, ready: 0, failed: 0, waiting: 0, outstanding: 0, stuck: 0 };
  expect(reachedServer(none)).toBe(false);
  expect(reachedServer({ ...none, waiting: 3 })).toBe(false);
  expect(reachedServer({ ...none, failed: 1, offline: 1 })).toBe(false);
  expect(reachedServer({ ...none, failed: 1 })).toBe(true); // rejected: the server answered
  expect(reachedServer({ ...none, synced: 1 })).toBe(true);
  expect(reachedServer(none, { ...photos, failed: 1 })).toBe(false);
  expect(reachedServer(none, { ...photos, uploaded: 1 })).toBe(true);
  expect(reachedServer(none, null)).toBe(false);
});

test('a photo the server failed keeps the result failed on later passes, not ok', async () => {
  const { db, deps, repo, opts } = await setup();
  const transport = {
    issue: async () => ({ status: 'UPLOAD' as const, revision: 1, target: { url: 'u', method: 'PUT' as const, headers: {}, expiresAt: 0 } }),
    upload: async () => 200,
  };
  const photoPass = () => syncReceipts(db, { uid: U1, transport, now: deps.now, random: () => 0.5 });
  await repo.addExpense(U1, expenseInput('e1', 100, { receiptId: 'r1' }), 'op1', localReceipt('r1'));
  const ops = await syncPass(db, opts);
  await photoPass();

  await repo.upsertServerReceipt(GROUP, { receiptId: 'r1', expenseId: 'e1', status: 'FAILED', revision: 2, sha256: localReceipt('r1').sha256 } as ReceiptDoc);
  expect(syncOutcome(ops, await photoPass())).toBe('failed');
  expect(syncOutcome(ops, await photoPass())).toBe('failed');
  db.kill();
});

test('the sample group never syncs, so its rows do not keep the result pending', async () => {
  const { db, opts } = await setup();
  await db.runAsync(
    `INSERT INTO sync_outbox (client_operation_id, uid, group_id, entity_type, entity_id, op_type, payload_json, content_hash, state, created_at, updated_at)
     VALUES ('sop1', ?, ?, 'expense', 's1', 'CREATE', '{}', 'h', 'PENDING_UPLOAD', 0, 0)`,
    [U1, SAMPLE_GROUP],
  );
  expect(syncOutcome(await syncPass(db, opts))).toBe('ok');
  db.kill();
});
