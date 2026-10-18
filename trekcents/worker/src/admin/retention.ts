import { writeAudit } from './audit';
import type { AdminEnv } from './env';

const DAY = 86_400_000;
export const AUDIT_RETENTION_DAYS = 730; // also hard-coded in migration 0020's trigger
export const CASE_RETENTION_DAYS = 365; // after the case is closed

/** Daily maintenance (cron): enforces the retention periods in the privacy policy and clears expired admin sessions and idempotency keys. */
export async function purgeExpired(env: AdminEnv, now: number, dryRun = false) {
  const db = env.DB;
  const auditCutoff = now - AUDIT_RETENTION_DAYS * DAY;
  const caseCutoff = now - CASE_RETENTION_DAYS * DAY;
  if (dryRun) {
    const n = async (sql: string, ...b: number[]) => (await db.prepare(sql).bind(...b).first<{ n: number }>())?.n ?? 0;
    return {
      auditRows: await n('SELECT COUNT(*) AS n FROM admin_audit WHERE ts < ?', auditCutoff),
      caseEvents: await n("SELECT COUNT(*) AS n FROM support_case_events WHERE case_ref IN (SELECT case_ref FROM support_cases WHERE status = 'closed' AND closed_at < ?)", caseCutoff),
      cases: await n("SELECT COUNT(*) AS n FROM support_cases WHERE status = 'closed' AND closed_at < ?", caseCutoff),
      sessions: await n('SELECT COUNT(*) AS n FROM admin_sessions WHERE expires_at < ?', now),
      idempotencyKeys: await n('SELECT COUNT(*) AS n FROM admin_idempotency WHERE expires_at < ?', now),
    };
  }
  // Events first (foreign key), only for cases that are closed and past retention.
  const events = await db.prepare('DELETE FROM support_case_events WHERE case_ref IN (SELECT case_ref FROM support_cases WHERE status = ?1 AND closed_at < ?2)').bind('closed', caseCutoff).run();
  const cases = await db.prepare('DELETE FROM support_cases WHERE status = ?1 AND closed_at < ?2').bind('closed', caseCutoff).run();
  const audit = await db.prepare('DELETE FROM admin_audit WHERE ts < ?').bind(auditCutoff).run();
  const sessions = await db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').bind(now).run();
  const idem = await db.prepare('DELETE FROM admin_idempotency WHERE expires_at < ?').bind(now).run();
  const out = {
    auditRows: audit.meta.changes ?? 0, caseEvents: events.meta.changes ?? 0, cases: cases.meta.changes ?? 0,
    sessions: sessions.meta.changes ?? 0, idempotencyKeys: idem.meta.changes ?? 0,
  };
  // The purge itself is recorded (counts only), after the deletes so it is never a candidate.
  await writeAudit(db, { adminId: null, role: null, action: 'maintenance.purge', after: out }, now);
  return out;
}
