// Guest balance links: owner/editor create, a public read-only page serves balances, revoke/expiry/flag turn it off.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createExpense } from '../src/expenses';
import { repaymentFields } from '../../src/domain/repayment';
import { createGuestLink, guestPage, listGuestLinks, revokeGuestLink } from '../src/guestLinks';

let n = Math.floor(Math.random() * 1e7);
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(++n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const json = (await r.json()) as any;
  return { status: r.status, data: json.data, code: json.error?.details?.code as string | undefined };
}
const op = () => `op-${++n}`;
const page = (token: string) => SELF.fetch(`https://api.test/g/${token}`, { headers: { 'CF-Connecting-IP': `192.0.2.${(++n % 250) + 1}` } });

const on = { ...env, FEATURES_ON: 'guestLinks' };
const NOW = 1_800_000_000_000;
async function trip() {
  const alice = await user(); const g = `gl-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'Goa <b>trip</b>', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bo & Co' }], creatorParticipantId: 'pA' });
  await createExpense(on, alice.uid, { operationId: op(), groupId: g,
    expense: { expenseId: 'r1', ...repaymentFields({ from: 'pB', to: 'pA', amountMinor: 4250, currencyCode: 'INR', date: '2026-11-02', note: 'Repayment', now: 5 }) } }, 30);
  return { alice, g };
}

describe('guest links', () => {
  it('are off unless the flag names guestLinks', async () => {
    const { alice, g } = await trip();
    expect((await call(alice, 'v2CreateGuestLink', { groupId: g })).code).toBe('INVALID_ARGUMENT');
    expect((await page('AbCdEfGhIjKlMnOpQrStUv')).status).toBe(404);
  });

  it('serve balances only, escaped, uncached and unindexed, and never show the expense or the token store', async () => {
    const { alice, g } = await trip();
    const link = await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const stored = await env.DB.prepare('SELECT token_hash FROM guest_links WHERE link_id = ?').bind(link.linkId).first<{ token_hash: string }>();
    expect(stored!.token_hash).not.toContain(link.token);
    const r = await guestPage(on, link.token, NOW + 1000, '198.51.100.1');
    expect(r.status).toBe(200);
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-robots-tag')).toBe('noindex');
    expect(r.headers.get('content-security-policy')).not.toContain('script');
    const html = await r.text();
    expect(html).toContain('Goa &lt;b&gt;trip&lt;/b&gt;');
    expect(html).not.toContain('<b>trip</b>');
    expect(html).toContain('Bo &amp; Co');
    expect(html).toContain('42.50');
    expect(html).not.toContain('Repayment');
  });

  it('look the same as "not found" when unknown, malformed, expired or revoked', async () => {
    const { alice, g } = await trip();
    const link = await createGuestLink(on, alice.uid, { groupId: g, ttlDays: 1 }, NOW);
    const status = async (t: string, at: number) => (await guestPage(on, t, at, '198.51.100.2')).status;
    expect(await status(link.token, NOW + 1000)).toBe(200);
    expect(await status(link.token, NOW + 2 * 86_400_000)).toBe(404);
    expect(await status('AbCdEfGhIjKlMnOpQrStUv', NOW)).toBe(404);
    expect(await status('short', NOW)).toBe(404);
    const second = await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    expect(await status(second.token, NOW + 1000)).toBe(200);
    await revokeGuestLink(on, alice.uid, { groupId: g, linkId: second.linkId }, NOW + 2000);
    expect(await status(second.token, NOW + 3000)).toBe(404);
    await revokeGuestLink(on, alice.uid, { groupId: g, linkId: second.linkId }, NOW + 4000); // idempotent
  });

  it('list without tokens, cap the active links, and refuse a non-member', async () => {
    const { alice, g } = await trip();
    for (let i = 0; i < 5; i++) await createGuestLink(on, alice.uid, { groupId: g }, NOW);
    const listed = await listGuestLinks(on, alice.uid, { groupId: g }, NOW);
    expect(listed).toHaveLength(5);
    expect(JSON.stringify(listed)).not.toMatch(/token/i);
    await expect(createGuestLink(on, alice.uid, { groupId: g }, NOW)).rejects.toBeTruthy();
    const stranger = await user();
    await expect(createGuestLink(on, stranger.uid, { groupId: g }, NOW)).rejects.toBeTruthy();
  });

  it('rate limit the public page per address', async () => {
    const r = await guestPage(on, 'AbCdEfGhIjKlMnOpQrStUv', NOW, '203.0.113.9');
    expect(r.status).toBe(404);
    let last = 404;
    for (let i = 0; i < 125; i++) last = (await guestPage(on, 'AbCdEfGhIjKlMnOpQrStUv', NOW, '203.0.113.9')).status;
    expect(last).toBe(429);
  });
});
