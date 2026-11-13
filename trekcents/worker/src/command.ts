// Shared plumbing for mutations (docs/CLOUDFLARE_PLAN.md 2.3): parsing, the idempotency
// ledger, audit/changes statements, rate rules and the retry loop around D1 batches.
// D1 has no interactive transactions, so every mutation is: plain reads, then one atomic
// `db.batch([...])`. Races are caught by constraints inside that batch (see `guard`), after
// which the whole command is re-run from its reads.
import { ValidationError } from '../../src/domain/groupCommands';
import { sha256Hex } from './crypto';
import { commandError } from './errors';
import { rateLimit } from './ratelimit';

export interface Versioned<T> { revision: number; doc: T }

export function parse<T>(parser: (v: unknown) => T, data: unknown): T {
  try {
    return parser(data);
  } catch (e) {
    if (e instanceof ValidationError) throw commandError('invalid-argument', 'INVALID_ARGUMENT', e.message);
    throw e;
  }
}

export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export interface Operation { groupId: string; operationId: string; uid: string; type: string; request: object }

// Idempotency (ADR-004 §4): a stored result replays; the same id with anything different is OPERATION_REUSED.
export async function beginOperation<R>(db: D1Database, op: Operation): Promise<{ replay: R } | { requestHash: string }> {
  const requestHash = await sha256Hex(canonical(op.request));
  const prev = await db.prepare('SELECT uid, type, request_hash, result_json FROM operations WHERE group_id = ? AND operation_id = ?')
    .bind(op.groupId, op.operationId).first<{ uid: string; type: string; request_hash: string; result_json: string }>();
  if (!prev) return { requestHash };
  if (prev.uid !== op.uid || prev.type !== op.type || prev.request_hash !== requestHash) {
    throw commandError('already-exists', 'OPERATION_REUSED', 'Operation id already used.');
  }
  return { replay: JSON.parse(prev.result_json) as R };
}

export const recordOperation = (db: D1Database, op: Operation, requestHash: string, result: Versioned<unknown>, now: number) =>
  db.prepare('INSERT INTO operations (group_id, operation_id, uid, type, request_hash, result_revision, result_json, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(op.groupId, op.operationId, op.uid, op.type, requestHash, result.revision, JSON.stringify(result), now);

export interface AuditEntry {
  groupId: string; type: string; actorUid: string; at: number; subjectId?: string;
  before?: Record<string, unknown>; after?: Record<string, unknown>;
}
export const auditStmt = (db: D1Database, a: AuditEntry, seq: number | null = null) =>
  db.prepare('INSERT INTO audit (group_id, seq, type, actor_uid, at, subject_id, before_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(a.groupId, seq, a.type, a.actorUid, a.at, a.subjectId ?? null,
      a.before ? JSON.stringify(a.before) : null, a.after ? JSON.stringify(a.after) : null);

// Lets an approved change request ride in the same batch as the mutation it authorises: `pre` aborts the batch when the
// request is no longer pending (cancelled, rejected, expired), `post` marks it approved, and `recheck` re-reads the request
// at the start of every attempt so a retry gives the real answer (REQUEST_CLOSED) instead of looping on the guard.
// `approvers`: the accounts whose yes the request holds, so the command can check everyone the policy names now agreed.
export interface Finalize { pre: D1PreparedStatement[]; post: D1PreparedStatement[]; recheck: () => Promise<void>; approvers?: string[] }

export interface ChangeRef { entityType: string; entityId: string; revision: number }

// One `changes` row per touched entity at seq = nextSeq, nextSeq+1, ... then bump the group's counter.
// A concurrent writer that read the same nextSeq collides on the (group_id, seq) primary key, which aborts
// the whole batch: that is the per-group serialization point.
export function changeStmts(db: D1Database, groupId: string, nextSeq: number, refs: ChangeRef[]) {
  return [
    ...refs.map((r, i) => db.prepare('INSERT INTO changes (group_id, seq, entity_type, entity_id, revision) VALUES (?, ?, ?, ?, ?)')
      .bind(groupId, nextSeq + i, r.entityType, r.entityId, r.revision)),
    db.prepare('UPDATE groups SET next_seq = ? WHERE group_id = ?').bind(nextSeq + refs.length, groupId),
  ];
}

// Optimistic lock inside a batch: when the row's `column` is not `expected`, the SET yields NULL into a
// NOT NULL column and the whole batch aborts. `table`/`column` are code constants, never user input.
export const guardedBump = (db: D1Database, table: string, column: string, where: string, expected: number, next: number, binds: unknown[], extraSet = '', extraBinds: unknown[] = []) =>
  db.prepare(`UPDATE ${table} SET ${column} = CASE WHEN ${column} = ? THEN ? ELSE NULL END${extraSet ? `, ${extraSet}` : ''} WHERE ${where}`)
    .bind(expected, next, ...extraBinds, ...binds);

export const RATES = {
  createGroup: { name: 'createGroup', limit: 20, windowMs: 24 * 3600_000 },
  createInvite: { name: 'createInvite', limit: 30, windowMs: 24 * 3600_000 },
  joinPerUid: { name: 'join', limit: 10, windowMs: 3600_000 },
  joinPerIp: { name: 'joinIp', limit: 30, windowMs: 3600_000 },
  // Separate from joins so looking at a link never uses up the right to join it.
  previewPerUid: { name: 'preview', limit: 30, windowMs: 3600_000 },
  previewPerIp: { name: 'previewIp', limit: 60, windowMs: 3600_000 },
  // The signed-out name lookup (inviteGroupName): its own bucket, so it never uses up a signed-in preview.
  inviteNameIp: { name: 'inviteNameIp', limit: 60, windowMs: 3600_000 },
  createGuestLink: { name: 'createGuestLink', limit: 20, windowMs: 24 * 3600_000 },
  // The public page: one address can look at many links, but not forever.
  guestPageIp: { name: 'guestPageIp', limit: 120, windowMs: 3600_000 },
  ledgerWriteUid: { name: 'ledgerWrite', limit: 600, windowMs: 3600_000 },
  ledgerWriteGroup: { name: 'ledgerWriteGroup', limit: 2000, windowMs: 3600_000 },
  receiptUpload: { name: 'receiptUpload', limit: 120, windowMs: 3600_000 },
  // Settings > Notifications switches: generous for toggling, bounded against a loop.
  notificationPrefs: { name: 'notificationPrefs', limit: 120, windowMs: 3600_000 },
} as const;
export interface RateRule { name: string; limit: number; windowMs: number }

// Counted even when the command later fails, like the Firebase version.
export const consumeRate = (db: D1Database, rule: RateRule, subject: string, now: number) =>
  rateLimit(db, `${rule.name}:${subject}`, rule.limit, rule.windowMs, now);

const isConstraint = (e: unknown) => e instanceof Error && /constraint|SQLITE_/i.test(e.message);

// Runs a command body; if its batch lost a race (constraint failure) the body is re-run from its reads,
// so it sees the winner's state (a replay, a taken id, a changed revision) and answers correctly.
export async function withRetry<T>(body: () => Promise<T>, attempts = 4): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await body();
    } catch (e) {
      if (!isConstraint(e) || i >= attempts) {
        if (isConstraint(e)) throw commandError('aborted', 'CONFLICT', 'Busy, please retry.');
        throw e;
      }
    }
  }
}
