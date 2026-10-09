import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';

describe('GET /join/:token', () => {
  it('serves a page that hands the token to the app, uncached and unindexed', async () => {
    const r = await SELF.fetch(`https://api.test/join/${TOKEN}`);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('text/html');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('referrer-policy')).toBe('no-referrer');
    const html = await r.text();
    expect(html).toContain(`trekcents://join/${TOKEN}`);
    expect(html).toContain(`intent://join/${TOKEN}#Intent;scheme=trekcents;package=com.trekcents.app;end`);
    expect(html).toContain(`https://api.test/join/${TOKEN}`);
  });

  it('refuses anything that is not a token, so nothing else reaches the page', async () => {
    for (const bad of ['short', `${TOKEN}x`, '%3Cscript%3E'.padEnd(22, 'a')]) {
      expect((await SELF.fetch(`https://api.test/join/${bad}`)).status).toBe(404);
    }
    expect((await SELF.fetch(`https://api.test/join/${TOKEN}`, { method: 'POST' })).status).toBe(404);
  });
});
