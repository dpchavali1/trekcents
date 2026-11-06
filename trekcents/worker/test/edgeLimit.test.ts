import { SELF, createExecutionContext, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { overEdgeLimit } from '../src/edgeLimit';
import worker from '../src/index';

const fakeLimiter = (results: boolean[] | Error): RateLimit => ({
  limit: async () => {
    if (results instanceof Error) throw results;
    return { success: results.shift() ?? true };
  },
});
const fromIp = (ip?: string) => new Request('https://api.test/v1/config', { headers: ip ? { 'CF-Connecting-IP': ip } : {} });

describe('edge rate limit', () => {
  it('limits by client IP, and lets requests through without an IP, without a binding, or when the binding fails', async () => {
    const keys: string[] = [];
    const limiter: RateLimit = { limit: async ({ key }) => (keys.push(key), { success: false }) };
    expect(await overEdgeLimit({ ...env, EDGE_LIMIT: limiter }, fromIp('203.0.113.9'))).toBe(true);
    expect(keys).toEqual(['203.0.113.9']);
    expect(await overEdgeLimit({ ...env, EDGE_LIMIT: fakeLimiter([true]) }, fromIp('203.0.113.9'))).toBe(false);
    expect(await overEdgeLimit({ ...env, EDGE_LIMIT: fakeLimiter([false]) }, fromIp())).toBe(false);
    expect(await overEdgeLimit({ ...env, EDGE_LIMIT: undefined }, fromIp('203.0.113.9'))).toBe(false);
    expect(await overEdgeLimit({ ...env, EDGE_LIMIT: fakeLimiter(new Error('down')) }, fromIp('203.0.113.9'))).toBe(false);
  });

  it('answers 429 RATE_LIMITED before routing, keeping the /api headers', async () => {
    for (const [path, cache] of [['/v1/config', null], ['/api/v1/config', 'private, no-store']] as const) {
      const r = await worker.fetch!(
        new Request(`https://api.test${path}`, { headers: { 'CF-Connecting-IP': '203.0.113.9' } }) as Request<unknown, IncomingRequestCfProperties>,
        { ...env, EDGE_LIMIT: fakeLimiter([false]) },
        createExecutionContext(),
      );
      expect(r.status).toBe(429);
      expect(await r.json()).toMatchObject({ error: { status: 'resource-exhausted' } });
      if (cache) expect(r.headers.get('cache-control')).toBe(cache);
    }
  });

  it('is bound in the test worker and does not limit ordinary traffic', async () => {
    expect(env.EDGE_LIMIT).toBeDefined();
    const r = await SELF.fetch('https://api.test/v1/config', { headers: { 'CF-Connecting-IP': '198.51.100.7' } });
    expect(r.status).toBe(200);
  });
});
