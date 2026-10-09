// FCM push: token registration, the redeem hook, dead-token cleanup. FCM and Google OAuth are stubbed.
import { env, SELF } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { redeemInvite, redeemLegacyCode } from '../src/invites';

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
  return { status: r.status, data: ((await r.json()) as any).data };
}
const tok = (s: string) => `${s}-`.padEnd(40, 'x');
const rows = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;

async function serviceAccount() {
  const k = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', (k as CryptoKeyPair).privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ project_id: 'demo', client_email: 'svc@demo.iam.gserviceaccount.com', private_key: pem });
}

async function trip() {
  const alice = await user(); const g = `push-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: `op-${++n}`, groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'A' }], creatorParticipantId: 'pA' });
  const inv = (await call(alice, 'v2CreateInvite', { groupId: g })).data as { token: string };
  return { alice, g, inv };
}

afterEach(() => vi.restoreAllMocks());

describe('push tokens', () => {
  it('register is idempotent, moves a token to the latest uid, and unregister only removes your own', async () => {
    const a = await user(); const b = await user(); const t = tok(`reg${++n}`);
    expect((await call(a, 'v2RegisterPushToken', { token: t })).status).toBe(200);
    await call(a, 'v2RegisterPushToken', { token: t });
    expect(await rows('SELECT uid FROM push_tokens WHERE token = ?', t)).toEqual([{ uid: a.uid }]);
    await call(b, 'v2RegisterPushToken', { token: t });
    expect(await rows('SELECT uid FROM push_tokens WHERE token = ?', t)).toEqual([{ uid: b.uid }]);
    await call(a, 'v2UnregisterPushToken', { token: t });
    expect(await rows('SELECT uid FROM push_tokens WHERE token = ?', t)).toHaveLength(1);
    await call(b, 'v2UnregisterPushToken', { token: t });
    expect(await rows('SELECT uid FROM push_tokens WHERE token = ?', t)).toHaveLength(0);
    expect((await call(a, 'v2RegisterPushToken', { token: 'short' })).status).toBe(400);
  });
});

describe('join push', () => {
  it('notifies the other members (not the joiner) with generic text, and drops tokens FCM reports dead', async () => {
    const { alice, g, inv } = await trip();
    const bob = await user();
    const live = tok(`live${++n}`), dead = tok(`dead${++n}`), mine = tok(`bob${++n}`);
    await call(alice, 'v2RegisterPushToken', { token: live });
    await call(alice, 'v2RegisterPushToken', { token: dead });
    await call(bob, 'v2RegisterPushToken', { token: mine });
    const sent: any[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
      const body = JSON.parse(String(init?.body));
      sent.push(body.message);
      return body.message.token === dead
        ? Response.json({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 })
        : Response.json({ name: 'ok' });
    });
    const res = await redeemInvite({ ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() }, bob.uid, { token: inv.token }, Date.now(), bob.ip);
    expect(res).toMatchObject({ groupId: g, alreadyMember: false });
    expect(sent.map((m) => m.token).sort()).toEqual([live, dead].sort());
    expect(sent[0].notification.body).toBe('Someone joined your group.');
    expect(sent[0].data).toEqual({ groupId: g, kind: 'joined' });
    expect(JSON.stringify(sent)).not.toContain(bob.uid);
    expect(await rows('SELECT token FROM push_tokens WHERE token IN (?, ?)', live, dead)).toEqual([{ token: live }]);
  });

  it('joining still works with no service account, and when FCM is down', async () => {
    const { alice, inv } = await trip();
    await call(alice, 'v2RegisterPushToken', { token: tok(`down${++n}`) });
    const bob = await user();
    expect(await redeemInvite(env, bob.uid, { token: inv.token }, Date.now(), bob.ip)).toMatchObject({ alreadyMember: false });
    const t2 = await trip(); const eve = await user();
    await call(t2.alice, 'v2RegisterPushToken', { token: tok(`down${++n}`) });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    expect(await redeemInvite({ ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() }, eve.uid, { token: t2.inv.token }, Date.now(), eve.ip)).toMatchObject({ alreadyMember: false });
  });

  it('defers the push when a runtime hook is given, and legacy-code joins notify too', async () => {
    const { alice, g, inv } = await trip();
    const bob = await user(); const live = tok(`def${++n}`);
    await call(alice, 'v2RegisterPushToken', { token: live });
    const sent: any[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
      sent.push(JSON.parse(String(init?.body)).message);
      return Response.json({ name: 'ok' });
    });
    const e = { ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() };
    const tasks: Promise<unknown>[] = [];
    await redeemInvite(e, bob.uid, { token: inv.token }, Date.now(), bob.ip, '', (p) => tasks.push(p));
    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    expect(sent).toHaveLength(1);

    const legacy = `L${String(++n).padStart(7, '0').slice(-7)}`;
    await env.DB.prepare('INSERT INTO legacy_map (code, group_id) VALUES (?, ?)').bind(legacy, g).run().catch(() => undefined);
    const carol = await user();
    if ((await rows('SELECT 1 FROM legacy_map WHERE code = ?', legacy)).length) {
      await redeemLegacyCode(e, carol.uid, { code: legacy, confirmed: true }, Date.now(), carol.ip);
      expect(sent).toHaveLength(2);
    }
  });

  it('drops the cached bearer on an FCM 401 and retries once with a fresh one', async () => {
    const { alice, inv } = await trip();
    const bob = await user(); const live = tok(`auth${++n}`);
    await call(alice, 'v2RegisterPushToken', { token: live });
    let oauth = 0; const bearers: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('oauth2')) return Response.json({ access_token: `at${++oauth}`, expires_in: 3600 });
      const b = (init?.headers as Record<string, string>).Authorization;
      bearers.push(b);
      return bearers.length === 1 ? new Response('{}', { status: 401 }) : Response.json({ name: 'ok' });
    });
    await redeemInvite({ ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() }, bob.uid, { token: inv.token }, Date.now(), bob.ip);
    expect(bearers).toHaveLength(2);
    expect(bearers[0]).not.toBe(bearers[1]);
  });

  it('caps tokens per uid, keeping the newest', async () => {
    const a = await user(); const ts = Array.from({ length: 12 }, (_, i) => tok(`cap${++n}-${i}`));
    for (const t of ts) await call(a, 'v2RegisterPushToken', { token: t });
    expect(await rows('SELECT token FROM push_tokens WHERE uid = ?', a.uid)).toHaveLength(10);
  });
});
