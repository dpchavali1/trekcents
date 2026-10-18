import { sha256Hex } from '../crypto';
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

/** Appends one row. prev_hash is UNIQUE, so a concurrent writer that read the same tail fails the insert and retries on the new tail. */
export async function writeAudit(db: D1Database, e: AuditEntry, now: number): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const tail = await db.prepare('SELECT row_hash FROM admin_audit ORDER BY id DESC LIMIT 1').first<{ row_hash: string }>();
    const prev = tail?.row_hash ?? GENESIS_HASH;
    const hash = await sha256Hex(auditHashInput(prev, now, e));
    try {
      await db.prepare(
        `INSERT INTO admin_audit (ts, admin_id, role, action, target_type, target_id, reason_code, reason_text, before_json, after_json, request_id, prev_hash, row_hash)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`,
      ).bind(now, e.adminId, e.role, e.action, e.targetType ?? null, e.targetId ?? null, e.reasonCode ?? null, e.reasonText ?? null,
        e.before === undefined ? null : JSON.stringify(e.before), e.after === undefined ? null : JSON.stringify(e.after), e.requestId ?? null, prev, hash).run();
      return;
    } catch (err) {
      if (attempt >= MAX_ATTEMPTS || !/UNIQUE/i.test(String(err))) throw err;
    }
  }
}
