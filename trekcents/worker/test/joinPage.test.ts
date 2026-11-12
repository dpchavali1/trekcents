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

describe('the /join page brand (design review DR-5)', () => {
  it('uses the MoniSplit blue for actions, the mark and a favicon, with only data: images allowed', async () => {
    const r = await SELF.fetch(`https://api.test/join/${TOKEN}`);
    expect(r.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:");
    const html = await r.text();
    expect(html).toContain('<title>Join a group on MoniSplit</title>');
    expect(html).toContain('--accent: #1330D4');
    expect(html).not.toContain('#1f6f5c'); // the old green action colour
    expect(html).toContain('rel="icon" type="image/svg+xml"');
    expect(html).toContain('<span>MoniSplit</span>');
  });
});

describe('POST /v1/invites/name (signed out)', () => {
  let n = Math.floor(Math.random() * 1e7);
  const ipOf = () => `10.77.${(++n >> 8) & 255}.${n & 255}`;
  async function owner() {
    const ip = ipOf();
    const d = ((await (await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' })).json()) as any).data;
    const call = async (name: string, body: unknown) => ((await (await SELF.fetch(`https://api.test/v1/call/${name}`, {
      method: 'POST', headers: { Authorization: `Bearer ${d.accessToken}`, 'CF-Connecting-IP': ip }, body: JSON.stringify(body),
    })).json()) as any).data;
    return { call };
  }
  const nameOf = (token: string, prefix = '', ip = ipOf()) =>
    SELF.fetch(`https://api.test${prefix}/v1/invites/name`, { method: 'POST', headers: { 'CF-Connecting-IP': ip, 'content-type': 'application/json' }, body: JSON.stringify({ token }) });

  it("returns only the group's name, without signing in, uncached; a revoked or unknown link looks the same", async () => {
    const alice = await owner(); const g = `nm-${++n}`;
    await alice.call('v2CreateGroup', { operationId: `op-${++n}`, groupId: g, name: 'Flat 4B', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
      participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }], creatorParticipantId: 'pA' });
    const inv = await alice.call('v2CreateInvite', { groupId: g });
    const r = await nameOf(inv.token);
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toEqual({ data: { groupName: 'Flat 4B' } }); // no inviter, people count, role or expiry
    expect(await (await nameOf(inv.token, '/api')).json()).toEqual({ data: { groupName: 'Flat 4B' } }); // the web mount

    await alice.call('v2RevokeInvite', { groupId: g, inviteId: inv.inviteId });
    const responses = [await nameOf(inv.token), await nameOf(TOKEN), await nameOf('short')];
    for (const res of responses) expect(res.status).toBe(404);
    const bodies = await Promise.all(responses.map((x) => x.json()));
    expect(bodies[0]).toEqual(bodies[1]);
    expect(bodies[1]).toEqual(bodies[2]);
    expect(JSON.stringify(bodies[0])).not.toContain('Flat 4B');
  });

  it('is rate limited per address', async () => {
    let last = 0;
    for (let i = 0; i < 61; i++) last = (await nameOf(TOKEN, '', '10.78.0.1')).status;
    expect(last).toBe(429);
  });
});
