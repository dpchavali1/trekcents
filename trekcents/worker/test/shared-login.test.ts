// Identity isolation 2.1–2.2: one email address signs in to one account on the web and on phones. Phones signed in this
// way hold a native session (rotating refresh secret) instead of a device secret.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { outbox } from '../src/webauth/email';
import { cleanupExpiredAuth } from '../src/cleanup';

const ORIGIN = 'https://app.test';
let n = 0;
const next = () => ++n;
const ipOf = () => `100.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
const body = async (r: Response) => {
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined };
};
const nativePost = (path: string, b: unknown, ip: string, token?: string) => SELF.fetch(`https://api.test${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(b),
});
const lastCode = (email: string) => outbox.filter((m) => m.to === email.toLowerCase()).at(-1)!.code;

interface Phone { uid: string; sessionId: string; refreshToken: string; accessToken: string; ip: string }
async function phoneSignIn(email: string): Promise<Phone> {
  next(); const ip = ipOf();
  expect((await body(await nativePost('/v1/auth/email/start', { email }, ip))).data).toEqual({ sent: true });
  const r = await body(await nativePost('/v1/auth/email/verify', { email, code: lastCode(email) }, ip));
  expect(r.status).toBe(200);
  return { ...r.data, ip };
}
async function webSignIn(email: string) {
  next(); const ip = ipOf();
  const h = { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' };
  await SELF.fetch(`${ORIGIN}/api/v1/auth/email/start`, { method: 'POST', headers: h, body: JSON.stringify({ email }) });
  const res = await SELF.fetch(`${ORIGIN}/api/v1/auth/email/verify`, { method: 'POST', headers: h, body: JSON.stringify({ email, code: lastCode(email) }) });
  const d = ((await res.json()) as any).data;
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!.split(';')[0];
  const call = (name: string, b: unknown) => SELF.fetch(`${ORIGIN}/api/v1/call/${name}`, {
    method: 'POST', headers: { ...h, Cookie: cookie, 'X-TrekCents-CSRF': d.csrfToken, 'X-Expected-Account': d.uid }, body: JSON.stringify(b),
  });
  return { uid: d.uid as string, call };
}
const me = (p: { accessToken: string }) => SELF.fetch('https://api.test/v1/me', { headers: { Authorization: `Bearer ${p.accessToken}` } });
const myGroups = async (p: { accessToken: string }) => (await body(await SELF.fetch('https://api.test/v1/me/groups', { headers: { Authorization: `Bearer ${p.accessToken}` } }))).data;
const refresh = (p: Phone, refreshToken = p.refreshToken) => nativePost('/v1/auth/session/refresh', { sessionId: p.sessionId, refreshToken }, p.ip);
const group = (id: string) => ({
  operationId: `op-${next()}`, groupId: id, name: 'Shared login', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
  participants: [{ participantId: 'pA', displayName: 'Asha' }], creatorParticipantId: 'pA',
});

describe('2.2 one email login on web and phone', () => {
  it('an address signs in to the same account on the web and on a phone, which sees the web’s groups', async () => {
    const email = `shared${next()}@example.test`;
    const web = await webSignIn(email);
    const g = `g-shared-${n}`;
    expect((await web.call('v2CreateGroup', group(g))).status).toBe(200);
    const phone = await phoneSignIn(email);
    expect(phone.uid).toBe(web.uid);
    expect((await body(await me(phone))).data).toEqual({ uid: web.uid });
    expect(JSON.stringify(await myGroups(phone))).toContain(g);
  });

  it('a second phone gets its own session; the first stays signed in', async () => {
    const email = `two${next()}@example.test`;
    const a = await phoneSignIn(email); const b = await phoneSignIn(email);
    expect(b.uid).toBe(a.uid);
    expect(b.sessionId).not.toBe(a.sessionId);
    expect((await me(a)).status).toBe(200);
    expect((await me(b)).status).toBe(200);
  });

  it('a wrong code is refused with no session, and the phone surface sets no cookie', async () => {
    const email = `wrong${next()}@example.test`; const ip = ipOf();
    await nativePost('/v1/auth/email/start', { email }, ip);
    const bad = lastCode(email) === '000000' ? '111111' : '000000';
    const r = await nativePost('/v1/auth/email/verify', { email, code: bad }, ip);
    expect(r.status).toBe(401);
    const ok = await nativePost('/v1/auth/email/verify', { email, code: lastCode(email) }, ip);
    expect(ok.headers.getSetCookie()).toEqual([]);
  });
});

describe('2.1 native sessions', () => {
  it('refresh rotates the secret; the new access token works', async () => {
    const p = await phoneSignIn(`rot${next()}@example.test`);
    const r = await body(await refresh(p));
    expect(r.status).toBe(200);
    expect(r.data.refreshToken).not.toBe(p.refreshToken);
    expect(r.data.uid).toBe(p.uid);
    expect((await me(r.data)).status).toBe(200);
  });

  it('replaying a rotated refresh secret signs the session out', async () => {
    const p = await phoneSignIn(`replay${next()}@example.test`);
    const rotated = (await body(await refresh(p))).data;
    expect((await refresh(p)).status).toBe(401); // the old secret again: a copy
    expect((await me(rotated)).status).toBe(401);
    expect((await refresh(p, rotated.refreshToken)).status).toBe(401);
  });

  it('an unknown refresh secret is refused without ending the session', async () => {
    const p = await phoneSignIn(`guess${next()}@example.test`);
    expect((await refresh(p, 'not-the-secret')).status).toBe(401);
    expect((await refresh(p)).status).toBe(200);
  });

  it('sign out ends the session; its token and refresh secret stop working', async () => {
    const p = await phoneSignIn(`out${next()}@example.test`);
    expect((await nativePost('/v1/auth/session/logout', {}, p.ip, p.accessToken)).status).toBe(200);
    expect((await me(p)).status).toBe(401);
    expect((await refresh(p)).status).toBe(401);
  });

  it('an idle session expires', async () => {
    const p = await phoneSignIn(`idle${next()}@example.test`);
    await env.DB.prepare('UPDATE native_sessions SET idle_expires_at = ? WHERE session_id = ?').bind(Date.now() - 1, p.sessionId).run();
    expect((await me(p)).status).toBe(401);
    expect((await refresh(p)).status).toBe(401);
  });

  it('deleting the account ends its sessions', async () => {
    const p = await phoneSignIn(`del${next()}@example.test`);
    const del = await body(await nativePost('/v1/call/v2DeleteAccount', { confirm: true }, p.ip, p.accessToken));
    expect(del.data?.deleted).toBe(true);
    expect((await me(p)).status).toBe(401);
    expect(await env.DB.prepare('SELECT 1 FROM native_sessions WHERE uid = ?').bind(p.uid).first()).toBeNull();
  });

  it('recovering the account onto another phone ends its signed-in sessions', async () => {
    const email = `recov${next()}@example.test`;
    const p = await phoneSignIn(email);
    next(); const ip = ipOf();
    const h = { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' };
    await SELF.fetch(`${ORIGIN}/api/v1/auth/email/start`, { method: 'POST', headers: h, body: JSON.stringify({ email }) });
    const v = await SELF.fetch(`${ORIGIN}/api/v1/auth/email/verify`, { method: 'POST', headers: h, body: JSON.stringify({ email, code: lastCode(email) }) });
    const d = ((await v.json()) as any).data;
    const cookie = v.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!.split(';')[0];
    // An account with email sign-in gets no recovery code (2.7); model one whose remaining method is Google.
    await env.DB.prepare("UPDATE web_identities SET provider = 'google', provider_subject = 'g-' || identity_id WHERE uid = ?").bind(d.uid).run();
    const rc =await body(await SELF.fetch(`${ORIGIN}/api/v1/auth/recovery-code`, { method: 'POST', headers: { ...h, Cookie: cookie, 'X-TrekCents-CSRF': d.csrfToken, 'X-Expected-Account': d.uid }, body: '{}' }));
    const fresh = (await body(await nativePost('/v1/auth/register', {}, ip))).data;
    const rec = await body(await nativePost('/v1/call/v2RecoverAccount', { code: rc.data.code }, ip, fresh.accessToken));
    expect(rec.data?.uid).toBe(p.uid);
    expect((await me(p)).status).toBe(401);
  });

  it('the refresh secret is stored only as a digest', async () => {
    const p = await phoneSignIn(`digest${next()}@example.test`);
    const row = await env.DB.prepare('SELECT refresh_hash FROM native_sessions WHERE session_id = ?').bind(p.sessionId).first<{ refresh_hash: string }>();
    expect(row!.refresh_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.refresh_hash).not.toBe(p.refreshToken);
  });

  it('a token naming a session of another account is refused', async () => {
    const a = await phoneSignIn(`own-a${next()}@example.test`);
    const b = await phoneSignIn(`own-b${next()}@example.test`);
    await env.DB.prepare('UPDATE native_sessions SET uid = ? WHERE session_id = ?').bind(b.uid, a.sessionId).run();
    expect((await me(a)).status).toBe(401);
  });

  it('cleanup removes expired and long-revoked sessions only', async () => {
    const live = await phoneSignIn(`keep${next()}@example.test`);
    const old = await phoneSignIn(`old${next()}@example.test`);
    await env.DB.prepare('UPDATE native_sessions SET idle_expires_at = ? WHERE session_id = ?').bind(Date.now() - 3 * 86400_000, old.sessionId).run();
    await cleanupExpiredAuth(env.DB, Date.now());
    expect(await env.DB.prepare('SELECT 1 FROM native_sessions WHERE session_id = ?').bind(old.sessionId).first()).toBeNull();
    expect((await me(live)).status).toBe(200);
  });
});

describe('2.3 adding email sign-in to an existing account', () => {
  const register = async () => { next(); const ip = ipOf(); return { ...(await body(await nativePost('/v1/auth/register', {}, ip))).data, ip } as { uid: string; accessToken: string; ip: string }; };
  const call = (p: { accessToken: string; ip: string }, name: string, b: unknown) => nativePost(`/v1/call/${name}`, b, p.ip, p.accessToken).then(body);
  const enroll = async (p: { accessToken: string; ip: string }, email: string) => {
    expect((await call(p, 'v2StartEmailEnroll', { email })).data).toEqual({ sent: true });
    return call(p, 'v2VerifyEmailEnroll', { email, code: lastCode(email) });
  };

  it('a phone’s device-only account adds email, then that address signs in to it on the web and on another phone', async () => {
    const phone = await register();
    const g = `g-enroll-${n}`;
    expect((await call(phone, 'v2CreateGroup', group(g))).status).toBe(200);
    const email = `Enroll${n}@Example.Test`;
    expect((await enroll(phone, email)).data).toEqual({ email: email.toLowerCase() });
    expect((await webSignIn(email)).uid).toBe(phone.uid);
    const second = await phoneSignIn(email);
    expect(second.uid).toBe(phone.uid);
    expect(JSON.stringify(await myGroups(second))).toContain(g);
    expect((await me(phone)).status).toBe(200); // the original phone keeps its device credential
  });

  it('v2GetSignInMethods reports none for a device-only account and the address once enrolled', async () => {
    const phone = await register();
    expect((await call(phone, 'v2GetSignInMethods', {})).data).toEqual({ email: null, providers: [] });
    const email = `methods${n}@example.test`;
    await enroll(phone, email);
    expect((await call(phone, 'v2GetSignInMethods', {})).data).toEqual({ email, providers: ['email'] });
  });

  it('an address that signs in to another account is refused, and neither account changes', async () => {
    const email = `taken${next()}@example.test`;
    const owner = await phoneSignIn(email);
    const phone = await register();
    const r = await enroll(phone, email);
    expect(r.code).toBe('EMAIL_IN_USE');
    expect(await env.DB.prepare('SELECT 1 FROM web_identities WHERE uid = ?').bind(phone.uid).first()).toBeNull();
    expect((await phoneSignIn(email)).uid).toBe(owner.uid);
  });

  it('a sign-in code cannot complete an enrollment, and one account’s enrollment code cannot enroll another', async () => {
    const a = await register(); const b = await register();
    const email = `bound${n}@example.test`;
    await nativePost('/v1/auth/email/start', { email }, a.ip);
    expect((await call(a, 'v2VerifyEmailEnroll', { email, code: lastCode(email) })).code).toBe('AUTH_REQUIRED');
    await call(a, 'v2StartEmailEnroll', { email });
    expect((await call(b, 'v2VerifyEmailEnroll', { email, code: lastCode(email) })).code).toBe('AUTH_REQUIRED');
    expect((await call(a, 'v2VerifyEmailEnroll', { email, code: lastCode(email) })).data).toEqual({ email });
  });

  it('2.5: a Google web account adds email, signs out, signs in with the code and is the same account', async () => {
    next(); const ip = ipOf();
    const gmail = `gina${n}@example.test`;
    const start = await SELF.fetch(`${ORIGIN}/api/v1/auth/google/start?mockEmail=${gmail}`, { headers: { 'CF-Connecting-IP': ip }, redirect: 'manual' });
    const flow = start.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_flow='))!.split(';')[0];
    const cb = await SELF.fetch(`${ORIGIN}/api/v1/auth/google/callback?${new URL(start.headers.get('Location')!).searchParams}`, { headers: { Cookie: flow }, redirect: 'manual' });
    const cookie = cb.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!.split(';')[0];
    const session = async (c: string) => body(await SELF.fetch(`${ORIGIN}/api/v1/auth/session`, { headers: { Cookie: c } }));
    const before = (await session(cookie)).data;
    expect(before.methods).toEqual({ email: null, providers: ['google'] });
    const h = { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: cookie, 'X-TrekCents-CSRF': before.csrfToken, 'X-Expected-Account': before.uid };
    const post = (path: string, b: unknown) => SELF.fetch(`${ORIGIN}/api/v1${path}`, { method: 'POST', headers: h, body: JSON.stringify(b) }).then(body);
    // The same address as the Google account: matching text alone never signed it in, enrolling it does.
    expect((await post('/call/v2StartEmailEnroll', { email: gmail })).data).toEqual({ sent: true });
    expect((await post('/call/v2VerifyEmailEnroll', { email: gmail, code: lastCode(gmail) })).data).toEqual({ email: gmail });
    expect((await session(cookie)).data.methods).toEqual({ email: gmail, providers: ['email', 'google'] });
    expect((await post('/auth/logout', {})).status).toBe(200);
    expect((await session(cookie)).status).toBe(401);
    expect((await webSignIn(gmail)).uid).toBe(before.uid);
  });

  it('a Google account whose address also signs in to an email-code account is told so, with no merge', async () => {
    next(); const ip = ipOf();
    const addr = `dual${n}@example.test`;
    const emailUid = (await webSignIn(addr)).uid;
    const start = await SELF.fetch(`${ORIGIN}/api/v1/auth/google/start?mockEmail=${addr}`, { headers: { 'CF-Connecting-IP': ip }, redirect: 'manual' });
    const flow = start.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_flow='))!.split(';')[0];
    const cb = await SELF.fetch(`${ORIGIN}/api/v1/auth/google/callback?${new URL(start.headers.get('Location')!).searchParams}`, { headers: { Cookie: flow }, redirect: 'manual' });
    const cookie = cb.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!.split(';')[0];
    const s = (await body(await SELF.fetch(`${ORIGIN}/api/v1/auth/session`, { headers: { Cookie: cookie } }))).data;
    expect(s.uid).not.toBe(emailUid);
    expect(s.emailAccountElsewhere).toBe(true);
    const lone = `lone${next()}@example.test`;
    const start2 = await SELF.fetch(`${ORIGIN}/api/v1/auth/google/start?mockEmail=${lone}`, { headers: { 'CF-Connecting-IP': ipOf() }, redirect: 'manual' });
    const flow2 = start2.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_flow='))!.split(';')[0];
    const cb2 = await SELF.fetch(`${ORIGIN}/api/v1/auth/google/callback?${new URL(start2.headers.get('Location')!).searchParams}`, { headers: { Cookie: flow2 }, redirect: 'manual' });
    const cookie2 = cb2.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!.split(';')[0];
    expect((await body(await SELF.fetch(`${ORIGIN}/api/v1/auth/session`, { headers: { Cookie: cookie2 } }))).data.emailAccountElsewhere).toBe(false);
  });

  describe('adding Google to an email account', () => {
    const nav = (path: string, cookie: string | undefined, ip: string) => SELF.fetch(`${ORIGIN}/api/v1${path}`, { headers: { 'CF-Connecting-IP': ip, ...(cookie ? { Cookie: cookie } : {}) }, redirect: 'manual' });
    const cookieOf = (r: Response, name: string) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))!.split(';')[0];
    async function googleSignIn(addr: string) {
      next(); const ip = ipOf();
      const start = await nav(`/auth/google/start?mockEmail=${addr}`, undefined, ip);
      const cb = await nav(`/auth/google/callback?${new URL(start.headers.get('Location')!).searchParams}`, cookieOf(start, '__Host-trekcents_flow'), ip);
      const cookie = cookieOf(cb, '__Host-trekcents_session');
      return { cookie, uid: (await body(await nav('/auth/session', cookie, ip))).data.uid as string };
    }
    async function enrollGoogleFrom(emailCookie: string, addr: string) {
      next(); const ip = ipOf();
      const start = await nav(`/auth/google/enroll?mockEmail=${addr}`, emailCookie, ip);
      const cb = await nav(`/auth/google/callback?${new URL(start.headers.get('Location')!).searchParams}`, `${emailCookie}; ${cookieOf(start, '__Host-trekcents_flow')}`, ip);
      return cb.headers.get('Location');
    }
    const emailCookie = async (addr: string) => {
      next(); const ip = ipOf();
      const h = { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' };
      await SELF.fetch(`${ORIGIN}/api/v1/auth/email/start`, { method: 'POST', headers: h, body: JSON.stringify({ email: addr }) });
      const res = await SELF.fetch(`${ORIGIN}/api/v1/auth/email/verify`, { method: 'POST', headers: h, body: JSON.stringify({ email: addr, code: lastCode(addr) }) });
      return cookieOf(res, '__Host-trekcents_session');
    };

    it('a fresh Google identity is added; Google then signs in to the email account', async () => {
      const addr = `addg${next()}@example.test`;
      const cookie = await emailCookie(addr);
      const emailUid = (await webSignIn(addr)).uid;
      expect(await enrollGoogleFrom(cookie, addr)).toBe('/');
      expect((await googleSignIn(addr)).uid).toBe(emailUid);
    });

    it('the empty account that Google sign-in created by mistake is retired, not merged', async () => {
      const addr = `oops${next()}@example.test`;
      const mistaken = await googleSignIn(addr);
      const cookie = await emailCookie(addr);
      const emailUid = (await webSignIn(addr)).uid;
      expect(mistaken.uid).not.toBe(emailUid);
      expect(await enrollGoogleFrom(cookie, addr)).toBe('/');
      expect((await googleSignIn(addr)).uid).toBe(emailUid);
      expect((await nav('/auth/session', mistaken.cookie, ipOf())).status).toBe(401);
    });

    it('a Google account that has groups is refused, and both accounts stay as they were', async () => {
      const addr = `busy${next()}@example.test`;
      const g = await googleSignIn(addr);
      const emailWeb = await webSignIn(addr);
      const cookie = await emailCookie(addr);
      // Give the Google account history by letting it create a group.
      next(); const ip = ipOf();
      const session = (await body(await nav('/auth/session', g.cookie, ip))).data;
      const created = await SELF.fetch(`${ORIGIN}/api/v1/call/v2CreateGroup`, {
        method: 'POST', headers: { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: g.cookie, 'X-TrekCents-CSRF': session.csrfToken, 'X-Expected-Account': g.uid },
        body: JSON.stringify(group(`g-addg-${n}`)),
      });
      expect(created.status).toBe(200);
      expect(await enrollGoogleFrom(cookie, addr)).toBe('/?google=in-use');
      expect((await googleSignIn(addr)).uid).toBe(g.uid);
      expect((await webSignIn(addr)).uid).toBe(emailWeb.uid);
    });

    it('the callback links nothing unless the same account is still signed in', async () => {
      const addr = `swap${next()}@example.test`;
      const cookie = await emailCookie(addr);
      next(); const ip = ipOf();
      const start = await nav(`/auth/google/enroll?mockEmail=${addr}`, cookie, ip);
      const cb = await nav(`/auth/google/callback?${new URL(start.headers.get('Location')!).searchParams}`, cookieOf(start, '__Host-trekcents_flow'), ip);
      expect(cb.headers.get('Location')).toBe('/?google=error');
      const g = await googleSignIn(addr);
      expect(g.uid).not.toBe((await webSignIn(addr)).uid);
    });
  });

  it('one email sign-in per account: a second address is refused, including from the web', async () => {
    const phone = await register();
    expect((await enroll(phone, `first${n}@example.test`)).status).toBe(200);
    expect((await call(phone, 'v2StartEmailEnroll', { email: `second${n}@example.test` })).code).toBe('EMAIL_ALREADY_ENROLLED');
    const web = await webSignIn(`webonly${next()}@example.test`);
    expect((await body(await web.call('v2StartEmailEnroll', { email: `other${n}@example.test` }))).code).toBe('EMAIL_ALREADY_ENROLLED');
  });

  it('2.7: email sign-in on a second phone leaves the first phone signed in, with no membership change (I6)', async () => {
    const first = await register() as { uid: string; accessToken: string; deviceSecret: string; ip: string };
    expect((await call(first, 'v2CreateGroup', group(`g-i6-${n}`))).status).toBe(200);
    const email = `i6-${n}@example.test`;
    expect((await enroll(first, email)).status).toBe(200);
    const snapshot = async () => JSON.stringify([
      (await env.DB.prepare('SELECT * FROM access WHERE uid = ? ORDER BY group_id').bind(first.uid).all()).results,
      (await env.DB.prepare('SELECT * FROM participants WHERE claimed_by_uid = ? ORDER BY group_id').bind(first.uid).all()).results,
      await env.DB.prepare('SELECT secret_hash, auth_gen FROM devices WHERE uid = ?').bind(first.uid).first(),
    ]);
    const before = await snapshot();
    const second = await phoneSignIn(email);
    expect(second.uid).toBe(first.uid);
    expect(await snapshot()).toBe(before);
    expect((await me(first)).status).toBe(200);
    expect((await nativePost('/v1/auth/refresh', { uid: first.uid, deviceSecret: first.deviceSecret }, first.ip)).status).toBe(200);
  });
});
