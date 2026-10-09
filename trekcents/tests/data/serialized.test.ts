import { serialized, type SqlDb } from '../../src/data/sql';

// Fake native db with expo-sqlite's failure mode: a write during an exclusive transaction is "database is locked".
function fakeNative() {
  let exclusive = false;
  const check = () => { if (exclusive) throw new Error('database is locked'); };
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const db: SqlDb = {
    execAsync: async () => { await tick(); check(); },
    runAsync: async () => { await tick(); check(); return { lastInsertRowId: 0, changes: 1 }; },
    getFirstAsync: async () => null,
    getAllAsync: async () => [],
    withExclusiveTransactionAsync: async (task) => {
      exclusive = true;
      try { await tick(); await task({} as never); await tick(); } finally { exclusive = false; }
    },
  };
  return db;
}

test('writes that overlap an exclusive transaction fail on the raw db', async () => {
  const raw = fakeNative();
  const results = await Promise.allSettled([raw.withExclusiveTransactionAsync(async () => undefined), raw.runAsync('x', [])]);
  expect(results[1].status).toBe('rejected');
});

test('serialized db runs them one after another', async () => {
  const db = serialized(fakeNative());
  await expect(Promise.all([
    db.withExclusiveTransactionAsync(async () => undefined),
    db.runAsync('x', []),
    db.runAsync('y', []),
    db.withExclusiveTransactionAsync(async () => undefined),
  ])).resolves.toHaveLength(4);
});

test('an error does not wedge the queue', async () => {
  const db = serialized(fakeNative());
  await expect(db.withExclusiveTransactionAsync(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
  await expect(db.runAsync('x', [])).resolves.toBeDefined();
});
