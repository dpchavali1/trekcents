import { SELF, env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { configResponse, featuresOff, minAppVersion } from '../src/config';

describe('GET /v1/config', () => {
  it('is public, short-cached, and switches nothing off by default', async () => {
    // The web's /api mount keeps its blanket no-store; the native path may be cached briefly.
    for (const [path, cache] of [['/v1/config', 'public, max-age=300'], ['/api/v1/config', 'private, no-store']]) {
      const r = await SELF.fetch(`https://api.test${path}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('cache-control')).toBe(cache);
      expect(await r.json()).toEqual({ data: { featuresOff: [], environment: 'test', minAppVersion: null } });
    }
  });

  it('serves the minimum app version only when it is well formed', () => {
    expect(minAppVersion({})).toBeNull();
    expect(minAppVersion({ MIN_APP_VERSION: '' })).toBeNull();
    expect(minAppVersion({ MIN_APP_VERSION: ' 1.2.0 ' })).toBe('1.2.0');
    expect(minAppVersion({ MIN_APP_VERSION: '2' })).toBe('2');
    for (const bad of ['latest', '1.2.3.4', 'v1.2.0', '1.x', '-1.0.0']) expect(minAppVersion({ MIN_APP_VERSION: bad })).toBeNull();
    const body = (configResponse({ ...env, MIN_APP_VERSION: '1.4.0' }).json() as Promise<{ data: { minAppVersion: string } }>);
    return expect(body.then((b) => b.data.minAppVersion)).resolves.toBe('1.4.0');
  });

  it('parses the kill list: trims, drops junk and duplicates', () => {
    expect(featuresOff({ FEATURES_OFF: ' advancedSplits, multiplePayers,,advancedSplits, bad name, <x> ' })).toEqual(['advancedSplits', 'multiplePayers']);
    expect(featuresOff({})).toEqual([]);
  });
});
