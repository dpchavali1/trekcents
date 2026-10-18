import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { cleanupExpiredAuth } from '../src/cleanup';

describe('S11: auth flow cleanup', () => {
  it('cleanup drops long-expired flows but keeps in-flight and recently expired ones', async () => {
    const now = Date.now();
    const ins = (id: string, exp: number) => env.DB.prepare("INSERT INTO auth_flows (flow_id_hash, kind, state, nonce, pkce_verifier, return_to, mock_email, expires_at) VALUES (?, 'legacy', 's', 'n', 'v', '/', NULL, ?)").bind(id, exp).run();
    await ins('s11-old', now - 2 * 3_600_000);
    await ins('s11-recent', now - 5 * 60_000);
    await ins('s11-live', now + 5 * 60_000);
    await cleanupExpiredAuth(env.DB, now);
    const left = await env.DB.prepare("SELECT flow_id_hash h FROM auth_flows WHERE flow_id_hash LIKE 's11-%' ORDER BY h").all<{ h: string }>();
    expect(left.results.map((r) => r.h)).toEqual(['s11-live', 's11-recent']);
  });
});
