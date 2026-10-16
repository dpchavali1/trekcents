import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { featuresOff } from '../src/config';

describe('GET /v1/config', () => {
  it('is public, short-cached, and switches nothing off by default', async () => {
    // The web's /api mount keeps its blanket no-store; the native path may be cached briefly.
    for (const [path, cache] of [['/v1/config', 'public, max-age=300'], ['/api/v1/config', 'private, no-store']]) {
      const r = await SELF.fetch(`https://api.test${path}`);
      expect(r.status).toBe(200);
      expect(r.headers.get('cache-control')).toBe(cache);
      expect(await r.json()).toEqual({ data: { featuresOff: [], environment: 'test' } });
    }
  });

  it('parses the kill list: trims, drops junk and duplicates', () => {
    expect(featuresOff({ FEATURES_OFF: ' advancedSplits, multiplePayers,,advancedSplits, bad name, <x> ' })).toEqual(['advancedSplits', 'multiplePayers']);
    expect(featuresOff({})).toEqual([]);
  });
});
