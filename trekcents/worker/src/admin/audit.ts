import { sha256Hex } from '../crypto';
import { commandError } from '../errors';
import type { AdminRole } from './auth';

export interface AuditEntry {
  adminId: string | null;
  role: AdminRole | null;
  action: string;
  targetType?: string;
  targetId?: string;
  reasonCode?: string;
  reasonText?: string; // <= 200 chars (table CHECK)
  before?: unknown;
  after?: unknown;
  requestId?: string;
}

export const GENESIS_HASH = '0'.repeat(64);
const MAX_ATTEMPTS = 5;

/** Fields in a fixed order, so the hash is reproducible by a verifier. */
export const auditHashInput = (prev: string, ts: number, e: AuditEntry) =>
  JSON.stringify([prev, ts, e.adminId, e.role, e.action, e.targetType ?? null, e.targetId ?? null, e.reasonCode ?? null, e.reasonText ?? null,
    e.before === undefined ? null : JSON.stringify(e.before), e.after === undefined ? null : JSON.stringify(e.after), e.requestId ?? null]);

/**
 * The insert for one row chained to the current tail, for a caller's own batch. prev_hash is UNIQUE, so if another writer
 * appends first the batch fails with a constraint error and the caller re-runs it on the new tail.
 */
export async function auditStmt(db: D1Database, e: AuditEntry, now: number): Promise<D1PreparedStatement> {
  const tail = await db.prepare('SELECT row_hash FROM admin_audit ORDER BY id DESC LIMIT 1').first<{ row_hash: string }>();
  const prev = tail?.row_hash ?? GENESIS_HASH;
  const hash = await sha256Hex(auditHashInput(prev, now, e));
  return db.prepare(
    `INSERT INTO admin_audit (ts, admin_id, role, action, target_type, target_id, reason_code, reason_text, before_json, after_json, request_id, prev_hash, row_hash)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
  ).bind(now, e.adminId, e.role, e.action, e.targetType ?? null, e.targetId ?? null, e.reasonCode ?? null, e.reasonText ?? null,
    e.before === undefined ? null : JSON.stringify(e.before), e.after === undefined ? null : JSON.stringify(e.after), e.requestId ?? null, prev, hash);
}

/**
 * Commits `statements` and the audit row in one batch, so the change never lands without its record. A lost race on the
 * chain tail (or any other constraint in `statements`) re-runs `prepare` from its reads, up to MAX_ATTEMPTS times.
 */
export async function commitWithAudit<T>(db: D1Database, now: number, prepare: () => Promise<{ statements: D1PreparedStatement[]; entry: AuditEntry; result: T }>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const { statements, entry, result } = await prepare();
    try {
      await db.batch([...statements, await auditStmt(db, entry, now)]);
      return result;
    } catch (err) {
      if (!/constraint|SQLITE_/i.test(String(err))) throw err;
      if (attempt >= MAX_ATTEMPTS) throw commandError('aborted', 'CONFLICT', 'Busy, please retry.');
    }
  }
}

/** Appends one row on its own, for events that change nothing else (sign-ins, reads). */
export async function writeAudit(db: D1Database, e: AuditEntry, now: number): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await (await auditStmt(db, e, now)).run();
      return;
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS || !/UNIQUE/i.test(String(err))) throw err;
    }
  }
}
