// AUDIT regression (uncommitted): authorization of revoked members and cross-group ids.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createGuestLink, guestPage } from '../src/guestLinks';

let n = Math.floor(Math.random() * 1e7);
const next = () => ++n;
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined };
}
const op = () => `op-${next()}`;
const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB'],
  originalCurrencyCode: 'INR', originalAmountMinor: 30000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
  rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 30000, categoryId: 'food', categorySource: 'AUTO', ...more,
});
async function group(owner: User) {
  const g = `aud-${next()}`;
  expect((await call(owner, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA' })).status).toBe(200);
  return g;
}
async function editor(owner: User, g: string) {
  const u = await user();
  const inv = await call(owner, 'v2CreateInvite', { groupId: g, role: 'editor' });
  expect((await call(u, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
  return u;
}

describe('audit: revoked members and cross-group ids', () => {
  it('a revoked member cannot write, replay an old operation, upload a receipt, or read the feed', async () => {
    const alice = await user(); const g = await group(alice); const bob = await editor(alice, g);
    const opId = op();
    const first = await call(bob, 'v2CreateExpense', { operationId: opId, groupId: g, expense: exp('b1') });
    expect(first.status).toBe(200);
    expect((await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid })).status).toBe(200);
    expect((await call(bob, 'v2CreateExpense', { operationId: opId, groupId: g, expense: exp('b1') })).code).toBe('ACCESS_REVOKED'); // replay
    expect((await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('b2') })).code).toBe('ACCESS_REVOKED');
    expect((await call(bob, 'v2UpdateExpense', { operationId: op(), groupId: g, expectedRevision: 1, expense: exp('b1', { description: 'x' }) })).code).toBe('ACCESS_REVOKED');
    expect((await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'b1', expectedRevision: 1 })).code).toBe('ACCESS_REVOKED');
    const feed = await SELF.fetch(`https://api.test/v1/groups/${g}/changes?since=0`, { headers: { Authorization: `Bearer ${bob.token}`, 'CF-Connecting-IP': bob.ip } });
    expect(feed.status).toBe(403);
  });

  it('a member of group 1 cannot touch group 2 expenses by id or read its receipts', async () => {
    const alice = await user(); const g1 = await group(alice); const g2 = await group(alice); const bob = await editor(alice, g1);
    expect((await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g2, expense: exp('x1') })).status).toBe(200);
    expect((await call(bob, 'v2UpdateExpense', { operationId: op(), groupId: g1, expectedRevision: 1, expense: exp('x1', { description: 'hijack' }) })).status).not.toBe(200);
    expect((await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g1, expenseId: 'x1', expectedRevision: 1 })).status).not.toBe(200);
    expect((await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g2, expenseId: 'x1', expectedRevision: 1 })).code).toBe('ACCESS_DENIED');
    const r = await SELF.fetch(`https://api.test/v1/groups/${g2}/receipts/anything`, { headers: { Authorization: `Bearer ${bob.token}`, 'CF-Connecting-IP': bob.ip } });
    expect(r.status).toBe(403);
    const row = await env.DB.prepare('SELECT deleted_at, revision FROM expenses WHERE group_id = ? AND expense_id = ?').bind(g2, 'x1').first<any>();
    expect(row).toMatchObject({ deleted_at: null, revision: 1 });
  });

  it('one expense id sent under two operation ids yields one entry', async () => {
    const alice = await user(); const g = await group(alice);
    const a = await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('d1') });
    const b = await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('d1') });
    expect([a.status, b.code]).toEqual([200, 'CONFLICT']);
    expect((await env.DB.prepare('SELECT COUNT(*) AS c FROM expenses WHERE group_id = ?').bind(g).first<any>()).c).toBe(1);
  });

  it('guest links made by a member stop working when that member is removed', async () => {
    const on = { ...env, FEATURES_ON: 'guestLinks' };
    const alice = await user(); const g = await group(alice); const bob = await editor(alice, g);
    // Made as the owner, then attributed to Bob: editors made links before the owner-only rule (11-12).
    const link = await createGuestLink(on, alice.uid, { groupId: g }, 1_800_000_000_000);
    await env.DB.prepare('UPDATE guest_links SET created_by = ? WHERE link_id = ?').bind(bob.uid, link.linkId).run();
    expect((await guestPage(on, link.token, 1_800_000_001_000, '198.51.100.9')).status).toBe(200);
    expect((await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid })).status).toBe(200);
    expect((await guestPage(on, link.token, 1_800_000_002_000, '198.51.100.9')).status).toBe(404); // fails today if the link outlives its creator
  });
});
