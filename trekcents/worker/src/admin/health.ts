import type { AdminEnv } from './env';
import { adminEnvName } from './env';

// Operational counters only (ADR-005 8): counts, statuses and timestamps. No per-user figures, no content.
const count = async (db: D1Database, sql: string, ...bind: unknown[]) => (await db.prepare(sql).bind(...bind).first<{ n: number }>())?.n ?? 0;

export async function healthSnapshot(env: AdminEnv, now: number) {
  const db = env.DB;
  const t0 = Date.now();
  await db.prepare('SELECT 1').first();
  const dbPingMs = Date.now() - t0;
  const receipts = await db.prepare('SELECT status, COUNT(*) AS n FROM receipts GROUP BY status').all<{ status: string; n: number }>();
  const tail = await db.prepare('SELECT id, ts FROM admin_audit ORDER BY id DESC LIMIT 1').first<{ id: number; ts: number }>();
  const [devices, identities, groups, expenses, webSessions, nativeSessions, expiredFlows, rateLimitRows, auditRows] = await Promise.all([
    count(db, 'SELECT COUNT(*) AS n FROM devices'),
    count(db, 'SELECT COUNT(*) AS n FROM web_identities WHERE disabled_at IS NULL'),
    count(db, 'SELECT COUNT(*) AS n FROM groups'),
    count(db, 'SELECT COUNT(*) AS n FROM expenses WHERE deleted_at IS NULL'),
    count(db, 'SELECT COUNT(*) AS n FROM web_sessions WHERE revoked_at IS NULL AND expires_at > ?1 AND absolute_expires_at > ?1', now),
    count(db, 'SELECT COUNT(*) AS n FROM native_sessions WHERE revoked_at IS NULL AND idle_expires_at > ?1', now),
    count(db, 'SELECT COUNT(*) AS n FROM auth_flows WHERE expires_at < ?1', now),
    count(db, 'SELECT COUNT(*) AS n FROM rate_limits'),
    count(db, 'SELECT COUNT(*) AS n FROM admin_audit'),
  ]);
  return {
    environment: adminEnvName(env),
    generatedAt: now,
    database: { ok: true, pingMs: dbPingMs },
    totals: { devices, webIdentities: identities, groups, expenses },
    sessions: { webActive: webSessions, nativeActive: nativeSessions },
    receipts: Object.fromEntries(receipts.results.map((r) => [r.status, r.n])),
    cleanup: { expiredAuthFlows: expiredFlows, rateLimitRows },
    adminAudit: { rows: auditRows, lastId: tail?.id ?? null, lastAt: tail?.ts ?? null },
  };
}
