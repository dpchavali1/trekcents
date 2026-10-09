import { commandError } from './errors';

// Fixed-window counter in D1. One statement, so concurrent requests can't both slip under the limit.
export async function rateLimit(db: D1Database, key: string, limit: number, windowMs: number, now: number): Promise<void> {
  const row = await db.prepare(
    `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN ?2 - window_start >= ?3 THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END
     RETURNING count`,
  ).bind(key, now, windowMs).first<{ count: number }>();
  if ((row?.count ?? 0) > limit) throw commandError('resource-exhausted', 'RATE_LIMITED', 'Too many requests. Try again later.');
}
