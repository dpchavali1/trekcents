// The subset of expo-sqlite's async API the data layer uses (ADR-001).
// `SQLiteDatabase` from expo-sqlite satisfies `SqlDb` structurally; tests
// use a node:sqlite adapter so the same SQL runs against a real file.
export type SqlValue = string | number | null;

export interface SqlExecutor {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: SqlValue[]): Promise<{ lastInsertRowId: number; changes: number }>;
  getFirstAsync<T>(source: string, params: SqlValue[]): Promise<T | null>;
  getAllAsync<T>(source: string, params: SqlValue[]): Promise<T[]>;
}

export interface SqlDb extends SqlExecutor {
  // Exclusive so no other query can interleave with an entity + outbox write.
  withExclusiveTransactionAsync(task: (txn: SqlExecutor) => Promise<void>): Promise<void>;
}

// Injected so the repo is testable without native modules.
export interface DataDeps {
  uuid(): string; // CSPRNG UUID v4
  sha256Hex(text: string): Promise<string>;
  now(): number; // epoch ms
}

// expo-sqlite runs an exclusive transaction on a second connection, and any other write that overlaps it
// fails with "database is locked". The poller, sync worker and screens all write, so run one statement or
// transaction at a time. Tasks receive the transaction's own executor, so they never re-enter this lock.
export function serialized(db: SqlDb): SqlDb {
  let tail: Promise<unknown> = Promise.resolve();
  const one = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
  return {
    execAsync: (s) => one(() => db.execAsync(s)),
    runAsync: (s, p) => one(() => db.runAsync(s, p)),
    getFirstAsync: <T,>(s: string, p: SqlValue[]) => one(() => db.getFirstAsync<T>(s, p)),
    getAllAsync: <T,>(s: string, p: SqlValue[]) => one(() => db.getAllAsync<T>(s, p)),
    withExclusiveTransactionAsync: (task) => one(() => db.withExclusiveTransactionAsync(task)),
  };
}
