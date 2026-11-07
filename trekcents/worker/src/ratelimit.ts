import { commandError } from './errors';

// Fixed-window counter in D1. One statement, so concurrent requests can't both slip under the limit. Attempts already
// over the limit aren't counted (the count stops at limit + 1), so the stored count says how far over a key went, not
// how long a refused client kept knocking.
export async function rateLimit(db: D1Database, key: string, limit: number, windowMs: number, now: number): Promise<void> {
  const row = await db.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN ?2 - window_start >= ?3 THEN 1 WHEN count > ?4 THEN count ELSE count + 1 END,
       window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END
     RETURNING count`,
  ).bind(key, now, windowMs, limit).first<{ count: number }>();
  if ((row?.count ?? 0) > limit) throw commandError('resource-exhausted', 'RATE_LIMITED', 'Too many requests. Try again later.');
}

// Refreshes are limited per credential (device uid or native session), so one stuck client only locks itself out. The
// per-IP ceiling is for abuse only and sits far higher: carrier NAT (CGNAT) puts many unrelated phones behind one IP.
// The IP check runs before anything else; the credential's bucket is charged only once its secret has been verified,
// since device uids are visible to fellow group members and must not let them lock a device out.
export const REFRESH_PER_CREDENTIAL = 120;
export const REFRESH_PER_IP = 3000;
export const refreshIpLimit = (db: D1Database, ip: string, now: number) => rateLimit(db, `refresh:${ip}`, REFRESH_PER_IP, 3600_000, now);
export const refreshCredentialLimit = (db: D1Database, credential: string, now: number) =>
  rateLimit(db, `refresh-cred:${credential}`, REFRESH_PER_CREDENTIAL, 3600_000, now);
