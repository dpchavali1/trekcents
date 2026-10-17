// Account-wide profile name, and every member learning who the owner is.
import { SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

let n = Math.floor(Math.random() * 1e7);
const next = () => ++n;
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
interface Res { status: number; data?: any; code?: string }
async function call(u: User, name: string, body: unknown): Promise<Res> {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, {
    method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body),
  });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
}
const op = () => `op-${next()}`;
let gid = 0;

describe('profile name', () => {
  it('is empty at first, saved trimmed, replaced, and cleared by an empty name', async () => {
    const u = await user();
    expect((await call(u, 'v2GetProfile', {})).data).toEqual({ displayName: null });
    expect((await call(u, 'v2SetProfile', { displayName: '  Asha  ' })).data).toEqual({ displayName: 'Asha' });
    expect((await call(u, 'v2SetProfile', { displayName: 'Asha K' })).status).toBe(200);
    expect((await call(u, 'v2GetProfile', {})).data).toEqual({ displayName: 'Asha K' });
    expect((await call(u, 'v2SetProfile', { displayName: '' })).data).toEqual({ displayName: null });
    expect((await call(u, 'v2GetProfile', {})).data).toEqual({ displayName: null });
  });
  it('is private to the account and rejects bad input', async () => {
    const a = await user(); const b = await user();
    await call(a, 'v2SetProfile', { displayName: 'Asha' });
    expect((await call(b, 'v2GetProfile', {})).data).toEqual({ displayName: null });
    expect((await call(a, 'v2SetProfile', { displayName: 'x'.repeat(200) })).status).toBe(400);
    expect((await call(a, 'v2SetProfile', { displayName: 5 })).status).toBe(400);
  });
});

describe('owner visibility', () => {
  it('a non-owner member sees which person is the owner', async () => {
    const alice = await user(); const g = `own-${next()}`;
    await call(alice, 'v2CreateGroup', {
      operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
      participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }], creatorParticipantId: 'pA',
    });
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g })).data;
    const bob = await user();
    await call(bob, 'v2RedeemInvite', { token: inv.token });
    const m = (await call(bob, 'v2ListMembers', { groupId: g })).data;
    expect(m.ownerParticipantIds).toEqual(['pA']);
    expect(m.members).toHaveLength(1); // still only their own row
  });
});
