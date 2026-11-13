// Settings > Notifications: per-account push choices (migration 0026). Endpoint validation, storage, and sendPush
// skipping a recipient who turned a topic off. FCM and Google OAuth are stubbed. Deletion: delete-account-privacy.test.ts.
import { env, SELF } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redeemInvite } from '../src/invites';
import { requestPushTopic } from '../src/membership';
import { sendPush } from '../src/push';
import { serviceAccount } from './fcm';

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
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined };
}
const tok = (s: string) => `${s}-`.padEnd(40, 'x');
const ALL_ON = { expenses: true, joined: true, requests: true, payments: true, renamed: true };

function stubFcm() {
  const sent: any[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    if (String(input).includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
    sent.push(JSON.parse(String(init?.body)).message);
    return Response.json({ name: 'ok' });
  });
  return sent;
}

afterEach(() => vi.restoreAllMocks());

describe('notification prefs endpoint', () => {
  it('defaults to all on and stores no row until something is off', async () => {
    const a = await user();
    expect((await call(a, 'v2GetNotificationPrefs', {})).data).toEqual({ prefs: ALL_ON });
    expect(await env.DB.prepare('SELECT 1 FROM notification_prefs WHERE uid = ?').bind(a.uid).first()).toBeNull();
  });

  it('sets only the named topics, and everything back on deletes the row', async () => {
    const a = await user();
    expect((await call(a, 'v2SetNotificationPrefs', { prefs: { expenses: false } })).data).toEqual({ prefs: { ...ALL_ON, expenses: false } });
    expect((await call(a, 'v2SetNotificationPrefs', { prefs: { renamed: false } })).data).toEqual({ prefs: { ...ALL_ON, expenses: false, renamed: false } });
    expect((await call(a, 'v2GetNotificationPrefs', {})).data.prefs).toEqual({ ...ALL_ON, expenses: false, renamed: false });
    await call(a, 'v2SetNotificationPrefs', { prefs: { expenses: true, renamed: true } });
    expect(await env.DB.prepare('SELECT 1 FROM notification_prefs WHERE uid = ?').bind(a.uid).first()).toBeNull();
    // One account's choice never touches another's.
    const b = await user();
    expect((await call(b, 'v2GetNotificationPrefs', {})).data.prefs).toEqual(ALL_ON);
  });

  it('rejects bad input', async () => {
    const a = await user();
    for (const body of [{}, { prefs: {} }, { prefs: { expenses: 'no' } }, { prefs: { nope: false } }, { prefs: [] }, { prefs: { expenses: false }, extra: 1 }, { prefs: null }]) {
      const r = await call(a, 'v2SetNotificationPrefs', body);
      expect(r.status, JSON.stringify(body)).toBe(400);
      expect(r.code).toBe('INVALID_ARGUMENT');
    }
    expect((await call(a, 'v2GetNotificationPrefs', {})).data.prefs).toEqual(ALL_ON);
  });

  it('needs a signed-in account', async () => {
    const r = await SELF.fetch('https://api.test/v1/call/v2GetNotificationPrefs', { method: 'POST', body: '{}' });
    expect(r.status).toBe(401);
  });

  it('is rate limited per account', async () => {
    const a = await user();
    // The hour's 120 changes already used.
    await env.DB.prepare('INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 120)').bind(`notificationPrefs:${a.uid}`, Date.now()).run();
    expect((await call(a, 'v2SetNotificationPrefs', { prefs: { joined: false } })).code).toBe('RATE_LIMITED');
    expect((await call(a, 'v2GetNotificationPrefs', {})).data.prefs).toEqual(ALL_ON);
  });
});

describe('sendPush honours the choices', () => {
  it('skips a recipient who turned the topic off, still sends to others and to untagged pushes', async () => {
    const a = await user(); const b = await user();
    await call(a, 'v2SetNotificationPrefs', { prefs: { expenses: false } });
    const ta = tok(`a${++n}`), tb = tok(`b${++n}`);
    const e = { ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() };
    const to = [{ token: ta, uid: a.uid }, { token: tb, uid: b.uid }];
    const sent = stubFcm();
    await sendPush(e, to, { body: 'x', kind: 'expense', topic: 'expenses' }, Date.now());
    expect(sent.map((m) => m.token)).toEqual([tb]);
    sent.length = 0;
    await sendPush(e, to, { body: 'x', kind: 'joined', topic: 'joined' }, Date.now());
    expect(sent.map((m) => m.token).sort()).toEqual([ta, tb].sort());
    sent.length = 0;
    await sendPush(e, to, { body: 'x', kind: 'removed' }, Date.now());
    expect(sent.map((m) => m.token).sort()).toEqual([ta, tb].sort());
  });

  it('a change waiting for your vote and its reminders are never muted; only results are', () => {
    expect(requestPushTopic('created')).toBeUndefined();
    expect(requestPushTopic('reminder')).toBeUndefined();
    for (const k of ['approved', 'rejected', 'expired', 'owner']) expect(requestPushTopic(k)).toBe('requests');
    expect(requestPushTopic('confirmedByOwner')).toBe('payments');
  });

  it('a muted join push is not sent through the real redeem path', async () => {
    const alice = await user(); const g = `np-${++n}`;
    await call(alice, 'v2CreateGroup', { operationId: `op-${++n}`, groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
      participants: [{ participantId: 'pA', displayName: 'A' }], creatorParticipantId: 'pA' });
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g })).data as { token: string };
    await call(alice, 'v2RegisterPushToken', { token: tok(`al${++n}`) });
    await call(alice, 'v2SetNotificationPrefs', { prefs: { joined: false } });
    const bob = await user();
    const sent = stubFcm();
    expect(await redeemInvite({ ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() }, bob.uid, { token: inv.token }, Date.now(), bob.ip)).toMatchObject({ alreadyMember: false });
    expect(sent).toHaveLength(0);
  });
});
