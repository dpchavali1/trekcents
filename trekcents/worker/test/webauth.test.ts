// W3: web sign-in against local mocks only (console email sender). No real accounts or network.
import { createExecutionContext, env, SELF } from 'cloudflare:test';
import { describe, expect, it, vi } from 'vitest';
import worker from '../src/index';
import { b64url, sha256Hex } from '../src/crypto';
import { MAX_ATTEMPTS, outbox } from '../src/webauth/email';
import { verifyGoogleIdToken, type Jwk } from '../src/webauth/googleOidc';

const ORIGIN = 'https://app.test';
let n = Math.floor(Math.random() * 1e7);
const fresh = () => { ++n; return { ip: `172.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`, email: `User${n}@Example.Test` }; };

interface Opts { cookie?: string; csrf?: string; bearer?: string; origin?: string | null; ip?: string; json?: boolean; body?: string }
// The web names the account it believes it is signed in to; by default a request names the cookie's own account.
const accountOf = new Map<string, string>();
function api(method: string, path: string, body?: unknown, o: Opts = {}) {
  const h: Record<string, string> = { 'CF-Connecting-IP': o.ip ?? '9.9.9.9' };
  if (o.cookie) h.Cookie = o.cookie;
  if (o.cookie && accountOf.has(o.cookie)) h['X-Expected-Account'] = accountOf.get(o.cookie)!;
  if (o.csrf) h['X-TrekCents-CSRF'] = o.csrf;
  if (o.bearer) h.Authorization = `Bearer ${o.bearer}`;
  if (o.origin !== null && method !== 'GET') h.Origin = o.origin ?? ORIGIN;
  if (method !== 'GET' && o.json !== false) h['Content-Type'] = 'application/json';
  return SELF.fetch(`${ORIGIN}${path}`, { method, headers: h, body: o.body ?? (body === undefined ? undefined : JSON.stringify(body)), redirect: 'manual' });
}
const cookieOf = (r: Response, name: string) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`));
const pair = (c: string) => c.split(';')[0];

async function signIn(): Promise<{ cookie: string; csrf: string; uid: string; email: string; ip: string }> {
  const { ip, email } = fresh();
  expect((await api('POST', '/api/v1/auth/email/start', { email }, { ip })).status).toBe(200);
  const code = outbox.filter((m) => m.to === email.toLowerCase()).at(-1)!.code;
  const res = await api('POST', '/api/v1/auth/email/verify', { email, code }, { ip });
  expect(res.status).toBe(200);
  const d = ((await res.json()) as any).data;
  const cookie = pair(cookieOf(res, '__Host-trekcents_session')!);
  accountOf.set(cookie, d.uid);
  return { cookie, csrf: d.csrfToken, uid: d.uid, email: email.toLowerCase(), ip };
}

describe('email code sign-in', () => {
  it('signs in, sets a __Host- HttpOnly Secure Lax cookie, and /session returns uid, email and a CSRF token', async () => {
    const { ip, email } = fresh();
    await api('POST', '/api/v1/auth/email/start', { email }, { ip });
    const code = outbox.at(-1)!.code;
    expect(code).toMatch(/^\d{6}$/);
    const res = await api('POST', '/api/v1/auth/email/verify', { email, code }, { ip });
    const set = cookieOf(res, '__Host-trekcents_session')!;
    expect(set).toMatch(/; Secure/); expect(set).toMatch(/; HttpOnly/); expect(set).toMatch(/; SameSite=Lax/); expect(set).toMatch(/; Path=\//); expect(set).not.toMatch(/Domain/i);
    const s = await api('GET', '/api/v1/auth/session', undefined, { cookie: pair(set) });
    const d = ((await s.json()) as any).data;
    expect(d.email).toBe(email.toLowerCase());
    expect(d.csrfToken.length).toBeGreaterThan(20);
    expect(s.headers.get('Cache-Control')).toBe('private, no-store');
    expect(s.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('start gives the same answer for known and unknown addresses, and never returns the code', async () => {
    const a = fresh(); const b = fresh();
    await api('POST', '/api/v1/auth/email/start', { email: a.email }, { ip: a.ip });
    const first = await (await api('POST', '/api/v1/auth/email/start', { email: a.email }, { ip: a.ip })).text();
    const unknown = await (await api('POST', '/api/v1/auth/email/start', { email: b.email }, { ip: b.ip })).text();
    expect(first).toBe(unknown);
    expect(first).not.toMatch(/\d{6}/);
  });

  it('wrong code, 5-attempt lockout, single use, and expiry', async () => {
    const { ip, email } = fresh();
    await api('POST', '/api/v1/auth/email/start', { email }, { ip });
    const code = outbox.at(-1)!.code;
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await api('POST', '/api/v1/auth/email/verify', { email, code: wrong }, { ip })).status).toBe(401);
    expect((await api('POST', '/api/v1/auth/email/verify', { email, code }, { ip })).status).toBe(401); // locked even with the right code

    await api('POST', '/api/v1/auth/email/start', { email }, { ip }); // a new code resets attempts
    const code2 = outbox.at(-1)!.code;
    expect((await api('POST', '/api/v1/auth/email/verify', { email, code: code2 }, { ip })).status).toBe(200);
    expect((await api('POST', '/api/v1/auth/email/verify', { email, code: code2 }, { ip })).status).toBe(401); // single use

    await api('POST', '/api/v1/auth/email/start', { email }, { ip });
    const code3 = outbox.at(-1)!.code;
    await env.DB.prepare('UPDATE email_codes SET expires_at = ? WHERE email_hash = ?').bind(Date.now() - 1, await sha256Hex(email.toLowerCase())).run();
    expect((await api('POST', '/api/v1/auth/email/verify', { email, code: code3 }, { ip })).status).toBe(401);
  });

  it('daily failure cap locks the address across several codes, rejecting even a correct code, and logs without the address', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ip, email } = fresh();
    const verify = (code: string) => api('POST', '/api/v1/auth/email/verify', { email, code }, { ip });
    let code = '';
    for (let c = 0; c < 3; c++) { // three codes, five wrong guesses each: 15 failures in all
      await api('POST', '/api/v1/auth/email/start', { email }, { ip });
      code = outbox.at(-1)!.code;
      const wrong = code === '000000' ? '111111' : '000000';
      for (let i = 0; i < MAX_ATTEMPTS; i++) expect((await verify(wrong)).status).toBe(401);
    }
    await api('POST', '/api/v1/auth/email/start', { email }, { ip }); // a fresh code is still delivered, but the address is locked
    expect((await verify(outbox.at(-1)!.code)).status).toBe(401);
    const printed = JSON.stringify(spy.mock.calls);
    expect(printed).toContain('email-lockout');
    expect(printed).not.toMatch(new RegExp(`${email.toLowerCase()}|${code}`));
    expect(spy.mock.calls.filter((c) => c[0] === 'email-lockout')).toHaveLength(1);
    // Past the window the lock is gone.
    await env.DB.prepare('UPDATE rate_limits SET window_start = ? WHERE key = ?').bind(Date.now() - 25 * 3_600_000, `email-fail:${await sha256Hex(email.toLowerCase())}`).run();
    expect((await verify(outbox.at(-1)!.code)).status).toBe(200);
    spy.mockRestore();
  });

  it('the code is not stored in clear and the same address reaches the same uid', async () => {
    const { ip, email } = fresh();
    await api('POST', '/api/v1/auth/email/start', { email }, { ip });
    const code = outbox.at(-1)!.code;
    const rows = (await env.DB.prepare('SELECT code_hash FROM email_codes').all<{ code_hash: string }>()).results;
    expect(rows.some((r) => r.code_hash.includes(code))).toBe(false);
    const v1 = ((await (await api('POST', '/api/v1/auth/email/verify', { email, code }, { ip })).json()) as any).data.uid;
    await api('POST', '/api/v1/auth/email/start', { email: email.toUpperCase() }, { ip });
    const v2 = ((await (await api('POST', '/api/v1/auth/email/verify', { email: ` ${email} `, code: outbox.at(-1)!.code }, { ip })).json()) as any).data.uid;
    expect(v2).toBe(v1);
  });

  it('rate limits start per address and per IP', async () => {
    const { ip, email } = fresh();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await api('POST', '/api/v1/auth/email/start', { email }, { ip })).status);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses[6]).toBe(429);
  });

  it('rejects bad emails, cross-origin posts and non-JSON posts', async () => {
    const { ip } = fresh();
    expect((await api('POST', '/api/v1/auth/email/start', { email: 'nope' }, { ip })).status).toBe(400);
    expect((await api('POST', '/api/v1/auth/email/start', { email: 'a@b.co' }, { ip, origin: 'https://evil.test' })).status).toBe(403);
    expect((await api('POST', '/api/v1/auth/email/start', { email: 'a@b.co' }, { ip, origin: null })).status).toBe(403);
    expect((await api('POST', '/api/v1/auth/email/start', undefined, { ip, json: false, body: 'email=a@b.co' })).status).toBe(400);
  });
});

describe('principal: cookie sessions, CSRF and credentials', () => {
  it('a web session reads /me, /me/groups and creates a group; mutations need CSRF, same Origin and JSON', async () => {
    const s = await signIn();
    const me = await api('GET', '/api/v1/me', undefined, { cookie: s.cookie });
    expect(((await me.json()) as any).data.uid).toBe(s.uid);
    expect((await api('GET', '/api/v1/me/groups', undefined, { cookie: s.cookie })).status).toBe(200);

    const body = { operationId: `op-${++n}`, groupId: `web-${n}`, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
      participants: [{ participantId: 'pA', displayName: 'A' }], creatorParticipantId: 'pA' };
    const create = (o: Opts) => api('POST', '/api/v1/call/v2CreateGroup', body, { cookie: s.cookie, ip: s.ip, ...o });
    expect((await create({})).status).toBe(403); // no CSRF header
    expect((await create({ csrf: 'wrong' })).status).toBe(403);
    expect((await create({ csrf: s.csrf, origin: 'https://evil.test' })).status).toBe(403);
    expect((await create({ csrf: s.csrf, origin: null })).status).toBe(403);
    expect((await create({ csrf: s.csrf, json: false, body: JSON.stringify(body) })).status).toBe(400);
    const ok = await create({ csrf: s.csrf });
    expect(ok.status).toBe(200);
    const mine = ((await (await api('GET', '/api/v1/me/groups', undefined, { cookie: s.cookie })).json()) as any).data;
    expect(JSON.stringify(mine)).toContain(body.groupId);
  });

  it('one CSRF token works across tabs, and another session cannot use it', async () => {
    const a = await signIn(); const b = await signIn();
    const call = (o: Opts) => api('POST', '/api/v1/call/doesNotExist', {}, { ip: a.ip, ...o });
    expect((await call({ cookie: a.cookie, csrf: a.csrf })).status).toBe(404); // past the guards, unknown command
    expect((await call({ cookie: a.cookie, csrf: b.csrf })).status).toBe(403);
  });

  it('a request with both a bearer and a session is rejected', async () => {
    const s = await signIn();
    const reg = ((await (await SELF.fetch(`${ORIGIN}/v1/auth/register`, { method: 'POST', headers: { 'CF-Connecting-IP': s.ip }, body: '{}' })).json()) as any).data;
    expect((await api('GET', '/api/v1/me', undefined, { cookie: s.cookie, bearer: reg.accessToken })).status).toBe(400);
  });

  it('native paths are untouched: bearer works on /v1 and via /api, cookies are ignored on bare /v1', async () => {
    const s = await signIn();
    const reg = ((await (await SELF.fetch(`${ORIGIN}/v1/auth/register`, { method: 'POST', headers: { 'CF-Connecting-IP': s.ip }, body: '{}' })).json()) as any).data;
    expect(((await (await SELF.fetch(`${ORIGIN}/v1/me`, { headers: { Authorization: `Bearer ${reg.accessToken}` } })).json()) as any).data.uid).toBe(reg.uid);
    expect(((await (await api('GET', '/api/v1/me', undefined, { bearer: reg.accessToken })).json()) as any).data.uid).toBe(reg.uid);
    expect((await SELF.fetch(`${ORIGIN}/v1/me`, { headers: { Cookie: s.cookie } })).status).toBe(401);
    expect((await api('GET', '/api/v1/me')).status).toBe(401);
  });

  // Email sign-in is on both surfaces since identity isolation 2.2 (phones get a native session, no cookie; see
  // shared-login.test.ts). The cookie-session routes stay web-only.
  it('web-only auth routes do not exist on the bare /v1 surface', async () => {
    expect((await SELF.fetch(`${ORIGIN}/v1/auth/session`)).status).toBe(404);
    expect((await SELF.fetch(`${ORIGIN}/v1/auth/logout`, { method: 'POST', body: '{}' })).status).toBe(404);
    expect((await SELF.fetch(`${ORIGIN}/v1/auth/recovery-code`, { method: 'POST', body: '{}' })).status).toBe(404);
  });

  it('idle, absolute and revoked sessions are refused', async () => {
    const s = await signIn();
    const ok = () => api('GET', '/api/v1/me', undefined, { cookie: s.cookie }).then((r) => r.status);
    expect(await ok()).toBe(200);
    await env.DB.prepare('UPDATE web_sessions SET expires_at = ? WHERE uid = ?').bind(Date.now() - 1, s.uid).run();
    expect(await ok()).toBe(401);
    await env.DB.prepare('UPDATE web_sessions SET expires_at = ?, absolute_expires_at = ? WHERE uid = ?').bind(Date.now() + 1e6, Date.now() - 1, s.uid).run();
    expect(await ok()).toBe(401);
    await env.DB.prepare('UPDATE web_sessions SET absolute_expires_at = ?, revoked_at = ? WHERE uid = ?').bind(Date.now() + 1e6, Date.now(), s.uid).run();
    expect(await ok()).toBe(401);
  });

  it('a disabled identity loses its sessions', async () => {
    const s = await signIn();
    await env.DB.prepare('UPDATE web_identities SET disabled_at = ? WHERE uid = ?').bind(Date.now(), s.uid).run();
    expect((await api('GET', '/api/v1/me', undefined, { cookie: s.cookie })).status).toBe(401);
  });

  it('session ids are stored hashed', async () => {
    const s = await signIn();
    const id = s.cookie.split('=')[1];
    const rows = (await env.DB.prepare('SELECT session_id_hash FROM web_sessions WHERE uid = ?').bind(s.uid).all<{ session_id_hash: string }>()).results;
    expect(rows).toHaveLength(1);
    expect(rows[0].session_id_hash).not.toContain(id);
  });
});

describe('logout', () => {
  it('revokes server-side, clears the cookie, and the old cookie stops working', async () => {
    const s = await signIn();
    expect((await api('POST', '/api/v1/auth/logout', {}, { cookie: s.cookie })).status).toBe(403); // CSRF required
    const out = await api('POST', '/api/v1/auth/logout', {}, { cookie: s.cookie, csrf: s.csrf });
    expect(out.status).toBe(200);
    expect(cookieOf(out, '__Host-trekcents_session')).toMatch(/Max-Age=0/);
    expect((await api('GET', '/api/v1/me', undefined, { cookie: s.cookie })).status).toBe(401); // replaying the stolen cookie fails
    expect((await api('POST', '/api/v1/auth/logout', {}, {})).status).toBe(200); // idempotent, no oracle
  });
});

describe('Email sign-in availability', () => {
  it('live mode reports unavailable when no email sender is configured', async () => {
    const before = outbox.length;
    const { ip, email } = fresh();
    const r = await worker.fetch(new Request(`${ORIGIN}/api/v1/auth/email/start`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify({ email }) }), { ...env, WEB_AUTH_MODE: 'live' } as any, createExecutionContext());
    expect(r.status).toBe(412);
    expect(((await r.json()) as any).error.details.code).toBe('NOT_CONFIGURED');
    expect(outbox.length).toBe(before);
  });
});

// googleOidc is still used by the admin console's sign-in.
describe('Google ID token verification (admin)', () => {
  async function setup() {
    const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
    const jwks: Jwk[] = [{ kid: 'k1', kty: 'RSA', n: jwk.n!, e: jwk.e!, alg: 'RS256' }];
    const now = Date.now();
    const sign = async (claims: object, header: object = { alg: 'RS256', kid: 'k1' }, key = pair.privateKey) => {
      const enc = (o: object) => b64url(new TextEncoder().encode(JSON.stringify(o)));
      const body = `${enc(header)}.${enc(claims)}`;
      return `${body}.${b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(body)))}`;
    };
    const good = { iss: 'https://accounts.google.com', aud: 'cid', sub: '123', email: 'A@B.co', email_verified: true, nonce: 'nnn', exp: Math.floor(now / 1000) + 600 };
    return { jwks, sign, good, now, expect: { aud: 'cid', nonce: 'nnn', now } };
  }

  it('accepts a valid token', async () => {
    const t = await setup();
    expect(await verifyGoogleIdToken(await t.sign(t.good), t.jwks, t.expect)).toEqual({ sub: '123', email: 'a@b.co', emailVerified: true });
  });
  it.each([
    ['wrong nonce', { nonce: 'other' }], ['wrong audience', { aud: 'other' }], ['wrong issuer', { iss: 'https://evil.test' }],
    ['expired', { exp: 1 }], ['unverified email', { email_verified: false }], ['no subject', { sub: '' }], ['no email', { email: undefined }],
  ])('rejects %s', async (_name, patch) => {
    const t = await setup();
    await expect(verifyGoogleIdToken(await t.sign({ ...t.good, ...patch }), t.jwks, t.expect)).rejects.toBeTruthy();
  });
  it('rejects bad signatures, unknown keys, alg none/HS256, and malformed tokens', async () => {
    const t = await setup(); const other = await setup();
    await expect(verifyGoogleIdToken(await other.sign(t.good), t.jwks, t.expect)).rejects.toBeTruthy(); // signed by another key
    await expect(verifyGoogleIdToken(await t.sign(t.good, { alg: 'RS256', kid: 'zzz' }), t.jwks, t.expect)).rejects.toBeTruthy();
    await expect(verifyGoogleIdToken(await t.sign(t.good, { alg: 'none', kid: 'k1' }), t.jwks, t.expect)).rejects.toBeTruthy();
    await expect(verifyGoogleIdToken(await t.sign(t.good, { alg: 'HS256', kid: 'k1' }), t.jwks, t.expect)).rejects.toBeTruthy();
    const tampered = (await t.sign(t.good)).split('.'); tampered[1] = b64url(new TextEncoder().encode(JSON.stringify({ ...t.good, email: 'x@evil.test' })));
    await expect(verifyGoogleIdToken(tampered.join('.'), t.jwks, t.expect)).rejects.toBeTruthy();
    await expect(verifyGoogleIdToken('a.b', t.jwks, t.expect)).rejects.toBeTruthy();
  });
});

describe('API hygiene', () => {
  it('caps the JSON body at 256 KB', async () => {
    const s = await signIn();
    const big = JSON.stringify({ x: 'a'.repeat(300_000) });
    const r = await api('POST', '/api/v1/call/v2CreateGroup', undefined, { cookie: s.cookie, csrf: s.csrf, ip: s.ip, body: big });
    expect(r.status).toBe(400);
  });
  it('API errors are no-store too', async () => {
    const r = await api('GET', '/api/v1/me');
    expect(r.status).toBe(401);
    expect(r.headers.get('Cache-Control')).toBe('private, no-store');
  });
});

describe('GET /v1/auth/methods', () => {
  it('is unauthenticated and reports availability (mock mode: email on)', async () => {
    const res = await api('GET', '/api/v1/auth/methods');
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).data).toEqual({ email: true });
  });
  it('live mode: email off until a sender exists', async () => {
    const { authMethods } = await import('../src/webauth/routes');
    const live = { ...env, WEB_AUTH_MODE: 'live' } as typeof env;
    expect(authMethods(live)).toEqual({ email: false });
    expect(authMethods({ ...live, RESEND_API_KEY: 're_x' })).toEqual({ email: true });
  });
});

describe('App Review sign-in code', () => {
  const review = (email: string, code = '135790') => ({ ...env, REVIEW_LOGIN_EMAIL: ` ${email.toUpperCase()} `, REVIEW_LOGIN_CODE: code }) as typeof env;

  it('gives only the review address the fixed code, and it signs in once', async () => {
    const { startEmail, verifyEmailCode } = await import('../src/webauth/email');
    const r = fresh(); const other = fresh(); const now = Date.now();
    const e = review(r.email);
    await startEmail(e, { email: r.email }, r.ip, now);
    expect(outbox.at(-1)).toEqual({ to: r.email.toLowerCase(), code: '135790' });
    await startEmail(e, { email: other.email }, other.ip, now);
    expect(outbox.at(-1)!.code).not.toBe('135790');
    await expect(verifyEmailCode(e, { email: other.email, code: '135790' }, other.ip, now)).rejects.toThrow();
    expect(await verifyEmailCode(e, { email: r.email, code: '135790' }, r.ip, now)).toMatch(/.+/);
    await expect(verifyEmailCode(e, { email: r.email, code: '135790' }, r.ip, now)).rejects.toThrow(); // single use
  });

  it('is off unless both secrets are set and the code is 6 digits', async () => {
    const { reviewCode } = await import('../src/webauth/email');
    const email = 'review@example.test';
    expect(reviewCode(review(email), email)).toBe('135790');
    expect(reviewCode({ ...env, REVIEW_LOGIN_EMAIL: email } as typeof env, email)).toBeNull();
    expect(reviewCode({ ...env, REVIEW_LOGIN_CODE: '135790' } as typeof env, email)).toBeNull();
    expect(reviewCode(review(email, '12345'), email)).toBeNull();
    expect(reviewCode(review(email, 'abcdef'), email)).toBeNull();
  });
});

describe('Resend email sender', () => {
  const live = { ...env, WEB_AUTH_MODE: 'live', RESEND_API_KEY: 're_secret_key' } as typeof env;
  const withFetch = async (impl: (u: any, i: any) => Promise<Response>, fn: (calls: any[]) => Promise<void>) => {
    const orig = globalThis.fetch; const calls: any[] = [];
    globalThis.fetch = (async (u: any, i: any) => { calls.push([u, i]); return await impl(u, i); }) as any;
    try { await fn(calls); } finally { globalThis.fetch = orig; }
  };
  it('senderFor / authMethods follow the key', async () => {
    const { authMethods } = await import('../src/webauth/routes');
    const { senderFor, consoleSender } = await import('../src/webauth/email');
    expect(authMethods({ ...live, RESEND_API_KEY: undefined }).email).toBe(false);
    expect(authMethods(live).email).toBe(true);
    expect(senderFor({ ...live, WEB_AUTH_MODE: 'mock' } as typeof env)).not.toBe(consoleSender); // live keys refuse mock
  });
  it('posts to Resend with bearer key, default from, code and validity', async () => {
    const { startEmail } = await import('../src/webauth/email');
    await withFetch(async () => new Response('{}', { status: 200 }), async (calls) => {
      expect(await startEmail(live, { email: fresh().email }, fresh().ip, Date.now())).toEqual({ sent: true });
      expect(calls).toHaveLength(1);
      const [url, init] = calls[0];
      expect(url).toBe('https://api.resend.com/emails');
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe('Bearer re_secret_key');
      const b = JSON.parse(init.body);
      expect(b.from).toBe('MoniSplit <no-reply@monisplit.com>');
      expect(b.subject).toBe('Your MoniSplit sign-in code');
      expect(b.text).toMatch(/\b\d{6}\b/); expect(b.text).toContain('10 minutes'); expect(b.html).toMatch(/\d{6}/);
      expect(b.to).toHaveLength(1);
    });
  });
  it('honours EMAIL_FROM', async () => {
    const { startEmail } = await import('../src/webauth/email');
    await withFetch(async () => new Response('{}'), async (calls) => {
      await startEmail({ ...live, EMAIL_FROM: 'X <a@mail.monisplit.com>' } as typeof env, { email: fresh().email }, fresh().ip, Date.now());
      expect(JSON.parse(calls[0][1].body).from).toBe('X <a@mail.monisplit.com>');
    });
  });
  it.each([['non-2xx', async () => new Response('key re_secret_key bad', { status: 403 })], ['network', async () => { throw new Error('boom re_secret_key'); }]])(
    '%s failure: generic error, no leak, no usable code left', async (_n, impl) => {
      const { ip, email } = fresh();
      const logs: string[] = []; const spies = ['log', 'warn', 'error'].map((k) => { const o = (console as any)[k]; (console as any)[k] = (...a: any[]) => logs.push(a.join(' ')); return [k, o] as const; });
      let res: Response;
      try {
        await withFetch(impl as any, async () => {
          const { startEmail } = await import('../src/webauth/email');
          const { errorResponse } = await import('../src/errors');
          res = errorResponse(await startEmail(live, { email }, ip, Date.now()).then(() => null, (e) => e));
        });
      } finally { for (const [k, o] of spies) (console as any)[k] = o; }
      const text = await res!.text();
      expect(res!.status).toBe(500);
      for (const s of [text, ...logs]) { expect(s).not.toContain('re_secret_key'); expect(s).not.toContain(email.toLowerCase()); }
      const row = await env.DB.prepare('SELECT 1 FROM email_codes WHERE email_hash = ?').bind(await sha256Hex(email.toLowerCase())).first();
      expect(row).toBeNull();
    });
});
