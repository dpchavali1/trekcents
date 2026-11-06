// iOS push via APNs: registration contract (platform/apnsEnv), dispatch by provider, dead tokens, env retry, JWT refresh.
// APNs and FCM are stubbed.
import { env, SELF } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetApnsJwt } from '../src/apns';
import { fromB64url } from '../src/crypto';
import { redeemInvite } from '../src/invites';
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
  return { status: r.status, data: ((await r.json()) as any).data };
}
const hex = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('');
const fcmTok = (s: string) => `${s}:`.padEnd(40, 'x');
const rows = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;

async function trip() {
  const alice = await user(); const g = `apns-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: `op-${++n}`, groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'A' }], creatorParticipantId: 'pA' });
  const inv = (await call(alice, 'v2CreateInvite', { groupId: g })).data as { token: string };
  return { alice, g, inv };
}

const keys = crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as Promise<CryptoKeyPair>;
async function apnsEnv(extra: Record<string, unknown> = {}) {
  const der = new Uint8Array(await crypto.subtle.exportKey('pkcs8', (await keys).privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
  return { ...env, APNS_KEY_P8: pem, APNS_KEY_ID: 'KEYID12345', APNS_TEAM_ID: 'LKBC2Y856Z', ...extra };
}

interface Sent { host: string; token: string; headers: Record<string, string>; body: any }
// Records APNs posts; `reply` picks the response per post. FCM posts are recorded separately.
function stub(reply: (s: Sent, i: number) => Response = () => new Response(null, { status: 200 })) {
  const apns: Sent[] = []; const fcm: any[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname.includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
    if (url.hostname.includes('fcm')) { fcm.push(JSON.parse(String(init?.body)).message); return Response.json({ name: 'ok' }); }
    const s = { host: url.hostname, token: url.pathname.split('/').pop()!, headers: init?.headers as Record<string, string>, body: JSON.parse(String(init?.body)) };
    apns.push(s);
    return reply(s, apns.length - 1);
  });
  return { apns, fcm };
}
const reason = (status: number, r: string) => Response.json({ reason: r }, { status });

afterEach(() => { vi.restoreAllMocks(); resetApnsJwt(); });

describe('push registration contract', () => {
  it('stores platform and APNs env; old shapes keep working', async () => {
    const a = await user();
    const ios = hex(), sandbox = hex(), legacy = hex(), android = fcmTok(`and${++n}`);
    expect((await call(a, 'v2RegisterPushToken', { token: ios, platform: 'apns', apnsEnv: 'production' })).status).toBe(200);
    expect((await call(a, 'v2RegisterPushToken', { token: sandbox, platform: 'apns', apnsEnv: 'sandbox' })).status).toBe(200);
    expect((await call(a, 'v2RegisterPushToken', { token: legacy })).status).toBe(200); // iOS build before this change
    expect((await call(a, 'v2RegisterPushToken', { token: android })).status).toBe(200); // Android build before this change
    const got = Object.fromEntries((await rows('SELECT token, platform, apns_env FROM push_tokens WHERE uid = ?', a.uid)).map((r) => [r.token, [r.platform, r.apns_env]]));
    expect(got).toEqual({ [ios]: ['apns', 'production'], [sandbox]: ['apns', 'sandbox'], [legacy]: ['apns', 'production'], [android]: ['fcm', null] });
  });

  it('rejects unknown platforms, unknown envs and non-hex APNs tokens', async () => {
    const a = await user();
    expect((await call(a, 'v2RegisterPushToken', { token: hex(), platform: 'web' })).status).toBe(400);
    expect((await call(a, 'v2RegisterPushToken', { token: hex(), platform: 'apns', apnsEnv: 'dev' })).status).toBe(400);
    expect((await call(a, 'v2RegisterPushToken', { token: fcmTok('nothex'), platform: 'apns' })).status).toBe(400);
  });
});

describe('APNs delivery', () => {
  it('sends iOS tokens to APNs and Android tokens to FCM, with a generic body and the same opaque ref', async () => {
    const { alice, g, inv } = await trip();
    const ios = hex(), android = fcmTok(`and${++n}`);
    await call(alice, 'v2RegisterPushToken', { token: ios, platform: 'apns', apnsEnv: 'sandbox' });
    await call(alice, 'v2RegisterPushToken', { token: android, platform: 'fcm' });
    const { apns, fcm } = stub();
    const bob = await user();
    await redeemInvite({ ...(await apnsEnv()), FCM_SERVICE_ACCOUNT: await serviceAccount() }, bob.uid, { token: inv.token }, Date.now(), bob.ip);
    expect(fcm.map((m) => m.token)).toEqual([android]);
    expect(apns).toHaveLength(1);
    const [s] = apns;
    expect(s.host).toBe('api.sandbox.push.apple.com');
    expect(s.token).toBe(ios);
    expect(s.headers).toMatchObject({ 'apns-topic': 'com.trekcents.app', 'apns-push-type': 'alert', 'apns-priority': '10' });
    expect(Number(s.headers['apns-expiration'])).toBeGreaterThan(Date.now() / 1000 + 86_000);
    // kind/ref under `body`: that is what expo-notifications exposes as content.data on iOS.
    expect(s.body).toEqual({ aps: { alert: { title: 'MoniSplit', body: 'Someone joined your group.' } }, body: { kind: 'joined', ref: expect.any(String) } });
    expect(JSON.stringify(s.body)).not.toContain(g);
    expect(JSON.stringify(s.body)).not.toContain(bob.uid);

    // The provider token is an ES256 JWT for our key and team, verifiable with the key's public half.
    const jwt = s.headers.authorization.replace(/^bearer /, '');
    const [h, p, sig] = jwt.split('.');
    expect(JSON.parse(new TextDecoder().decode(fromB64url(h)))).toEqual({ alg: 'ES256', kid: 'KEYID12345' });
    expect(JSON.parse(new TextDecoder().decode(fromB64url(p)))).toMatchObject({ iss: 'LKBC2Y856Z', iat: expect.any(Number) });
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, (await keys).publicKey, fromB64url(sig), new TextEncoder().encode(`${h}.${p}`))).toBe(true);
  });

  it('deletes tokens APNs reports unregistered', async () => {
    const { alice, inv } = await trip();
    const live = hex(), dead = hex();
    await call(alice, 'v2RegisterPushToken', { token: live, platform: 'apns', apnsEnv: 'production' });
    await call(alice, 'v2RegisterPushToken', { token: dead, platform: 'apns', apnsEnv: 'production' });
    const { apns } = stub((s) => (s.token === dead ? reason(410, 'Unregistered') : new Response(null, { status: 200 })));
    const bob = await user();
    await redeemInvite(await apnsEnv(), bob.uid, { token: inv.token }, Date.now(), bob.ip);
    expect(apns.every((s) => s.host === 'api.push.apple.com')).toBe(true);
    expect(await rows('SELECT token FROM push_tokens WHERE token IN (?, ?)', live, dead)).toEqual([{ token: live }]);
  });

  it('retries a wrong-environment token on the other host and remembers it; a token bad on both is deleted', async () => {
    const { alice, inv } = await trip();
    const sandboxTok = hex(), junk = hex();
    // Registered by an older build without apnsEnv, so stored as production, but really a sandbox (Xcode Run) token.
    await call(alice, 'v2RegisterPushToken', { token: sandboxTok });
    await call(alice, 'v2RegisterPushToken', { token: junk, platform: 'apns', apnsEnv: 'production' });
    const { apns } = stub((s) => (s.token === sandboxTok && s.host === 'api.sandbox.push.apple.com' ? new Response(null, { status: 200 }) : reason(400, 'BadDeviceToken')));
    const bob = await user();
    await redeemInvite(await apnsEnv(), bob.uid, { token: inv.token }, Date.now(), bob.ip);
    expect(apns.filter((s) => s.token === sandboxTok).map((s) => s.host)).toEqual(['api.push.apple.com', 'api.sandbox.push.apple.com']);
    expect(await rows('SELECT token, apns_env FROM push_tokens WHERE token IN (?, ?)', sandboxTok, junk)).toEqual([{ token: sandboxTok, apns_env: 'sandbox' }]);
  });

  it('re-signs the provider token once when APNs rejects it as expired', async () => {
    const { alice, inv } = await trip();
    const t = hex();
    await call(alice, 'v2RegisterPushToken', { token: t, platform: 'apns', apnsEnv: 'production' });
    const { apns } = stub((_s, i) => (i === 0 ? reason(403, 'ExpiredProviderToken') : new Response(null, { status: 200 })));
    const bob = await user();
    await redeemInvite(await apnsEnv(), bob.uid, { token: inv.token }, Date.now(), bob.ip);
    expect(apns).toHaveLength(2);
    expect(apns[0].headers.authorization).not.toBe(apns[1].headers.authorization);
    expect(await rows('SELECT token FROM push_tokens WHERE token = ?', t)).toHaveLength(1);
  });

  it('without APNs secrets, iOS tokens are skipped (kept) and Android pushes still go out', async () => {
    const { alice, inv } = await trip();
    const ios = hex(), android = fcmTok(`and${++n}`);
    await call(alice, 'v2RegisterPushToken', { token: ios, platform: 'apns', apnsEnv: 'production' });
    await call(alice, 'v2RegisterPushToken', { token: android });
    const { apns, fcm } = stub();
    const bob = await user();
    expect(await redeemInvite({ ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() }, bob.uid, { token: inv.token }, Date.now(), bob.ip)).toMatchObject({ alreadyMember: false });
    expect(apns).toHaveLength(0);
    expect(fcm.map((m) => m.token)).toEqual([android]);
    expect(await rows('SELECT token FROM push_tokens WHERE token = ?', ios)).toHaveLength(1);
  });

  it('a network failure to APNs never fails the join', async () => {
    const { alice, inv } = await trip();
    await call(alice, 'v2RegisterPushToken', { token: hex(), platform: 'apns', apnsEnv: 'production' });
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    const bob = await user();
    expect(await redeemInvite(await apnsEnv(), bob.uid, { token: inv.token }, Date.now(), bob.ip)).toMatchObject({ alreadyMember: false });
  });
});
