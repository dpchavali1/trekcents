// Shared plumbing for callable commands: request context, idempotency
// ledger, rate limits and audit records (spec 7.2, ADR-004 §4).
import { createHash, randomUUID } from 'node:crypto';
import { Timestamp, type DocumentReference, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { ValidationError } from '../../src/domain/groupCommands';
import { V2_GROUPS, type AuditDoc, type StoredOperationDoc } from '../../src/domain/schema';
import { commandError } from './access';

export interface CommandContext {
  auth?: { uid: string };
  ip?: string;
  now: Date;
}

export function parse<T>(parser: (v: unknown) => T, data: unknown): T {
  try {
    return parser(data);
  } catch (e) {
    if (e instanceof ValidationError) {
      throw commandError('invalid-argument', 'INVALID_ARGUMENT', e.message);
    }
    throw e;
  }
}

export const groupDoc = (db: Firestore, groupId: string, ...path: string[]) =>
  db.doc([V2_GROUPS, groupId, ...path].join('/'));

// Timestamps become epoch millis so results survive the callable's JSON.
export function wire<T>(doc: T): T {
  return JSON.parse(
    JSON.stringify(doc, function (this: Record<string, unknown>, k) {
      const raw = this[k];
      return raw instanceof Timestamp ? raw.toMillis() : raw;
    }),
  );
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface Operation {
  groupId: string;
  operationId: string;
  uid: string;
  type: string;
  request: object;
}

// Idempotency (ADR-004 §4). Call first inside the transaction: it only reads.
// Returns the stored result for a replay, or a `commit` to call last, after
// the command's own writes, with the result to store.
export async function beginOperation<R>(
  db: Firestore,
  tx: Transaction,
  op: Operation,
): Promise<{ replay: R } | { commit: (result: R, resultRevision: number) => R }> {
  const ref = groupDoc(db, op.groupId, 'operations', op.operationId);
  const requestHash = sha256(canonical(op.request));
  const snap = await tx.get(ref);
  if (snap.exists) {
    const prev = snap.data() as StoredOperationDoc;
    if (prev.uid !== op.uid || prev.type !== op.type || prev.requestHash !== requestHash) {
      throw commandError('already-exists', 'OPERATION_REUSED', 'Operation id already used.');
    }
    return { replay: prev.result as R };
  }
  return {
    commit(result, resultRevision) {
      const doc: StoredOperationDoc = {
        operationId: op.operationId,
        uid: op.uid,
        groupId: op.groupId,
        type: op.type,
        requestHash,
        resultRevision,
        completedAt: Timestamp.now(),
        status: 'DONE',
        result: wire(result),
      };
      tx.create(ref, doc);
      return result;
    },
  };
}

export function audit(db: Firestore, tx: Transaction, groupId: string, entry: AuditDoc) {
  tx.create(groupDoc(db, groupId, 'audit', randomUUID()), entry);
}

// Fixed-window counters in rateLimits/{key} (functions-only path). Runs in
// its own transaction before the command, so failed attempts still count.
export interface RateRule {
  name: string;
  limit: number;
  windowMs: number;
}

export const RATES = {
  createGroup: { name: 'createGroup', limit: 20, windowMs: 24 * 3600_000 },
  createInvite: { name: 'createInvite', limit: 30, windowMs: 24 * 3600_000 },
  joinPerUid: { name: 'join', limit: 10, windowMs: 3600_000 },
  joinPerIp: { name: 'joinIp', limit: 30, windowMs: 3600_000 },
  // Every issued URL is a write capability, so bound how many one user holds.
  receiptUpload: { name: 'receiptUpload', limit: 120, windowMs: 3600_000 },
} satisfies Record<string, RateRule>;

export async function consumeRate(db: Firestore, rule: RateRule, subject: string, now: Date) {
  // Doc IDs can't contain '/'; IPv6 colons are fine.
  const ref: DocumentReference = db.doc(`rateLimits/${rule.name}_${subject.replace(/\//g, '_')}`);
  const allowed = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const d = snap.data() as { windowStart: number; count: number } | undefined;
    const t = now.getTime();
    if (!d || t - d.windowStart >= rule.windowMs) {
      tx.set(ref, { windowStart: t, count: 1 });
      return true;
    }
    if (d.count >= rule.limit) return false;
    tx.update(ref, { count: d.count + 1 });
    return true;
  });
  if (!allowed) throw commandError('resource-exhausted', 'RATE_LIMITED', 'Too many attempts.');
}
