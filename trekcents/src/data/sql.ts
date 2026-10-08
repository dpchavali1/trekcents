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
