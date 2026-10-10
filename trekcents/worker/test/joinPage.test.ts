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
    expect(html).toContain(`monisplit://join/${TOKEN}`);
    expect(html).toContain(`intent://join/${TOKEN}#Intent;scheme=monisplit;package=com.trekcents.app;end`);
    expect(html).toContain(`https://api.test/join/${TOKEN}`);
  });

  it('tells people who already use MoniSplit on a phone how to link it', async () => {
    const html = await (await SELF.fetch(`https://api.test/join/${TOKEN}`)).text();
    expect(html).toContain('Already use MoniSplit on your phone?');
    expect(html).toContain('Use MoniSplit on the web');
  });

  it('has no automatic redirect, and offers a browser link on the configured app origin', async () => {
    const html = await (await SELF.fetch(`https://api.test/join/${TOKEN}`)).text();
    expect(html).not.toContain('location.replace');
    expect(html).toContain('Open in MoniSplit app');
    expect(html).toContain(`href="https://monisplit.com/join/${TOKEN}?web=1">Open in browser`);
  });

  it('refuses anything that is not a token, so nothing else reaches the page', async () => {
    for (const bad of ['short', `${TOKEN}x`, '%3Cscript%3E'.padEnd(22, 'a')]) {
      expect((await SELF.fetch(`https://api.test/join/${bad}`)).status).toBe(404);
    }
    expect((await SELF.fetch(`https://api.test/join/${TOKEN}`, { method: 'POST' })).status).toBe(404);
  });
});

describe('joinPage with an app origin', () => {
  it('offers a user-initiated browser link on the app domain, and ignores a malformed origin', async () => {
    const { joinPage } = await import('../src/joinPage');
    const ok = await joinPage(TOKEN, 'api.test', 'https://app.example.com').text();
    expect(ok).toContain(`href="https://app.example.com/join/${TOKEN}?web=1">Open in browser`);
    for (const bad of ['http://app.example.com', 'https://app.example.com/"><script>', 'javascript:alert(1)']) {
      expect(await joinPage(TOKEN, 'api.test', bad).text()).not.toContain('Open in browser');
    }
  });
});
