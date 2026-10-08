/// <reference types="node" />
// Test harness: real SQLite (node:sqlite) behind the SqlDb interface, a fake
// idempotent server that follows the T07 command contract, and fixtures.
// "Killing the app" = dropping the handle without cleanup and reopening the file.
import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from '../../src/data/db';
import { createRepo, type ExpenseInput, type LocalReceipt } from '../../src/data/repo';
import type { DataDeps, SqlDb, SqlExecutor, SqlValue } from '../../src/data/sql';
import type { OutboundOp, Send, SendResult } from '../../src/data/sync';
import type { GroupDoc, ParticipantDoc } from '../../src/domain/schema';

// getBuiltinModule bypasses Jest's resolver, which predates `node:sqlite`.
const { DatabaseSync } = process.getBuiltinModule('node:sqlite') as typeof import('node:sqlite');
type Native = InstanceType<typeof DatabaseSync>;

function executor(d: Native): SqlExecutor {
  return {
    async execAsync(source) {
      d.exec(source);
    },
    async runAsync(source, params: SqlValue[]) {
      const r = d.prepare(source).run(...params);
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    async getFirstAsync<T>(source: string, params: SqlValue[]) {
      return (d.prepare(source).get(...params) ?? null) as T | null;
    },
    async getAllAsync<T>(source: string, params: SqlValue[]) {
      return d.prepare(source).all(...params) as T[];
    },
  };
}

export interface TestDb extends SqlDb {
  path: string;
  kill(): void;
}

export async function openTestDb(path = join(mkdtempSync(join(tmpdir(), 'tc-db-')), 'test.db')): Promise<TestDb> {
  const d = new DatabaseSync(path);
  const ex = executor(d);
  // Serializes like expo-sqlite's exclusive transaction: nothing interleaves.
  let lock: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = lock.then(fn, fn);
    lock = run.catch(() => undefined);
    return run;
  };
  const db: TestDb = {
    path,
    execAsync: (s) => locked(() => ex.execAsync(s)),
    runAsync: (s, p) => locked(() => ex.runAsync(s, p)),
    getFirstAsync: (s, p) => locked(() => ex.getFirstAsync(s, p)),
    getAllAsync: (s, p) => locked(() => ex.getAllAsync(s, p)),
    withExclusiveTransactionAsync: (task) =>
      locked(async () => {
        d.exec('BEGIN EXCLUSIVE');
        try {
          await task(ex);
          d.exec('COMMIT');
        } catch (e) {
          d.exec('ROLLBACK');
          throw e;
        }
      }),
    kill: () => d.close(),
  };
  await migrate(db);
  return db;
}

export function testDeps(clock = { t: 1_000_000 }): DataDeps & { clock: { t: number } } {
  return {
    clock,
    uuid: randomUUID,
    sha256Hex: async (s) => createHash('sha256').update(s).digest('hex'),
    now: () => clock.t,
  };
}

export const GROUP = 'g1';
export const START = '2026-10-01';

export async function seedGroup(repo: ReturnType<typeof createRepo>) {
  const group: GroupDoc = {
    schemaVersion: 2, name: 'Trip', groupCurrencyCode: 'INR', currencyExponent: 2,
    accountingTimeZone: 'Asia/Kolkata', accountingStartDate: START, createdAt: 0, createdByUid: 'u1',
    revision: 1, updatedAt: 0, updatedByUid: 'u1',
  };
  await repo.upsertServerGroup(GROUP, group);
  for (const id of ['a', 'b']) {
    const p: ParticipantDoc = {
      participantId: id, displayName: id.toUpperCase(), effectiveFromDate: START, joiningPolicy: 'RETROACTIVE',
      addedAt: 0, addedByUid: 'u1', isActive: true, revision: 1, updatedAt: 0, updatedByUid: 'u1',
    };
    await repo.upsertServerParticipant(GROUP, p);
  }
}

export function expenseInput(expenseId: string, amountMinor: number, more: Partial<ExpenseInput> = {}): ExpenseInput {
  return {
    groupId: GROUP, expenseId, expenseDate: '2026-10-02', payerParticipantId: 'a', splitMode: 'AUTO_ELIGIBLE',
    convertedGroupAmountMinor: amountMinor, description: 'Dinner', originalCurrencyCode: 'INR',
    originalAmountMinor: amountMinor, originalCurrencyExponent: 2, rateToGroupCurrency: '1',
    rateSource: 'SAME_CURRENCY', rateEnteredAt: 0, categoryId: 'food', categorySource: 'AUTO',
    ...more,
  };
}

// A photo already copied into app storage: real JPEG-looking bytes with
// their real hash, so the emulator's finalize check can pass or fail on them.
export function jpegBytes(seed: string, size = 2048): Buffer {
  const b = Buffer.alloc(size, seed);
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
}

export function localReceipt(receiptId: string, bytes = jpegBytes(receiptId), localUri = `file:///app/receipts/${receiptId}.jpg`): LocalReceipt {
  return { receiptId, localUri, sha256: createHash('sha256').update(bytes).digest('hex'), byteSize: bytes.length };
}

// Mirrors functions/src/expenses.ts (ADR-004, spec 6.2–6.3): dedupe committed
// operations on operationId, reject stale edits, deletion wins.
export class FakeServer {
  expenses = new Map<string, { revision: number; doc: Record<string, unknown> }>();
  ledger = new Map<string, SendResult>();
  calls: OutboundOp[] = [];
  mode: 'up' | 'offline' | 'lose-response' | 'hang' = 'up';
  next: SendResult | null = null; // one-shot scripted response

  send: Send = async (op) => {
    this.calls.push(op);
    if (this.mode === 'offline') return { kind: 'failed', failure: { kind: 'offline' } };
    if (this.mode === 'hang') return new Promise<SendResult>(() => undefined);
    if (this.next) {
      const r = this.next;
      this.next = null;
      return r;
    }
    // Only committed outcomes are replayed from the ledger; a conflict or
    // rejection is re-evaluated so "Try again" / rebase can succeed later.
    const result = this.ledger.get(op.clientOperationId) ?? this.apply(op);
    if (result.kind === 'ok') this.ledger.set(op.clientOperationId, result);
    if (this.mode === 'lose-response') throw new Error('deadline-exceeded');
    return result;
  };

  private apply(op: OutboundOp): SendResult {
    const cur = this.expenses.get(op.entityId);
    const conflict = (message: string): SendResult => ({
      kind: 'failed',
      failure: { kind: 'conflict', message },
      server: cur && { revision: cur.revision, doc: cur.doc },
    });
    if (op.opType === 'create') {
      if (cur) return conflict('exists');
    } else {
      if (!cur) return { kind: 'failed', failure: { kind: 'rejected', code: 'INVALID_ARGUMENT', message: 'missing' } };
      // Deletion wins: a delete ignores revisions, an edit of a deleted expense is refused.
      if (cur.doc.deletedAt) {
        if (op.opType === 'delete') return { kind: 'ok', revision: cur.revision, doc: cur.doc };
        const server = { revision: cur.revision, doc: cur.doc };
        return { kind: 'failed', failure: { kind: 'rejected', code: 'EXPENSE_DELETED', message: 'This expense was deleted' }, server };
      }
      if (op.opType === 'update' && cur.revision !== op.expectedRevision) return conflict('This expense changed on another phone');
    }
    const revision = (cur?.revision ?? 0) + 1;
    const doc =
      op.opType === 'delete'
        ? { ...cur!.doc, deletedAt: 1, revision }
        : { ...(op.payload as object), revision, clientOperationId: op.clientOperationId };
    this.expenses.set(op.entityId, { revision, doc });
    return { kind: 'ok', revision, doc };
  }

  // Simulates another phone editing the expense on the server.
  editElsewhere(expenseId: string, patch: Record<string, unknown>) {
    const cur = this.expenses.get(expenseId)!;
    const revision = cur.revision + 1;
    this.expenses.set(expenseId, { revision, doc: { ...cur.doc, ...patch, revision } });
  }

  liveCount() {
    return [...this.expenses.values()].filter((e) => !e.doc.deletedAt).length;
  }
}
