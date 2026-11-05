// Review finding 15: the support diagnostics' "Last sync result" comes from what the pass did, not from whether its
// promise resolved. Rejected and unreachable sends resolve normally, with counts.
import { createRepo } from '../../src/data/repo';
import { syncPass } from '../../src/data/sync';
import { syncOutcome } from '../../src/data/syncStatus';
import { expenseInput, FakeServer, openTestDb, seedGroup, testDeps } from './harness';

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
  db.kill();
});

test('the photo pass counts too: a thrown or failed photo pass is failed, waiting photos are pending', () => {
  const clean = { synced: 1, failed: 0, waiting: 0, offline: 0 };
  const photos = { uploaded: 0, ready: 0, failed: 0, waiting: 0 };
  expect(syncOutcome(clean, undefined)).toBe('ok');
  expect(syncOutcome(clean, { ...photos, uploaded: 1 })).toBe('ok');
  expect(syncOutcome(clean, null)).toBe('failed');
  expect(syncOutcome(clean, { ...photos, failed: 1 })).toBe('failed');
  expect(syncOutcome(clean, { ...photos, waiting: 1 })).toBe('pending');
  expect(syncOutcome({ ...clean, failed: 2, offline: 1 })).toBe('failed'); // a rejection before the connection dropped
});
