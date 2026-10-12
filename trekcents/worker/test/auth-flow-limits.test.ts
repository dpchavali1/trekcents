import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { cleanupExpiredAuth } from '../src/cleanup';
import { GOOGLE_START_GLOBAL_LIMIT, GOOGLE_START_IP_LIMIT, startGoogle } from '../src/webauth/google';

const URL_ = new URL('https://app.test/api/v1/auth/google/start');
const mockEnv = { ...env, WEB_AUTH_MODE: 'mock' } as typeof env;
const count = async () => (await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_flows').first<{ n: number }>())!.n;

describe('S11: public Google flow starts are bounded', () => {
  it('stops one IP after its limit instead of inserting 65 flows', async () => {
    const now = Date.now(), before = await count();
    let ok = 0, limited = 0;
    for (let i = 0; i < 65; i++) {
      try { await startGoogle(mockEnv, URL_, now, '203.0.113.7'); ok++; }
      catch (e: any) { if (e?.code === 'RATE_LIMITED' || /Too many/.test(String(e?.message))) limited++; else throw e; }
    }
    expect(ok).toBe(GOOGLE_START_IP_LIMIT);
    expect(limited).toBe(65 - GOOGLE_START_IP_LIMIT);
    expect((await count()) - before).toBe(GOOGLE_START_IP_LIMIT);
    await startGoogle(mockEnv, URL_, now, '203.0.113.8'); // other clients are unaffected
    await env.DB.prepare("DELETE FROM rate_limits WHERE key LIKE 'google-start-ip:203.0.113.%'").run();
  });

  it('caps overall capacity across many IPs', async () => {
    const now = Date.now() + 2 * 3_600_000; // fresh window
    await env.DB.prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count')
      .bind('google-start-all', now, GOOGLE_START_GLOBAL_LIMIT).run();
    await expect(startGoogle(mockEnv, URL_, now, '198.51.100.1')).rejects.toMatchObject({ message: expect.stringMatching(/Too many/) });
    await env.DB.prepare("DELETE FROM rate_limits WHERE key IN ('google-start-all')").run(); // storage is shared across test files
  });

  it('cleanup drops long-expired flows but keeps in-flight and recently expired ones', async () => {
    const now = Date.now();
    const ins = (id: string, exp: number) => env.DB.prepare("INSERT INTO auth_flows (flow_id_hash, kind, state, nonce, pkce_verifier, return_to, mock_email, expires_at) VALUES (?, 'google', 's', 'n', 'v', '/', NULL, ?)").bind(id, exp).run();
    await ins('s11-old', now - 2 * 3_600_000);
    await ins('s11-recent', now - 5 * 60_000);
    await ins('s11-live', now + 5 * 60_000);
    await cleanupExpiredAuth(env.DB, now);
    const left = await env.DB.prepare("SELECT flow_id_hash h FROM auth_flows WHERE flow_id_hash LIKE 's11-%' ORDER BY h").all<{ h: string }>();
    expect(left.results.map((r) => r.h)).toEqual(['s11-live', 's11-recent']);
  });
});
