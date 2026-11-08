import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { cleanupExpiredAuth } from '../src/cleanup';

describe('cleanupExpiredAuth', () => {
  it('removes rows expired beyond the grace period and keeps live ones', async () => {
    const now = Date.now();
    const old = now - 3 * 24 * 60 * 60 * 1000;
    await env.DB.prepare('INSERT INTO link_codes (code_hash, uid, created_at, expires_at) VALUES (?, ?, ?, ?), (?, ?, ?, ?)')
      .bind('cleanup-old', 'u', old, old, 'cleanup-live', 'u', now, now + 60_000).run();
    await env.DB.prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1), (?, ?, 1)')
      .bind('cleanup-old-rl', old, 'cleanup-live-rl', now).run();
    const r = await cleanupExpiredAuth(env.DB, now);
    expect(r.linkCodes).toBeGreaterThanOrEqual(1);
    expect(r.rateLimits).toBeGreaterThanOrEqual(1);
    const left = await env.DB.prepare("SELECT code_hash FROM link_codes WHERE code_hash LIKE 'cleanup-%'").all<{ code_hash: string }>();
    expect(left.results.map((x) => x.code_hash)).toEqual(['cleanup-live']);
    const rl = await env.DB.prepare("SELECT key FROM rate_limits WHERE key LIKE 'cleanup-%'").all<{ key: string }>();
    expect(rl.results.map((x) => x.key)).toEqual(['cleanup-live-rl']);
  });

  // Inventory gap G2: the policy deletes tokens unused for 90 days, but the prune only ran when someone registered.
  it('deletes push tokens not refreshed for 90 days, with no registration needed', async () => {
    const now = Date.now();
    const day = 24 * 60 * 60 * 1000;
    await env.DB.prepare('INSERT INTO push_tokens (token, uid, updated_at) VALUES (?, ?, ?), (?, ?, ?)')
      .bind('cleanup-stale-push', 'u', now - 91 * day, 'cleanup-live-push', 'u', now - 89 * day).run();
    const r = await cleanupExpiredAuth(env.DB, now);
    expect(r.pushTokens).toBeGreaterThanOrEqual(1);
    const left = await env.DB.prepare("SELECT token FROM push_tokens WHERE token LIKE 'cleanup-%'").all<{ token: string }>();
    expect(left.results.map((x) => x.token)).toEqual(['cleanup-live-push']);
  });
});
