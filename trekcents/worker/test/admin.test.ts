import { env } from 'cloudflare:test';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { b64url, sha256Hex } from '../src/crypto';
import { resetAccessCache } from '../src/admin/access';
import { auditHashInput, GENESIS_HASH } from '../src/admin/audit';
import { ADMIN_ROLES, ADMIN_SESSION_COOKIE, ADMIN_FLOW_COOKIE, SESSION_TTL_MS, type AdminRole, type AdminSession } from '../src/admin/auth';
import { setAdminDisabled, setAdminRole } from '../src/admin/admins';
import { lockAccount } from '../src/admin/maintenance';
import type { AdminEnv } from '../src/admin/env';
import { collectDailyMetrics, recordJob } from '../src/admin/metrics';
import { auditCheckpoint } from '../src/admin/ops';
import { purgeExpired } from '../src/admin/retention';
import adminWorker, { createAdminHandler } from '../src/admin/index';
import { ROUTES } from '../src/admin/routes';
import consumerWorker from '../src/index';
import { executeDueGroupDeletions } from '../src/groupDeletion';
import { GROUP_TABLES } from '../src/groupData';
import stagingToml from '../wrangler.admin.toml?raw';
import consumerToml from '../wrangler.toml?raw';

const ORIGIN = 'https://admin.test';
const TEAM = 'team.cloudflareaccess.com';
const AUD = 'access-aud';
const NOW = 1_800_000_000_000;

const rsa = () => crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
async function signer(kid: string) {
  const pair = await rsa();
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  const enc = (o: object) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  return {
    jwk: { kid, kty: 'RSA', n: jwk.n!, e: jwk.e!, alg: 'RS256' },
    sign: async (claims: object) => {
      const body = `${enc({ alg: 'RS256', kid })}.${enc(claims)}`;
      return `${body}.${b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(body)))}`;
    },
  };
}

let access: Awaited<ReturnType<typeof signer>>;
let google: Awaited<ReturnType<typeof signer>>;
let googleClaims: Record<string, unknown> = {};
let now = NOW;

const adminEnv = (): AdminEnv => ({
  DB: env.DB, ENVIRONMENT: 'staging', ADMIN_ORIGIN: ORIGIN, ADMIN_SESSION_SECRET: 'admin-secret-admin-secret-admin-secret!',
  ADMIN_GOOGLE_CLIENT_ID: 'admin-cid', ADMIN_GOOGLE_CLIENT_SECRET: 'admin-csecret', ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD,
});

// One fake network: Access certs, Google's token endpoint (echoing the nonce the test captured) and Google's certs.
let nonce = '';
const fakeFetch = async (input: string, init?: RequestInit): Promise<Response> => {
  if (input === `https://${TEAM}/cdn-cgi/access/certs`) return Response.json({ keys: [access.jwk] });
  if (input.startsWith('https://www.googleapis.com/oauth2/v3/certs')) return Response.json({ keys: [google.jwk] });
  if (input === 'https://oauth2.googleapis.com/token') {
    const body = init?.body as URLSearchParams;
    expect(body.get('client_id')).toBe('admin-cid');
    expect(body.get('redirect_uri')).toBe(`${ORIGIN}/admin-api/v1/auth/callback`);
    return Response.json({ id_token: await google.sign({ iss: 'https://accounts.google.com', aud: 'admin-cid', email_verified: true, nonce, exp: Math.floor(now / 1000) + 600, ...googleClaims }) });
  }
  return new Response('?', { status: 500 });
};
const handler = createAdminHandler({ fetch: fakeFetch, now: () => now });

const accessToken = (over: object = {}) => access.sign({ iss: `https://${TEAM}`, aud: [AUD], exp: Math.floor(now / 1000) + 600, email: 'owner@example.com', ...over });
async function call(path: string, init: { method?: string; headers?: Record<string, string>; access?: string | null; body?: unknown } = {}) {
  const headers = new Headers(init.headers);
  const tok = init.access === undefined ? await accessToken() : init.access;
  if (tok) headers.set('Cf-Access-Jwt-Assertion', tok);
  return handler(new Request(ORIGIN + path, { method: init.method ?? 'GET', headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) }), adminEnv());
}
const cookieOf = (res: Response, name: string) => {
  for (const c of res.headers.getSetCookie()) if (c.startsWith(name + '=')) return c.split(';')[0];
  return null;
};

async function seed(email: string, role: string, extra: { sub?: string; disabled?: boolean } = {}) {
  const id = 'a_' + email.split('@')[0];
  await env.DB.prepare('INSERT INTO admin_users (admin_id, email, google_sub, role, disabled_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(id, email, extra.sub ?? null, role, extra.disabled ? now : null, 'seed', now).run();
  return id;
}

/** Runs the whole Google handshake for `email`/`sub` and returns the callback response. */
async function login(email: string, sub: string) {
  const start = await call('/admin-api/v1/auth/start');
  expect(start.status).toBe(302);
  const loc = new URL(start.headers.get('Location')!);
  expect(loc.origin + loc.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  expect(loc.searchParams.get('client_id')).toBe('admin-cid');
  nonce = loc.searchParams.get('nonce')!;
  googleClaims = { sub, email };
  const flow = cookieOf(start, ADMIN_FLOW_COOKIE)!;
  return call(`/admin-api/v1/auth/callback?code=c&state=${loc.searchParams.get('state')}`, { headers: { Cookie: flow } });
}
async function signedIn(email = 'owner@example.com', role = 'SECURITY_ADMIN', sub = 'sub-' + email) {
  await seed(email, role);
  const res = await login(email, sub);
  expect(res.status).toBe(302);
  const cookie = cookieOf(res, ADMIN_SESSION_COOKIE)!;
  const s = await (await call('/admin-api/v1/session', { headers: { Cookie: cookie } })).json() as { csrf: string };
  return { cookie, csrf: s.csrf };
}
const post = (path: string, who: { cookie: string; csrf: string }, over: Record<string, string> = {}) =>
  call(path, { method: 'POST', headers: { Cookie: who.cookie, Origin: ORIGIN, 'X-CSRF-Token': who.csrf, ...over } });
// A valid body for each mutating route that needs one (the audit test calls every mutating route in the table).
const idem = () => 'k' + Math.random().toString(36).slice(2, 12);
const SAMPLE_BODIES: Record<string, unknown> = {
  '/admin-api/v1/accounts/sessions/revoke': { uid: 'uid_sample_001', scope: 'all', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0001', confirm: 'REVOKE' },
  '/admin-api/v1/accounts/push/clear': { uid: 'uid_sample_001', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0002', confirm: 'CLEAR' },
  '/admin-api/v1/groups/invites/revoke': { groupId: 'grp_sample', inviteId: 'inv_sample', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0003', confirm: 'REVOKE' },
  '/admin-api/v1/groups/deletion/schedule': { groupId: 'grp_sample', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0004', confirm: 'grp_sample' },
  '/admin-api/v1/groups/deletion/cancel': { groupId: 'grp_sample', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0005', confirm: 'CANCEL' },
  '/admin-api/v1/accounts/lock': { uid: 'uid_sample_001', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0006', confirm: 'LOCK' },
  '/admin-api/v1/accounts/unlock': { uid: 'uid_sample_001', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0007', confirm: 'UNLOCK' },
  '/admin-api/v1/maintenance/purge/run': { reasonCode: 'OTHER', idempotencyKey: 'sample-key-0021', confirm: 'PURGE' },
  '/admin-api/v1/maintenance/orphans/clean': { reasonCode: 'OTHER', idempotencyKey: 'sample-key-0022', confirm: 'CLEAN' },
  '/admin-api/v1/cases/create': { category: 'other', summary: 'sample' },
  '/admin-api/v1/cases/note': { id: 1, note: 'sample' },
  '/admin-api/v1/cases/status': { id: 1, status: 'waiting' },
  '/admin-api/v1/admins/invite': { email: 'new.admin@example.com', role: 'SUPPORT_READONLY', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0008', confirm: 'INVITE' },
  '/admin-api/v1/admins/role': { adminId: 'adm_target_001', role: 'OPERATIONS_ADMIN', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0009', confirm: 'CHANGE' },
  '/admin-api/v1/admins/disable': { adminId: 'adm_target_001', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0010', confirm: 'DISABLE' },
  '/admin-api/v1/admins/enable': { adminId: 'adm_target_001', reasonCode: 'OTHER', idempotencyKey: 'sample-key-0011', confirm: 'ENABLE' },
};
const auditActions = async () => (await env.DB.prepare('SELECT action FROM admin_audit ORDER BY id').all<{ action: string }>()).results.map((r) => r.action);

// Mirrors migration 0020 (rows older than 730 days may be deleted by the retention purge, nothing else).
const AUDIT_DELETE_TRIGGER = `CREATE TRIGGER admin_audit_no_delete BEFORE DELETE ON admin_audit WHEN OLD.ts > (unixepoch() * 1000 - 730 * 86400000) BEGIN SELECT RAISE(ABORT, 'admin_audit is append-only'); END`;

beforeAll(async () => { access = await signer('access-k'); google = await signer('google-k'); });
beforeEach(async () => {
  now = NOW; resetAccessCache();
  await env.DB.exec('DROP TRIGGER IF EXISTS admin_audit_no_delete');
  await env.DB.batch(['admin_sessions', 'admin_users', 'admin_audit', 'rate_limits'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.exec(AUDIT_DELETE_TRIGGER);
});

describe('Cloudflare Access gate', () => {
  it('refuses requests without, with a forged, wrong-audience or expired Access JWT', async () => {
    expect((await call('/admin-api/v1/session', { access: null })).status).toBe(403);
    expect((await call('/admin-api/v1/session', { access: 'a.b.c' })).status).toBe(403);
    expect((await call('/admin-api/v1/session', { access: await accessToken({ aud: ['other'] }) })).status).toBe(403);
    expect((await call('/admin-api/v1/session', { access: await accessToken({ iss: 'https://evil.cloudflareaccess.com' }) })).status).toBe(403);
    expect((await call('/admin-api/v1/session', { access: await accessToken({ exp: Math.floor(now / 1000) - 5 }) })).status).toBe(403);
    const forger = await signer('access-k'); // same kid, different key
    expect((await call('/admin-api/v1/session', { access: await forger.sign({ iss: `https://${TEAM}`, aud: [AUD], exp: Math.floor(now / 1000) + 60 }) })).status).toBe(403);
  });
  it('fails closed when Access is not configured, and gates the static shell too', async () => {
    const res = await handler(new Request(ORIGIN + '/', { headers: { 'Cf-Access-Jwt-Assertion': await accessToken() } }), { ...adminEnv(), ACCESS_AUD: '' });
    expect(res.status).toBe(403);
    expect((await call('/', { access: null })).status).toBe(403);
  });
  it('sets the hardened headers on every response', async () => {
    const res = await call('/admin-api/v1/session');
    expect(res.status).toBe(401);
    expect(res.headers.get('Cache-Control')).toBe('private, no-store');
    expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(res.headers.get('Content-Security-Policy')).toContain("default-src 'none'");
    expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  });
});

describe('login and session', () => {
  it('signs in a seeded admin, binds the Google sub on first use, and audits it', async () => {
    const id = await seed('owner@example.com', 'SECURITY_ADMIN');
    const res = await login('owner@example.com', 'sub-1');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/');
    const set = res.headers.getSetCookie().find((c) => c.startsWith(ADMIN_SESSION_COOKIE))!;
    expect(set).toMatch(/Secure; HttpOnly; SameSite=Strict/);
    expect((await env.DB.prepare('SELECT google_sub FROM admin_users WHERE admin_id = ?').bind(id).first<{ google_sub: string }>())!.google_sub).toBe('sub-1');
    expect(await auditActions()).toEqual(['admin.bind_identity', 'auth.login']);
    const s = await (await call('/admin-api/v1/session', { headers: { Cookie: set.split(';')[0] } })).json() as { admin: { role: string }; environment: string };
    expect(s.admin.role).toBe('SECURITY_ADMIN');
    expect(s.environment).toBe('staging');
  });
  it('stores only a hash of the session cookie', async () => {
    const who = await signedIn();
    const token = who.cookie.split('=')[1];
    const rows = (await env.DB.prepare('SELECT session_hash FROM admin_sessions').all<{ session_hash: string }>()).results;
    expect(rows).toEqual([{ session_hash: await sha256Hex(token) }]);
  });
  it('denies anyone not on the allowlist, with one answer and an audit row', async () => {
    await seed('owner@example.com', 'SECURITY_ADMIN');
    const res = await login('stranger@example.com', 'sub-x');
    expect(res.status).toBe(401);
    expect(cookieOf(res, ADMIN_SESSION_COOKIE)).toBeNull();
    expect(await auditActions()).toEqual(['auth.login_denied']);
    expect((await env.DB.prepare('SELECT count(*) AS n FROM admin_sessions').first<{ n: number }>())!.n).toBe(0);
  });
  it('does not let a different Google account claim an already-bound admin by e-mail', async () => {
    await seed('owner@example.com', 'SECURITY_ADMIN', { sub: 'real-sub' });
    expect((await login('owner@example.com', 'attacker-sub')).status).toBe(401);
  });
  it('single sign-in: a bound admin proved by Cloudflare Access gets a session with no Google screen, but must still re-auth for destructive actions', async () => {
    await seed('owner@example.com', 'OPERATIONS_ADMIN', { sub: 'sub-owner' });
    const res = await call('/admin-api/v1/auth/access', { access: await accessToken({ email: 'Owner@Example.com' }) });
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/');
    const cookie = cookieOf(res, ADMIN_SESSION_COOKIE)!;
    const s = await call('/admin-api/v1/session', { headers: { Cookie: cookie } });
    expect(s.status).toBe(200);
    const { csrf } = await s.json() as { csrf: string };
    const clean = await call('/admin-api/v1/maintenance/orphans/clean', { method: 'POST', headers: { Cookie: cookie, Origin: ORIGIN, 'X-CSRF-Token': csrf },
      body: { reasonCode: 'OTHER', idempotencyKey: 'access-key-0001', confirm: 'CLEAN' } });
    expect(clean.status).toBe(403); // reauth_at = 0: "Confirm it is you" (Google) first
  });
  it('single sign-in falls back to Google for an unbound, unknown or disabled admin, or a token without an e-mail', async () => {
    await seed('fresh@example.com', 'SUPPORT_READONLY');
    await seed('gone@example.com', 'SUPPORT_READONLY', { sub: 'sub-g', disabled: true });
    for (const over of [{ email: 'fresh@example.com' }, { email: 'stranger@example.com' }, { email: 'gone@example.com' }, { email: undefined }]) {
      const res = await call('/admin-api/v1/auth/access', { access: await accessToken(over) });
      expect(res.headers.get('Location'), String(over.email)).toBe('/admin-api/v1/auth/start');
      expect(cookieOf(res, ADMIN_SESSION_COOKIE)).toBeNull();
    }
  });
  it('denies a disabled admin, even with a bound sub', async () => {
    await seed('gone@example.com', 'SUPPORT_READONLY', { sub: 'sub-g', disabled: true });
    expect((await login('gone@example.com', 'sub-g')).status).toBe(401);
  });
  it('rejects a callback with a wrong state, no flow cookie, or a tampered flow cookie', async () => {
    await seed('owner@example.com', 'SECURITY_ADMIN');
    const start = await call('/admin-api/v1/auth/start');
    const flow = cookieOf(start, ADMIN_FLOW_COOKIE)!;
    expect((await call('/admin-api/v1/auth/callback?code=c&state=wrong', { headers: { Cookie: flow } })).status).toBe(401);
    expect((await call('/admin-api/v1/auth/callback?code=c&state=wrong')).status).toBe(401);
    expect((await call('/admin-api/v1/auth/callback?code=c&state=x', { headers: { Cookie: flow.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) } })).status).toBe(401);
  });
  it('rejects a Google token for another audience or an unverified e-mail', async () => {
    await seed('owner@example.com', 'SECURITY_ADMIN');
    googleClaims = { aud: 'someone-else' };
    const start = await call('/admin-api/v1/auth/start');
    const loc = new URL(start.headers.get('Location')!);
    nonce = loc.searchParams.get('nonce')!;
    googleClaims = { sub: 's', email: 'owner@example.com', aud: 'someone-else' };
    const res = await call(`/admin-api/v1/auth/callback?code=c&state=${loc.searchParams.get('state')}`, { headers: { Cookie: cookieOf(start, ADMIN_FLOW_COOKIE)! } });
    expect(res.status).toBe(401);
  });
  it('expires sessions, and rejects one issued by another environment', async () => {
    const who = await signedIn();
    now += SESSION_TTL_MS + 1;
    expect((await call('/admin-api/v1/session', { headers: { Cookie: who.cookie } })).status).toBe(401);
    now = NOW;
    expect((await call('/admin-api/v1/session', { headers: { Cookie: who.cookie } })).status).toBe(200);
    const other = await handler(new Request(ORIGIN + '/admin-api/v1/session', { headers: { 'Cf-Access-Jwt-Assertion': await accessToken(), Cookie: who.cookie } }), { ...adminEnv(), ENVIRONMENT: 'production' });
    expect(other.status).toBe(401);
  });
  it('ends access when the admin is disabled mid-session', async () => {
    const who = await signedIn();
    await env.DB.prepare('UPDATE admin_users SET disabled_at = ?').bind(now).run();
    expect((await call('/admin-api/v1/session', { headers: { Cookie: who.cookie } })).status).toBe(401);
  });
});

describe('consumer credentials do not work on admin', () => {
  it('rejects consumer cookies and bearer tokens as admin sessions', async () => {
    await signedIn();
    for (const headers of <Record<string, string>[]>[
      { Cookie: '__Host-trekcents_session=abc' },
      { Cookie: `${ADMIN_SESSION_COOKIE}=${'a'.repeat(43)}` },
      { Authorization: 'Bearer eyJhbGciOiJIUzI1NiJ9.e30.x' },
    ]) expect((await call('/admin-api/v1/session', { headers })).status).toBe(401);
  });
  it('the consumer Worker has no admin routes and the admin session is no consumer credential', async () => {
    const who = await signedIn();
    const res = await consumerWorker.fetch(new Request('https://monisplit.com/admin-api/v1/session', { headers: { Cookie: who.cookie } }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
    expect(res.status).not.toBe(200);
    const me = await consumerWorker.fetch(new Request('https://monisplit.com/v1/me', { headers: { Cookie: who.cookie } }), env, { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext);
    expect(me.status).toBe(401);
  });
});

describe('role gate, CSRF and Origin', () => {
  it('gates by role', async () => {
    const reader = await signedIn('reader@example.com', 'SUPPORT_READONLY');
    expect((await call('/admin-api/v1/admins', { headers: { Cookie: reader.cookie } })).status).toBe(403);
    const sec = await signedIn('sec@example.com', 'SECURITY_ADMIN');
    const res = await call('/admin-api/v1/admins', { headers: { Cookie: sec.cookie } });
    expect(res.status).toBe(200);
    expect(JSON.stringify(await res.json())).not.toContain('google_sub');
    for (const role of ADMIN_ROLES) expect(typeof role).toBe('string');
  });
  it('requires Origin and CSRF on mutations', async () => {
    const who = await signedIn();
    expect((await post('/admin-api/v1/auth/logout', who, { Origin: 'https://evil.example' })).status).toBe(403);
    expect((await post('/admin-api/v1/auth/logout', who, { 'X-CSRF-Token': 'nope' })).status).toBe(403);
    expect((await post('/admin-api/v1/auth/logout', { ...who, csrf: '' })).status).toBe(403);
    const ok = await post('/admin-api/v1/auth/logout', who);
    expect(ok.status).toBe(204);
    expect((await call('/admin-api/v1/session', { headers: { Cookie: who.cookie } })).status).toBe(401);
  });
  it("a session's CSRF token is not valid for another session", async () => {
    const a = await signedIn('a@example.com', 'SECURITY_ADMIN');
    const b = await signedIn('b@example.com', 'SECURITY_ADMIN');
    expect((await post('/admin-api/v1/auth/logout', { cookie: a.cookie, csrf: b.csrf })).status).toBe(403);
  });
  it('404s unknown admin-api routes and refuses writes outside the table', async () => {
    const who = await signedIn();
    expect((await call('/admin-api/v1/nope', { headers: { Cookie: who.cookie } })).status).toBe(404);
    expect((await call('/admin-api/v1/session', { method: 'POST', headers: { Cookie: who.cookie, Origin: ORIGIN, 'X-CSRF-Token': who.csrf } })).status).toBe(404);
  });
});

describe('audit', () => {
  it('every mutating route in the table writes an admin_audit row', async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO invites (invite_id, group_id, token_hash, role, created_by, created_at, expires_at, max_uses) VALUES ('inv_sample', 'grp_sample', 'th_sample', 'editor', 'u', 1, 2, 1)`),
      env.DB.prepare(`INSERT OR IGNORE INTO support_cases (case_ref, category, status, summary, opened_by, created_at, updated_at) VALUES (1, 'other', 'open', 's', 'a', 1, 1)`),
    ]);
    await env.DB.prepare("UPDATE support_cases SET status = 'open' WHERE case_ref = 1").run();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM group_deletions'),
      env.DB.prepare(`INSERT OR IGNORE INTO groups (group_id, name, currency_code, currency_exponent, tz, start_date, created_at, created_by, revision, updated_at, updated_by, next_seq) VALUES ('grp_sample', 'g', 'USD', 2, 'UTC', '2026-01-01', 1, 'u', 1, 1, 'u', 1)`),
    ]);
    for (const route of ROUTES.filter((r) => r.mutating)) {
      await env.DB.batch(['admin_sessions', 'admin_users', 'rate_limits'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
      const who = await signedIn('m' + ROUTES.indexOf(route) + '@example.com', 'SECURITY_ADMIN');
      if (route.path.startsWith('/admin-api/v1/admins/')) await env.DB.prepare("INSERT INTO admin_users (admin_id, email, google_sub, role, created_at) VALUES ('adm_target_001', 'target@example.com', 'sub-target', 'SUPPORT_OPERATOR', 1)").run();
      const before = (await env.DB.prepare('SELECT count(*) AS n FROM admin_audit').first<{ n: number }>())!.n;
      const sample = SAMPLE_BODIES[route.path];
      const res = await call(route.path, { method: route.method, headers: { Cookie: who.cookie, Origin: ORIGIN, 'X-CSRF-Token': who.csrf }, body: sample });
      expect(res.status, route.path).toBeLessThan(300);
      const after = (await env.DB.prepare('SELECT count(*) AS n FROM admin_audit').first<{ n: number }>())!.n;
      expect(after, route.path).toBeGreaterThan(before);
    }
  });
  it('refuses every route to the role just below its minRole', async () => {
    const ranks = ['SUPPORT_READONLY', 'SUPPORT_OPERATOR', 'OPERATIONS_ADMIN', 'SECURITY_ADMIN'];
    const sessions = new Map<string, { cookie: string; csrf: string }>();
    for (const role of ranks.slice(0, -1)) sessions.set(role, await signedIn(role.toLowerCase() + '@example.com', role));
    for (const route of ROUTES) {
      const below = ranks[ranks.indexOf(route.minRole) - 1];
      if (!below) continue;
      const who = sessions.get(below)!;
      const res = await call(route.path, { method: route.method, headers: { Cookie: who.cookie, Origin: ORIGIN, 'X-CSRF-Token': who.csrf }, body: SAMPLE_BODIES[route.path] });
      expect(res.status, `${below} -> ${route.method} ${route.path}`).toBe(403);
    }
  });
  it('the trigger blocks UPDATE and DELETE', async () => {
    await signedIn();
    await expect(env.DB.prepare("UPDATE admin_audit SET action = 'x'").run()).rejects.toThrow(/append-only/);
    await expect(env.DB.prepare('DELETE FROM admin_audit').run()).rejects.toThrow(/append-only/);
  });
  it('forms an unbroken hash chain', async () => {
    const who = await signedIn();
    await post('/admin-api/v1/auth/logout', who);
    const rows = (await env.DB.prepare('SELECT * FROM admin_audit ORDER BY id').all<Record<string, string | number | null>>()).results;
    expect(rows.length).toBeGreaterThanOrEqual(3);
    let prev = GENESIS_HASH;
    for (const r of rows) {
      expect(r.prev_hash).toBe(prev);
      const entry = { adminId: r.admin_id as string | null, role: r.role as never, action: r.action as string, targetType: (r.target_type as string) ?? undefined, targetId: (r.target_id as string) ?? undefined,
        reasonCode: (r.reason_code as string) ?? undefined, reasonText: (r.reason_text as string) ?? undefined,
        before: r.before_json ? JSON.parse(r.before_json as string) : undefined, after: r.after_json ? JSON.parse(r.after_json as string) : undefined, requestId: (r.request_id as string) ?? undefined };
      expect(r.row_hash).toBe(await sha256Hex(auditHashInput(prev, r.ts as number, entry)));
      prev = r.row_hash as string;
    }
  });
  it('refuses a reason_text over 200 characters', async () => {
    await expect(env.DB.prepare("INSERT INTO admin_audit (ts, action, reason_text, prev_hash, row_hash) VALUES (1, 'x', ?, 'p', 'h')").bind('x'.repeat(201)).run()).rejects.toThrow();
  });
});

describe('deployment config', () => {
  it('binds staging admin to the staging database only, production admin to production only', () => {
    const consumer = '7fa3127f-664e-4053-864e-06b15540efba', staging = '84e7709a-40e1-4d35-b50e-74a88e5d2e70';
    const cut = stagingToml.indexOf('\n[env.staging]');
    const prodDb = stagingToml.slice(0, cut);
    const stagingPart = stagingToml.slice(cut);
    expect(prodDb).toContain(consumer);
    expect(prodDb).not.toContain(staging);
    expect(stagingPart).toContain(staging);
    expect(stagingPart).not.toContain(consumer);
    expect(stagingPart).toContain('ENVIRONMENT = "staging"');
  });
  it('has no consumer secrets or R2 binding, and no workers.dev route', () => {
    expect(stagingToml).not.toMatch(/\[\[(env\.staging\.)?r2_buckets\]\]/);
    expect(stagingToml).not.toMatch(/JWT_SECRET|RECEIPT_SECRET|SESSION_SECRET =/);
    expect(stagingToml).not.toMatch(/workers_dev = true/);
  });
});

describe('read-only health and lookup (3d)', () => {
  const FORBIDDEN_KEYS = /description|amount|name|title|label|note|doc_json|email_hash/i;
  const keysOf = (v: unknown): string[] => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]) : []);
  const GID = 'grp_lookup_test_1', UID = 'uid_lookup_test_1';

  beforeEach(async () => {
    await env.DB.batch([
      'access', 'participants', 'expenses', 'receipts', 'invites', 'groups', 'web_identities', 'devices',
    ].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO groups (group_id, name, description, currency_code, currency_exponent, tz, start_date, created_at, created_by, revision, updated_at, updated_by, next_seq)
        VALUES (?, 'Secret Trip Name', 'Secret description', 'USD', 2, 'UTC', '2026-01-01', 1, ?, 3, 50, ?, 9)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'owner', 1, 1, 1, ?)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO participants (group_id, participant_id, display_name, effective_from, joining_policy, is_active, added_at, added_by, revision, updated_at, updated_by)
        VALUES (?, 'p1', 'Secret Person', '2026-01-01', 'x', 1, 1, ?, 1, 1, ?)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO expenses (group_id, expense_id, payer_participant_id, expense_date, doc_json, revision, created_at, created_by, updated_at, updated_by)
        VALUES (?, 'e1', 'p1', '2026-01-02', '{"description":"Secret dinner","amount":1234}', 1, 1, ?, 77, ?)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO devices (uid, created_at, last_seen_at, secret_hash) VALUES (?, 1, 2, 'h')`).bind(UID),
      env.DB.prepare(`INSERT INTO web_identities (identity_id, provider, provider_subject, uid, normalized_email, email_verified, created_at, last_login_at)
        VALUES ('i1', 'google', 's1', ?, 'alice@gmail.com', 1, 1, 2)`).bind(UID),
    ]);
  });

  it('health returns counters only and needs a session', async () => {
    expect((await call('/admin-api/v1/health')).status).toBe(401);
    const who = await signedIn('h@example.com', 'SUPPORT_READONLY');
    const res = await call('/admin-api/v1/health', { headers: { Cookie: who.cookie } });
    expect(res.status).toBe(200);
    const body = await res.json() as { totals: { groups: number; expenses: number }; database: { ok: boolean }; environment: string };
    expect(body.totals.groups).toBe(1);
    expect(body.totals.expenses).toBe(1);
    expect(body.database.ok).toBe(true);
    expect(body.environment).toBe('staging');
  });

  it('account lookup is exact, masks the email, and returns no content keys', async () => {
    const who = await signedIn('l@example.com', 'SUPPORT_READONLY');
    const get = (q: string) => call('/admin-api/v1/accounts/lookup?' + q, { headers: { Cookie: who.cookie } });
    const res = await get('email=Alice@Gmail.com');
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('alice@gmail.com');
    const body = JSON.parse(text) as { accounts: { uid: string; identities: { email: string }[]; groups: { groupId: string }[] }[] };
    expect(body.accounts).toHaveLength(1);
    expect(body.accounts[0].identities[0].email).toBe('a***@gmail.com');
    expect(body.accounts[0].groups[0].groupId).toBe(GID);
    expect(keysOf(body).filter((k) => FORBIDDEN_KEYS.test(k))).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/Secret/);
    expect(((await (await get('uid=' + UID)).json()) as { accounts: unknown[] }).accounts).toHaveLength(1);
    expect(((await (await get('email=alic@gmail.com')).json()) as { accounts: unknown[] }).accounts).toHaveLength(0); // no prefix match
    expect((await get('')).status).toBe(400);
    expect((await get('email=a@b.co&uid=' + UID)).status).toBe(400);
  });

  it('group lookup returns ids and counts, never name, description, people or amounts', async () => {
    const who = await signedIn('g@example.com', 'SUPPORT_READONLY');
    const res = await call('/admin-api/v1/groups/lookup?id=' + GID, { headers: { Cookie: who.cookie } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/Secret|1234/);
    const body = JSON.parse(text) as { counts: { members: number; owners: number; expenses: number }; currency: string; lastActivityAt: number };
    expect(body.counts).toMatchObject({ members: 1, owners: 1, expenses: 1 });
    expect(body.currency).toBe('USD');
    expect(body.lastActivityAt).toBe(77);
    expect(keysOf(body).filter((k) => FORBIDDEN_KEYS.test(k))).toEqual([]);
    expect((await call('/admin-api/v1/groups/lookup?id=nope_nope_1', { headers: { Cookie: who.cookie } })).status).toBe(404);
    expect((await call('/admin-api/v1/groups/lookup?id=a', { headers: { Cookie: who.cookie } })).status).toBe(400);
  });

  it('audits lookups without storing the queried email', async () => {
    const who = await signedIn('a@example.com', 'SUPPORT_READONLY');
    await call('/admin-api/v1/accounts/lookup?email=alice@gmail.com', { headers: { Cookie: who.cookie } });
    await call('/admin-api/v1/groups/lookup?id=' + GID, { headers: { Cookie: who.cookie } });
    expect(await auditActions()).toEqual(expect.arrayContaining(['lookup.account', 'lookup.group']));
    const rows = JSON.stringify((await env.DB.prepare('SELECT * FROM admin_audit').all()).results);
    expect(rows).not.toContain('alice@gmail.com');
  });

  it('security admin lists accounts with full email and opens their groups (name, role, left), audited', async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO groups (group_id, name, currency_code, currency_exponent, tz, start_date, created_at, created_by, revision, updated_at, updated_by)
        VALUES ('grp_left_test_01', 'Old Flat', 'INR', 2, 'UTC', '2026-01-01', 5, ?, 1, 5, ?)`).bind(UID, UID),
      env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revoked_at, left_at, revision, updated_at, updated_by) VALUES ('grp_left_test_01', ?, 'member', 6, 9, 9, 2, 9, ?)`).bind(UID, UID),
    ]);
    const ops = await signedIn('ops@example.com', 'OPERATIONS_ADMIN');
    expect((await call('/admin-api/v1/accounts/list', { headers: { Cookie: ops.cookie } })).status).toBe(403);
    const who = await signedIn();
    const list = await (await call('/admin-api/v1/accounts/list?page=0', { headers: { Cookie: who.cookie } })).json() as
      { total: number; accounts: { uid: string; email: string; signedUpAt: number; lastLoginAt: number; activeGroups: number; allGroups: number }[] };
    expect(list.total).toBe(1);
    expect(list.accounts[0]).toMatchObject({ uid: UID, email: 'alice@gmail.com', signedUpAt: 1, lastLoginAt: 2, activeGroups: 1, allGroups: 2 });
    const groups = await (await call('/admin-api/v1/accounts/groups?uid=' + UID, { headers: { Cookie: who.cookie } })).json() as
      { groups: { groupId: string; name: string; role: string; leftAt: number | null; revokedAt: number | null; members: number; createdAt: number }[] };
    expect(groups.groups).toEqual([
      expect.objectContaining({ groupId: 'grp_left_test_01', name: 'Old Flat', role: 'member', leftAt: 9, revokedAt: 9, members: 0, createdAt: 5 }),
      expect.objectContaining({ groupId: GID, name: 'Secret Trip Name', role: 'owner', leftAt: null, revokedAt: null, members: 1, createdAt: 1 }),
    ]);
    expect(JSON.stringify(groups)).not.toMatch(/Secret Person|Secret dinner|Secret description/);
    expect((await call('/admin-api/v1/accounts/groups?uid=x', { headers: { Cookie: who.cookie } })).status).toBe(400);
    // A different person behind Access than the admin session is refused.
    expect((await call('/admin-api/v1/accounts/list', { headers: { Cookie: who.cookie }, access: await accessToken({ email: 'someone@example.com' }) })).status).toBe(403);
    expect(await auditActions()).toEqual(expect.arrayContaining(['list.accounts', 'list.account_groups']));
    expect(JSON.stringify((await env.DB.prepare('SELECT * FROM admin_audit').all()).results)).not.toMatch(/alice@gmail\.com|Old Flat/);
  });

  it("pages an account's groups instead of truncating them", async () => {
    await env.DB.batch(Array.from({ length: 55 }, (_, i) =>
      env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revoked_at, left_at, revision, updated_at, updated_by) VALUES (?, ?, 'member', ?, 9, 9, 1, 9, ?)`)
        .bind(`grp_bulk_${String(i).padStart(4, '0')}`, UID, 100 + i, UID)));
    const who = await signedIn();
    const get = async (page: number) => (await call(`/admin-api/v1/accounts/groups?uid=${UID}&page=${page}`, { headers: { Cookie: who.cookie } })).json() as
      Promise<{ hasMore: boolean; groups: { groupId: string }[] }>;
    const first = await get(0), second = await get(1);
    expect(first.groups).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    expect(second.hasMore).toBe(false);
    const ids = [...first.groups, ...second.groups].map((g) => g.groupId);
    expect(ids).toHaveLength(56); // 55 left + the active owner membership, the oldest, on the last page
    expect(new Set(ids).size).toBe(56);
    expect(ids.at(-1)).toBe(GID);
  });
});

describe('support operations (Phase 4)', () => {
  const UID = 'uid_support_test_1', GID = 'grp_support_test_1';
  const op = () => signedIn('op@example.com', 'SUPPORT_OPERATOR');
  const body = (who: { cookie: string; csrf: string }, path: string, b: unknown) =>
    call(path, { method: 'POST', headers: { Cookie: who.cookie, Origin: ORIGIN, 'X-CSRF-Token': who.csrf }, body: b });
  const get = (who: { cookie: string }, path: string) => call(path, { headers: { Cookie: who.cookie } });
  const act = (extra: object) => ({ reasonCode: 'SUPPORT_CASE', idempotencyKey: idem(), ...extra });

  beforeEach(async () => {
    await env.DB.batch(['web_sessions', 'native_sessions', 'push_tokens', 'invites', 'access', 'participants', 'expenses', 'receipts', 'changes', 'groups', 'admin_idempotency', 'support_case_events', 'support_cases']
      .map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO web_sessions (session_id_hash, uid, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES ('webhash0001abcdef', ?, 1, 2, ?, ?)`).bind(UID, NOW + 1e6, NOW + 1e6),
      env.DB.prepare(`INSERT INTO web_sessions (session_id_hash, uid, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES ('other00001abcdef', 'uid_someone_else', 1, 2, ?, ?)`).bind(NOW + 1e6, NOW + 1e6),
      env.DB.prepare(`INSERT INTO native_sessions (session_id, uid, auth_method, refresh_hash, created_at, last_used_at, idle_expires_at) VALUES ('nativesess001', ?, 'g', 'rh', 1, 2, ?)`).bind(UID, NOW + 1e6),
      env.DB.prepare(`INSERT INTO push_tokens (token, uid, updated_at) VALUES ('tok1', ?, ?)`).bind(UID, NOW - 1000),
      env.DB.prepare(`INSERT INTO groups (group_id, name, currency_code, currency_exponent, tz, start_date, created_at, created_by, revision, updated_at, updated_by, next_seq) VALUES (?, 'Secret', 'USD', 2, 'UTC', '2026-01-01', 1, ?, 1, 5, ?, 3)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO invites (invite_id, group_id, token_hash, role, created_by, created_at, expires_at, max_uses) VALUES ('inv_support_1', ?, 'SECRETHASH', 'editor', ?, 1, ?, 5)`).bind(GID, UID, NOW + 1e6),
    ]);
  });

  it('a read-only admin cannot run any support action', async () => {
    const ro = await signedIn('ro@example.com', 'SUPPORT_READONLY');
    for (const path of ['/accounts/sessions/revoke', '/accounts/push/clear', '/groups/invites/revoke', '/cases/create', '/cases/note', '/cases/status'])
      expect((await body(ro, '/admin-api/v1' + path, {})).status, path).toBe(403);
  });

  it('previews sessions with handles and counts only', async () => {
    const who = await op();
    const res = await get(who, `/admin-api/v1/accounts/sessions?uid=${UID}`);
    const out = await res.json() as { sessions: { kind: string; ref: string }[]; pushTokens: number };
    expect(out.sessions.map((s) => s.kind).sort()).toEqual(['native', 'web']);
    expect(out.pushTokens).toBe(1);
    expect(JSON.stringify(out)).not.toContain('webhash0001abcdef'); // only a 10-char handle
  });

  it('refuses a revoke without reason, confirm word or idempotency key', async () => {
    const who = await op();
    const ok = act({ uid: UID, scope: 'all', confirm: 'REVOKE' });
    for (const bad of [{ ...ok, reasonCode: undefined }, { ...ok, confirm: 'yes' }, { ...ok, idempotencyKey: undefined }, { ...ok, scope: 'some' }])
      expect((await body(who, '/admin-api/v1/accounts/sessions/revoke', bad)).status).toBe(400);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM web_sessions WHERE revoked_at IS NOT NULL').first<{ n: number }>())!.n).toBe(0);
  });

  it('revokes all sessions of one uid only, audits it, and replays an idempotent retry', async () => {
    const who = await op();
    const b = act({ uid: UID, scope: 'all', confirm: 'REVOKE' });
    const first = await body(who, '/admin-api/v1/accounts/sessions/revoke', b);
    expect(await first.json()).toMatchObject({ revoked: { web: 1, native: 1 } });
    const other = await env.DB.prepare("SELECT revoked_at FROM web_sessions WHERE uid = 'uid_someone_else'").first<{ revoked_at: number | null }>();
    expect(other!.revoked_at).toBeNull();
    const rows = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'session.revoke.all'").first<{ n: number }>())!.n;
    expect(await rows()).toBe(1);
    const retry = await body(who, '/admin-api/v1/accounts/sessions/revoke', b);
    expect(await retry.json()).toMatchObject({ revoked: { web: 1, native: 1 } });
    expect(await rows()).toBe(1); // replay, no second audit row
    const reuse = await body(who, '/admin-api/v1/accounts/push/clear', { ...b, confirm: 'CLEAR' });
    expect(reuse.status).toBe(400); // same key, different action
  });

  it('needs a recent sign-in to revoke all sessions, but not one', async () => {
    const who = await op();
    now = NOW + 16 * 60_000;
    // the admin session itself is still valid (TTL), only the re-auth window has passed
    expect((await body(who, '/admin-api/v1/accounts/sessions/revoke', act({ uid: UID, scope: 'all', confirm: 'REVOKE' }))).status).toBe(403);
    const one = await body(who, '/admin-api/v1/accounts/sessions/revoke', act({ uid: UID, scope: 'one', ref: 'nativesess', confirm: 'REVOKE' }));
    expect(one.status, await one.clone().text()).toBe(200);
    expect(await one.json()).toMatchObject({ revoked: { web: 0, native: 1 } });
  });

  it('refuses a session ref that matches nothing or belongs to another uid', async () => {
    const who = await op();
    expect((await body(who, '/admin-api/v1/accounts/sessions/revoke', act({ uid: UID, scope: 'one', ref: 'other00001', confirm: 'REVOKE' }))).status).toBe(404);
  });

  it('clears push tokens', async () => {
    const who = await op();
    const res = await body(who, '/admin-api/v1/accounts/push/clear', act({ uid: UID, confirm: 'CLEAR' }));
    expect(await res.json()).toMatchObject({ removed: 1 });
  });

  it('lists invites without token hashes and revokes one, idempotently', async () => {
    const who = await op();
    const list = await (await get(who, `/admin-api/v1/groups/invites?id=${GID}`)).text();
    expect(list).toContain('inv_support_1');
    expect(list).not.toContain('SECRETHASH');
    const b = act({ groupId: GID, inviteId: 'inv_support_1', confirm: 'REVOKE' });
    expect(await (await body(who, '/admin-api/v1/groups/invites/revoke', b)).json()).toMatchObject({ alreadyRevoked: false });
    const row = await env.DB.prepare("SELECT revoked_at FROM invites WHERE invite_id = 'inv_support_1'").first<{ revoked_at: number }>();
    expect(row!.revoked_at).toBe(now);
    expect(await (await body(who, '/admin-api/v1/groups/invites/revoke', act({ groupId: GID, inviteId: 'inv_support_1', confirm: 'REVOKE' }))).json()).toMatchObject({ alreadyRevoked: true });
    expect((await body(who, '/admin-api/v1/groups/invites/revoke', act({ groupId: GID, inviteId: 'missing_invite', confirm: 'REVOKE' }))).status).toBe(404);
  });

  it('runs cases: create, note, close, and refuses notes on a closed case', async () => {
    const who = await op();
    const made = await (await body(who, '/admin-api/v1/cases/create', { category: 'invite', summary: 'cannot join', accountUid: UID, groupId: GID })).json() as { id: number; ref: string };
    expect(made.ref).toBe(`MS-${made.id}`);
    expect((await body(who, '/admin-api/v1/cases/note', { id: made.id, note: 'asked for a new link' })).status).toBe(200);
    expect((await body(who, '/admin-api/v1/cases/note', { id: made.id, note: 'x'.repeat(281) })).status).toBe(400);
    expect((await body(who, '/admin-api/v1/cases/create', { category: 'bogus', summary: 's' })).status).toBe(400);
    expect((await body(who, '/admin-api/v1/cases/status', { id: made.id, status: 'closed' })).status).toBe(200);
    expect((await body(who, '/admin-api/v1/cases/note', { id: made.id, note: 'late' })).status).toBe(412);
    const detail = await (await get(who, `/admin-api/v1/cases/get?id=${made.id}`)).json() as { case: { status: string; closedAt: number }; events: { kind: string }[] };
    expect(detail.case.status).toBe('closed');
    expect(detail.events.map((e) => e.kind)).toEqual(['opened', 'note', 'status']);
    const audits = (await env.DB.prepare("SELECT action, after_json, before_json FROM admin_audit WHERE action LIKE 'case.%'").all<{ action: string; after_json: string | null }>()).results;
    expect(JSON.stringify(audits)).not.toContain('asked for a new link'); // note text stays on the case
    const open = await (await get(who, '/admin-api/v1/cases?status=open')).json() as { cases: unknown[] };
    expect(open.cases).toHaveLength(0);
  });

  it('never reissues a case ref after the case and its create audit are both purged', async () => {
    const who = await op();
    // What retention leaves after 365 + 730 days: case 950 is gone and so is its create audit (the audit table is
    // append-only here, so the case is written with no audit row), and neither table remembers the highest ref.
    await env.DB.prepare(`INSERT INTO support_cases (case_ref, category, status, summary, opened_by, created_at, updated_at, closed_at) VALUES (950, 'other', 'closed', 's', 'a', 1, 1, 1)`).run();
    await env.DB.prepare('DELETE FROM support_cases WHERE case_ref = 950').run();
    const made = await (await body(who, '/admin-api/v1/cases/create', { category: 'invite', summary: 's' })).json() as { id: number };
    expect(made.id).toBe(951);
    await env.DB.batch([ // the retention tests below count cases from 901 up
      env.DB.prepare('DELETE FROM support_case_events WHERE case_ref = 951'),
      env.DB.prepare('DELETE FROM support_cases WHERE case_ref = 951'),
    ]);
  });

  it('integrity check passes a clean group and reports ids, not content', async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'owner', 1, 1, 1, ?)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO participants (group_id, participant_id, display_name, effective_from, joining_policy, is_active, added_at, added_by, revision, updated_at, updated_by) VALUES (?, 'p1', 'Secret Person', '2026-01-01', 'x', 1, 1, ?, 1, 1, ?)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO expenses (group_id, expense_id, payer_participant_id, expense_date, doc_json, revision, created_at, created_by, updated_at, updated_by) VALUES (?, 'e_ok', 'p1', '2026-01-02', '{"description":"Secret dinner","splitShares":[{"participantId":"p1","value":"1"}]}', 1, 1, ?, 1, ?)`).bind(GID, UID, UID),
    ]);
    const who = await op();
    expect(await (await get(who, `/admin-api/v1/groups/integrity?id=${GID}`)).json()).toMatchObject({ result: 'PASS', issues: [] });
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO expenses (group_id, expense_id, payer_participant_id, expense_date, doc_json, revision, created_at, created_by, updated_at, updated_by) VALUES (?, 'e_bad', 'ghost', '2026-01-02', '{"description":"Secret lunch","splitShares":[{"participantId":"ghost2","value":"1"}]}', 1, 1, ?, 1, ?)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO changes (group_id, seq, entity_type, entity_id, revision) VALUES (?, 9, 'expense', 'e_bad', 1)`).bind(GID),
    ]);
    const text = await (await get(who, `/admin-api/v1/groups/integrity?id=${GID}`)).text();
    const out = JSON.parse(text) as { result: string; issues: { code: string; entityId: string }[] };
    expect(out.result).toBe('ISSUES');
    expect(out.issues.map((i) => i.code).sort()).toEqual(['INTEGRITY-001', 'INTEGRITY-002', 'INTEGRITY-030']);
    expect(text).not.toMatch(/Secret/);
    expect((await get(who, '/admin-api/v1/groups/integrity?id=nope_nope_nope')).status).toBe(404);
  });

  it('sync snapshot shows push state and group sequence numbers only', async () => {
    await env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'owner', 1, 1, 1, ?)`).bind(GID, UID, UID).run();
    const who = await signedIn('ro2@example.com', 'SUPPORT_READONLY');
    const text = await (await get(who, `/admin-api/v1/accounts/sync?uid=${UID}`)).text();
    expect(JSON.parse(text)).toMatchObject({ push: { registered: true, tokens: 1, stale: false }, groups: [{ groupId: GID, serverRevision: 1, nextSeq: 3 }] });
    expect(text).not.toMatch(/Secret|tok1/);
  });
});

describe('retention purge', () => {
  it('deletes audit rows older than 2 years and closed cases older than 12 months, nothing newer', async () => {
    const real = Date.now();
    const ins = (ts: number) => env.DB.prepare(`INSERT INTO admin_audit (ts, action, prev_hash, row_hash) VALUES (?, 'x', ?, 'h')`).bind(ts, `p${ts}`);
    await env.DB.batch([ins(1), ins(real - 10 * 86400000)]);
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO support_cases (case_ref, category, status, summary, opened_by, created_at, updated_at, closed_at) VALUES (901, 'other', 'closed', 's', 'a', 1, 1, 1)`),
      env.DB.prepare(`INSERT INTO support_cases (case_ref, category, status, summary, opened_by, created_at, updated_at, closed_at) VALUES (902, 'other', 'closed', 's', 'a', 1, 1, ?)`).bind(real),
      env.DB.prepare(`INSERT INTO support_cases (case_ref, category, status, summary, opened_by, created_at, updated_at) VALUES (903, 'other', 'open', 's', 'a', 1, 1)`),
      env.DB.prepare(`INSERT INTO support_case_events (case_ref, ts, admin_id, kind) VALUES (901, 1, 'a', 'opened')`),
    ]);
    const out = await purgeExpired(adminEnv(), real);
    expect(out).toMatchObject({ auditRows: 1, cases: 1, caseEvents: 1 });
    const left = (await env.DB.prepare('SELECT case_ref FROM support_cases WHERE case_ref >= 901 ORDER BY case_ref').all<{ case_ref: number }>()).results.map((r) => r.case_ref);
    expect(left).toEqual([902, 903]);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM admin_audit WHERE ts = 1').first<{ n: number }>())!.n).toBe(0);
    expect(await auditActions()).toContain('maintenance.purge');
  });
  it('the database still refuses to delete recent audit rows, even when asked directly', async () => {
    await env.DB.prepare(`INSERT INTO admin_audit (ts, action, prev_hash, row_hash) VALUES (?, 'x', 'recent', 'h')`).bind(Date.now()).run();
    await expect(env.DB.prepare('DELETE FROM admin_audit').run()).rejects.toThrow(/append-only/);
    await expect(purgeExpired(adminEnv(), Date.now() + 3 * 730 * 86400000)).rejects.toThrow(/append-only/); // wrong clock cannot widen the window
  });
});

describe('feature and migration overview (Phase 5, read-only)', () => {
  const flagsIn = (toml: string) => ({ on: /FEATURES_ON = "([^"]*)"/.exec(toml)?.[1], off: /FEATURES_OFF = "([^"]*)"/.exec(toml)?.[1] });
  it('the admin copy of the feature flags equals the consumer Worker, per environment', () => {
    const split = (t: string) => { const i = t.indexOf('\n[env.staging'); return [t.slice(0, i), t.slice(i)]; };
    const [cp, cs] = split(consumerToml), [ap, as] = split(stagingToml);
    expect(flagsIn(ap)).toEqual({ on: flagsIn(cp).on, off: flagsIn(cp).off ?? '' });
    expect(flagsIn(as)).toEqual(flagsIn(cs));
  });
  it('shows server acceptance and kill state, and cannot change them', async () => {
    const who = await signedIn('f@example.com', 'SUPPORT_READONLY');
    const out = await (await call('/admin-api/v1/features', { headers: { Cookie: who.cookie } })).json() as { features: { name: string; serverAccepts: boolean; killed: boolean }[] };
    expect(out.features.find((f) => f.name === 'advancedSplits')).toMatchObject({ serverAccepts: false, killed: false }); // test env sets no flags
    expect(out.features.length).toBeGreaterThan(0);
    expect(out.features.every((f) => f.serverAccepts === false && f.killed === false)).toBe(true);
    expect((await post('/admin-api/v1/features', who)).status).toBe(404);
  });
  it('lists applied migrations or says they are unavailable', async () => {
    const who = await signedIn('m@example.com', 'SUPPORT_READONLY');
    const out = await (await call('/admin-api/v1/migrations', { headers: { Cookie: who.cookie } })).json() as { available: boolean; count: number };
    expect(typeof out.available).toBe('boolean');
  });
});

describe('maintenance: scheduled group deletion and account lock (Phase 6)', () => {
  const G = 'grp_maint_001', KEEP = 'grp_maint_keep', UID = 'uid_maint_0001';
  const ops = () => signedIn('ops@example.com', 'OPERATIONS_ADMIN');
  const sec = () => signedIn('sec@example.com', 'SECURITY_ADMIN');
  const send = (who: { cookie: string; csrf: string }, path: string, b: unknown) =>
    call('/admin-api/v1' + path, { method: 'POST', headers: { Cookie: who.cookie, Origin: ORIGIN, 'X-CSRF-Token': who.csrf }, body: b });
  const get = (who: { cookie: string }, path: string) => call('/admin-api/v1' + path, { headers: { Cookie: who.cookie } });
  const act = (extra: object) => ({ reasonCode: 'USER_REQUEST', idempotencyKey: idem(), ...extra });
  const n = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).first<{ n: number }>())!.n;
  const consumerEnv = () => ({ ...env, ENVIRONMENT: 'test' }) as unknown as Parameters<typeof executeDueGroupDeletions>[0];

  beforeEach(async () => {
    await env.DB.batch([...[...GROUP_TABLES, 'groups', 'group_deletions', 'account_locks', 'admin_idempotency', 'web_sessions', 'native_sessions', 'devices'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
      env.DB.prepare('DELETE FROM change_request_votes')]);
    for (const g of [G, KEEP]) {
      await env.DB.batch([
        env.DB.prepare(`INSERT INTO groups (group_id, name, currency_code, currency_exponent, tz, start_date, created_at, created_by, revision, updated_at, updated_by, next_seq) VALUES (?, 'Secret', 'USD', 2, 'UTC', '2026-01-01', 1, ?, 1, 5, ?, 3)`).bind(g, UID, UID),
        env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'owner', 1, 1, 1, ?)`).bind(g, UID, UID),
        env.DB.prepare(`INSERT INTO participants (group_id, participant_id, display_name, effective_from, joining_policy, is_active, added_at, added_by, revision, updated_at, updated_by) VALUES (?, 'p1', 'Asha', '2026-01-01', 'x', 1, 1, ?, 1, 1, ?)`).bind(g, UID, UID),
        env.DB.prepare(`INSERT INTO receipts (group_id, receipt_id, r2_key, status, doc_json, revision, created_at, updated_at) VALUES (?, 'r1', ?, 'READY', '{}', 1, 1, 1)`).bind(g, `receipts/${g}/r1`),
      ]);
      await env.RECEIPTS.put(`receipts/${g}/r1`, new Uint8Array([1, 2, 3]));
    }
  });

  it('every table with a group_id column is covered by the deletion list', async () => {
    // Table names with a group_id column, read from the migration SQL (the test database refuses PRAGMA table_info).
    const sql = env.TEST_MIGRATIONS.flatMap((m) => m.queries).join(';\n');
    const results = [...sql.matchAll(/CREATE TABLE (\w+) \(([^;]*?)\);/gs)].filter((m) => /\bgroup_id\b/.test(m[2])).map((m) => ({ name: m[1] }));
    expect(results.length).toBeGreaterThan(10);
    const known = new Set<string>([...GROUP_TABLES, 'groups', 'group_deletions', 'support_cases']);
    expect(results.map((r) => r.name).filter((t) => !known.has(t))).toEqual([]);
  });

  it('only OPERATIONS_ADMIN may schedule or cancel, and only SECURITY_ADMIN may lock', async () => {
    const op = await signedIn('op@example.com', 'SUPPORT_OPERATOR');
    for (const path of ['/groups/deletion/schedule', '/groups/deletion/cancel', '/accounts/lock', '/accounts/unlock']) expect((await send(op, path, {})).status, path).toBe(403);
    expect((await get(op, `/groups/deletion/preview?id=${G}`)).status).toBe(403);
    const o = await ops();
    expect((await send(o, '/accounts/lock', act({ uid: UID, confirm: 'LOCK' }))).status).toBe(403);
  });

  it('the dry run counts what would go and changes nothing', async () => {
    const who = await ops();
    const out = await (await get(who, `/groups/deletion/preview?id=${G}`)).json() as { counts: Record<string, number>; schedule: unknown };
    expect(out.counts).toMatchObject({ groups: 1, access: 1, participants: 1, receipts: 1 });
    expect(out.schedule).toBeNull();
    expect(JSON.stringify(out)).not.toContain('Secret');
    expect(await n('SELECT COUNT(*) AS n FROM group_deletions')).toBe(0);
    expect((await get(who, '/groups/deletion/preview?id=grp_nope_0001')).status).toBe(404);
  });

  it('scheduling needs the group id typed, a recent sign-in and a reason; a second schedule is refused until cancelled', async () => {
    const who = await ops();
    const ok = act({ groupId: G, confirm: G });
    for (const bad of [{ ...ok, confirm: 'DELETE' }, { ...ok, reasonCode: undefined }, { ...ok, idempotencyKey: undefined }])
      expect((await send(who, '/groups/deletion/schedule', bad)).status).toBe(400);
    now = NOW + 16 * 60_000;
    expect((await send(who, '/groups/deletion/schedule', ok)).status).toBe(403);
    now = NOW;
    const res = await send(who, '/groups/deletion/schedule', ok);
    expect(await res.json()).toMatchObject({ groupId: G, executeAfter: NOW + 7 * 86_400_000 });
    expect((await send(who, '/groups/deletion/schedule', act({ groupId: G, confirm: G }))).status).toBe(412);
    expect((await send(who, '/groups/deletion/cancel', act({ groupId: G, confirm: 'CANCEL' }))).status).toBe(200);
    expect((await send(who, '/groups/deletion/schedule', act({ groupId: G, confirm: G }))).status).toBe(200);
    expect(await auditActions()).toEqual(expect.arrayContaining(['group.delete.schedule', 'group.delete.cancel']));
  });

  it('the cron deletes a due group, its rows and receipt objects, and nothing else', async () => {
    const who = await ops();
    await send(who, '/groups/deletion/schedule', act({ groupId: G, confirm: G }));
    const early = await executeDueGroupDeletions(consumerEnv(), NOW + 6 * 86_400_000);
    expect(early.deleted).toBe(0);
    expect(await n('SELECT COUNT(*) AS n FROM groups WHERE group_id = ?', G)).toBe(1);
    expect(await executeDueGroupDeletions(consumerEnv(), NOW + 7 * 86_400_000)).toEqual({ deleted: 1, failed: 0, skipped: 0 });
    for (const t of [...GROUP_TABLES, 'groups']) expect(await n(`SELECT COUNT(*) AS n FROM ${t} WHERE group_id = ?`, G), t).toBe(0);
    expect(await env.RECEIPTS.get(`receipts/${G}/r1`)).toBeNull();
    expect(await n('SELECT COUNT(*) AS n FROM groups WHERE group_id = ?', KEEP)).toBe(1);
    expect(await env.RECEIPTS.get(`receipts/${KEEP}/r1`)).not.toBeNull();
    expect(await env.DB.prepare("SELECT status FROM group_deletions WHERE group_id = ?").bind(G).first()).toMatchObject({ status: 'done' });
    expect(await auditActions()).toContain('maintenance.group-delete');
    expect(await executeDueGroupDeletions(consumerEnv(), NOW + 8 * 86_400_000)).toEqual({ deleted: 0, failed: 0, skipped: 0 }); // runs once
  });

  it('a cancelled deletion is never executed', async () => {
    const who = await ops();
    await send(who, '/groups/deletion/schedule', act({ groupId: G, confirm: G }));
    await send(who, '/groups/deletion/cancel', act({ groupId: G, confirm: 'CANCEL' }));
    expect((await executeDueGroupDeletions(consumerEnv(), NOW + 30 * 86_400_000)).deleted).toBe(0);
    expect(await n('SELECT COUNT(*) AS n FROM groups WHERE group_id = ?', G)).toBe(1);
  });

  // The cron reads the due list, then works group by group; an admin action can land in between. `during` runs just before
  // the cron's first destructive batch, which is the latest point such an action could commit.
  const racingEnv = (during: () => Promise<unknown>) => {
    const base = consumerEnv();
    let fired = false;
    const DB = new Proxy(base.DB, { get: (t, k) => k === 'batch'
      ? async (s: D1PreparedStatement[]) => { if (!fired) { fired = true; await during(); } return t.batch(s); }
      : (Reflect.get(t, k) as (...a: unknown[]) => unknown).bind(t) });
    return { ...base, DB } as typeof base;
  };

  it('a cancellation that lands while the cron is running keeps the group, its receipts and the cancelled status', async () => {
    const who = await ops();
    await send(who, '/groups/deletion/schedule', act({ groupId: G, confirm: G }));
    const out = await executeDueGroupDeletions(racingEnv(async () => {
      expect((await send(who, '/groups/deletion/cancel', act({ groupId: G, confirm: 'CANCEL' }))).status).toBe(200);
    }), NOW + 7 * 86_400_000);
    expect(out).toEqual({ deleted: 0, failed: 0, skipped: 1 });
    for (const t of ['groups', 'access', 'participants', 'receipts']) expect(await n(`SELECT COUNT(*) AS n FROM ${t} WHERE group_id = ?`, G), t).toBe(1);
    expect(await env.RECEIPTS.get(`receipts/${G}/r1`)).not.toBeNull();
    expect(await env.DB.prepare('SELECT status FROM group_deletions WHERE group_id = ?').bind(G).first()).toMatchObject({ status: 'cancelled' });
  });

  it('a cancel-and-reschedule that lands while the cron is running waits for the new date', async () => {
    const who = await ops();
    await send(who, '/groups/deletion/schedule', act({ groupId: G, confirm: G }));
    const at = NOW + 7 * 86_400_000;
    const out = await executeDueGroupDeletions(racingEnv(async () => {
      await send(who, '/groups/deletion/cancel', act({ groupId: G, confirm: 'CANCEL' }));
      now = NOW + 60_000; // rescheduled a minute later, so it falls due a minute after this run
      expect((await send(who, '/groups/deletion/schedule', act({ groupId: G, confirm: G }))).status).toBe(200);
      now = NOW;
    }), at);
    expect(out.skipped).toBe(1);
    expect(await n('SELECT COUNT(*) AS n FROM groups WHERE group_id = ?', G)).toBe(1);
    expect(await env.DB.prepare('SELECT status, execute_after FROM group_deletions WHERE group_id = ?').bind(G).first()).toMatchObject({ status: 'scheduled', execute_after: at + 60_000 });
  });

  it('a bucket failure never leaves a live group with missing photos: the rows go first, the stranded bytes are swept later', async () => {
    const who = await ops();
    await send(who, '/groups/deletion/schedule', act({ groupId: G, confirm: G }));
    const base = consumerEnv();
    const RECEIPTS = { ...base.RECEIPTS, delete: async () => { throw new Error('bucket down'); } } as typeof base.RECEIPTS;
    expect(await executeDueGroupDeletions({ ...base, RECEIPTS }, NOW + 7 * 86_400_000)).toEqual({ deleted: 1, failed: 0, skipped: 0 });
    expect(await n('SELECT COUNT(*) AS n FROM groups WHERE group_id = ?', G)).toBe(0);
    expect(await env.DB.prepare('SELECT status FROM group_deletions WHERE group_id = ?').bind(G).first()).toMatchObject({ status: 'done' });
    expect((await send(who, '/groups/deletion/cancel', act({ groupId: G, confirm: 'CANCEL' }))).status).toBe(412);
  });

  it('a locked account is refused on the consumer API, its sessions are revoked, and unlock restores it', async () => {
    const reg = await consumerWorker.fetch(new Request('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': '10.9.9.9' }, body: '{}' }), env as never, { waitUntil() {}, passThroughException() {} } as never);
    const { uid, accessToken } = ((await reg.json()) as { data: { uid: string; accessToken: string } }).data;
    const list = () => consumerWorker.fetch(new Request('https://api.test/v1/me/groups', { headers: { Authorization: `Bearer ${accessToken}`, 'CF-Connecting-IP': '10.9.9.9' } }), env as never, { waitUntil() {}, passThroughException() {} } as never);
    expect((await list()).status).toBe(200);
    const who = await sec();
    expect((await send(who, '/accounts/lock', act({ uid, confirm: 'UNLOCK' }))).status).toBe(400);
    const locked = await send(who, '/accounts/lock', act({ uid, confirm: 'LOCK' }));
    expect(await locked.json()).toMatchObject({ locked: true });
    const refused = await list();
    expect(refused.status).toBe(403);
    expect(JSON.stringify(await refused.json())).toContain('locked');
    const found = await (await get(who, `/accounts/lookup?uid=${uid}`)).json() as { accounts: { locked: unknown }[] };
    expect(found.accounts[0].locked).not.toBeNull();
    await send(who, '/accounts/unlock', act({ uid, confirm: 'UNLOCK' }));
    expect((await list()).status).toBe(200);
    expect(await auditActions()).toEqual(expect.arrayContaining(['account.lock', 'account.unlock']));
  });

  it('the maintenance dry run reports purge counts without deleting or writing the purge audit row', async () => {
    const who = await ops();
    await env.DB.prepare('INSERT INTO admin_idempotency (idem_key, admin_id, action, result_json, expires_at) VALUES (?, ?, ?, ?, ?)').bind('stale-key-0001', 'a', 'x', '{}', NOW - 1).run();
    const out = await (await get(who, '/maintenance/dry-run')).json() as { wouldRemove: { idempotencyKeys: number } };
    expect(out.wouldRemove.idempotencyKeys).toBe(1);
    expect(await n("SELECT COUNT(*) AS n FROM admin_idempotency WHERE idem_key = 'stale-key-0001'")).toBe(1);
    expect(await auditActions()).not.toContain('maintenance.purge');
  });

  // G loses only its groups row (as a legacy partial delete would leave it); KEEP stays whole and has a live request with a vote.
  const orphanG = async () => {
    const req = (id: string, g: string) => env.DB.prepare("INSERT INTO change_requests (request_id, group_id, kind, requested_by, status, expires_at, payload_json, created_at) VALUES (?, ?, 'k', ?, 'open', 9, '{}', 1)").bind(id, g, UID);
    const vote = (id: string) => env.DB.prepare('INSERT INTO change_request_votes (request_id, uid) VALUES (?, ?)').bind(id, UID);
    await env.DB.batch([req('rq_gone', G), vote('rq_gone'), req('rq_keep', KEEP), vote('rq_keep'), vote('rq_missing'), env.DB.prepare('DELETE FROM groups WHERE group_id = ?').bind(G)]);
  };

  it('previews orphaned group rows per table, and is audited', async () => {
    await orphanG();
    const who = await ops();
    const op = await signedIn('op@example.com', 'SUPPORT_OPERATOR');
    expect((await get(op, '/maintenance/orphans')).status).toBe(403);
    const out = await (await get(who, '/maintenance/orphans')).json() as { counts: Record<string, number>; total: number };
    expect(out.counts).toEqual({ access: 1, participants: 1, receipts: 1, change_requests: 1, change_request_votes: 2 });
    expect(out.total).toBe(6);
    expect(await auditActions()).toContain('preview.orphans');
    const alerts = await (await get(who, '/ops/alerts')).json() as { alerts: { id: string; detail: string }[] };
    expect(alerts.alerts.find((a) => a.id === 'orphan-rows')?.detail).toContain('6 rows');
  });

  it('cleaning needs CLEAN, a reason and a recent sign-in, removes only orphaned rows, and replays on the same key', async () => {
    await orphanG();
    const who = await ops();
    const ok = act({ confirm: 'CLEAN' });
    expect((await send(who, '/maintenance/orphans/clean', { ...ok, confirm: 'DELETE' })).status).toBe(400);
    expect((await send(who, '/maintenance/orphans/clean', { ...ok, reasonCode: undefined })).status).toBe(400);
    now = NOW + 16 * 60_000;
    expect((await send(who, '/maintenance/orphans/clean', ok)).status).toBe(403);
    now = NOW;
    const first = await (await send(who, '/maintenance/orphans/clean', ok)).json() as { total: number; removed: Record<string, number> };
    expect(first).toMatchObject({ total: 6, removed: { access: 1, change_request_votes: 2 } });
    for (const t of GROUP_TABLES) expect(await n(`SELECT COUNT(*) AS n FROM ${t} WHERE group_id = ?`, G), t).toBe(0);
    for (const t of ['groups', 'access', 'participants', 'receipts', 'change_requests']) expect(await n(`SELECT COUNT(*) AS n FROM ${t} WHERE group_id = ?`, KEEP), t).toBe(1);
    expect(await n("SELECT COUNT(*) AS n FROM change_request_votes WHERE request_id = 'rq_keep'")).toBe(1);
    expect(await (await send(who, '/maintenance/orphans/clean', ok)).json()).toEqual(first); // replay, not a second run
    expect((await auditActions()).filter((a) => a === 'maintenance.orphans.clean')).toHaveLength(1);
    expect((await (await get(who, '/maintenance/orphans')).json() as { total: number }).total).toBe(0);
  });

  it('runs the retention purge on request, records it as an admin.purge job and audits who asked', async () => {
    await env.DB.prepare("DELETE FROM job_runs WHERE job = 'admin.purge'").run();
    await env.DB.prepare('INSERT INTO admin_idempotency (idem_key, admin_id, action, result_json, expires_at) VALUES (?, ?, ?, ?, ?)').bind('stale-key-0002', 'a', 'x', '{}', NOW - 1).run();
    const who = await ops();
    expect((await send(who, '/maintenance/purge/run', act({ confirm: 'CLEAN' }))).status).toBe(400);
    const out = await (await send(who, '/maintenance/purge/run', act({ confirm: 'PURGE' }))).json() as { removed: { idempotencyKeys: number } };
    expect(out.removed.idempotencyKeys).toBeGreaterThanOrEqual(1);
    expect(await n("SELECT COUNT(*) AS n FROM admin_idempotency WHERE idem_key = 'stale-key-0002'")).toBe(0);
    expect(await n("SELECT COUNT(*) AS n FROM job_runs WHERE job = 'admin.purge' AND ok = 1")).toBe(1);
    expect(await auditActions()).toEqual(expect.arrayContaining(['maintenance.purge', 'maintenance.purge.manual']));
  });
});

describe('insights and metrics (admin v2, phase 1)', () => {
  const GID = 'grp_metrics_test_1', UID = 'uid_metrics_test_1', UID2 = 'uid_metrics_test_2', GONE = 'grp_metrics_gone_1';
  const DAY = 86_400_000;
  const keysOf = (v: unknown): string[] => (v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => [k, ...keysOf(x)]) : []);

  beforeEach(async () => {
    await env.DB.batch(['metrics_daily', 'job_runs', 'access', 'participants', 'expenses', 'operations', 'groups', 'devices', 'web_identities']
      .map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO groups (group_id, name, description, currency_code, currency_exponent, tz, start_date, created_at, created_by, revision, updated_at, updated_by, next_seq)
        VALUES (?, 'Secret Trip Name', 'Secret description', 'USD', 2, 'UTC', '2026-01-01', ?, ?, 1, 1, ?, 1)`).bind(GID, NOW - 2 * DAY, UID, UID),
      env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'owner', 1, 1, 1, ?)`).bind(GID, UID, UID),
      env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'editor', 1, 1, 1, ?)`).bind(GID, UID2, UID),
      // Left behind by a group that no longer exists, and by a device that only ever registered: neither is a user in a live group.
      env.DB.prepare(`INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, 'uid_ghost', 'owner', 1, 1, 1, 'uid_ghost')`).bind(GONE),
      ...Array.from({ length: 5 }, (_, i) => env.DB.prepare(`INSERT INTO devices (uid, created_at, last_seen_at, secret_hash) VALUES (?, 1, 1, 'h')`).bind('dev' + i)),
      env.DB.prepare(`INSERT INTO operations (group_id, operation_id, uid, type, request_hash, completed_at) VALUES (?, 'op1', ?, 'x', 'h', ?)`).bind(GID, UID, NOW - 3600_000),
    ]);
  });

  it('counts users through live groups only, not devices or orphan access rows', async () => {
    const out = await collectDailyMetrics(adminEnv(), NOW);
    expect(out.snapshotMetrics).toBeGreaterThan(5);
    const who = await signedIn('ins@example.com', 'SUPPORT_READONLY');
    const res = await call('/admin-api/v1/insights/overview', { headers: { Cookie: who.cookie } });
    expect(res.status).toBe(200);
    const body = await res.json() as { latest: Record<string, number> };
    expect(body.latest.users_with_access).toBe(2);
    expect(body.latest.groups_live).toBe(1);
    expect(body.latest.access_rows_orphaned).toBe(1);
    expect(body.latest.users_active_7d).toBe(1);
    expect(body.latest.groups_active_7d).toBe(1);
  });

  it('backfills event history once, then only adds yesterday', async () => {
    const first = await collectDailyMetrics(adminEnv(), NOW);
    expect(first.backfilledDays).toBeGreaterThanOrEqual(2);
    const who = await signedIn('ts@example.com', 'SUPPORT_READONLY');
    const created = await (await call('/admin-api/v1/insights/timeseries?metric=groups_created&days=30', { headers: { Cookie: who.cookie } })).json() as { points: { value: number }[] };
    expect(created.points.reduce((n, p) => n + p.value, 0)).toBe(1);
    const second = await collectDailyMetrics(adminEnv(), NOW + DAY);
    expect(second.backfilledDays).toBe(0);
  });

  it('rejects a malformed metric name', async () => {
    const who = await signedIn('bad@example.com', 'SUPPORT_READONLY');
    expect((await call('/admin-api/v1/insights/timeseries?metric=x%27%3B--', { headers: { Cookie: who.cookie } })).status).toBe(400);
  });

  it('exposes counts only: no group names, descriptions or ids in the insight payloads', async () => {
    await collectDailyMetrics(adminEnv(), NOW);
    await recordJob(adminEnv(), 'admin.test', async () => ({ rows: 3 }), () => NOW);
    const who = await signedIn('nc@example.com', 'OPERATIONS_ADMIN');
    for (const path of ['/admin-api/v1/insights/overview', '/admin-api/v1/insights/timeseries?metric=groups_live', '/admin-api/v1/ops/jobs']) {
      const text = await (await call(path, { headers: { Cookie: who.cookie } })).text();
      expect(text).not.toMatch(/Secret|grp_metrics|uid_metrics/);
    }
    const overview = await (await call('/admin-api/v1/insights/overview', { headers: { Cookie: who.cookie } })).json();
    expect(keysOf(overview).filter((k) => /name|email|description|amount/i.test(k))).toEqual([]);
  });

  it('records job runs, including a failure with the error class only', async () => {
    const e = adminEnv();
    await recordJob(e, 'admin.ok', async () => ({ rows: 7 }), () => NOW);
    await expect(recordJob(e, 'admin.bad', async () => { throw new TypeError('private detail 12.50'); }, () => NOW)).rejects.toThrow();
    const who = await signedIn('jobs@example.com', 'SUPPORT_READONLY');
    const body = await (await call('/admin-api/v1/ops/jobs', { headers: { Cookie: who.cookie } })).json() as { jobs: { job: string; ok: boolean; detail: unknown }[] };
    expect(body.jobs.find((j) => j.job === 'admin.ok')).toMatchObject({ ok: true, detail: { rows: 7 } });
    const bad = body.jobs.find((j) => j.job === 'admin.bad')!;
    expect(bad.ok).toBe(false);
    expect(JSON.stringify(bad.detail)).toBe('{"error":"TypeError"}');
  });

  it('group directory lists ids and counts only, newest first, and is audited', async () => {
    const who = await signedIn('dir@example.com', 'SUPPORT_READONLY');
    const res = await call('/admin-api/v1/insights/groups', { headers: { Cookie: who.cookie } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/Secret/);
    const body = JSON.parse(text) as { groups: { groupId: string; members: number; lastActivityAt: number | null }[]; hasMore: boolean };
    expect(body.groups).toHaveLength(1);
    expect(body.groups[0]).toMatchObject({ groupId: GID, members: 2, lastActivityAt: NOW - 3600_000 });
    expect(body.hasMore).toBe(false);
    expect(await auditActions()).toContain('list.groups');
  });

  it('fleet integrity summary needs OPERATIONS_ADMIN, is audited and reports orphan access rows', async () => {
    const low = await signedIn('lo@example.com', 'SUPPORT_OPERATOR');
    expect((await call('/admin-api/v1/ops/integrity-summary', { headers: { Cookie: low.cookie } })).status).toBe(403);
    const who = await signedIn('ops@example.com', 'OPERATIONS_ADMIN');
    const res = await call('/admin-api/v1/ops/integrity-summary', { headers: { Cookie: who.cookie } });
    expect(res.status).toBe(200);
    const body = await res.json() as { groupsChecked: number; orphanAccessRows: number; groupsWithIssues: number };
    expect(body.groupsChecked).toBe(1);
    expect(body.orphanAccessRows).toBe(1);
    expect(await auditActions()).toContain('diagnose.fleet-integrity');
  });
});

describe('alerts, export and audit verification (admin v2, phase 3)', () => {
  const UPDATE_TRIGGER = `CREATE TRIGGER admin_audit_no_update BEFORE UPDATE ON admin_audit BEGIN SELECT RAISE(ABORT, 'admin_audit is append-only'); END`;

  beforeEach(async () => {
    await env.DB.batch(['metrics_daily', 'job_runs', 'access', 'groups', 'account_locks'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  });

  it('alerts when the daily jobs have not run, then clears once they have', async () => {
    const who = await signedIn('al@example.com', 'SUPPORT_READONLY');
    const first = await (await call('/admin-api/v1/ops/alerts', { headers: { Cookie: who.cookie } })).json() as { alerts: { id: string; severity: string }[] };
    expect(first.alerts.map((a) => a.id)).toEqual(expect.arrayContaining(['job-missing:admin.purge', 'job-missing:admin.metrics', 'job-missing:admin.audit-checkpoint']));
    await recordJob(adminEnv(), 'admin.purge', async () => ({}), () => now);
    await recordJob(adminEnv(), 'admin.metrics', async () => ({}), () => now);
    await recordJob(adminEnv(), 'admin.audit-checkpoint', async () => ({}), () => now);
    const second = await (await call('/admin-api/v1/ops/alerts', { headers: { Cookie: who.cookie } })).json() as { alerts: { id: string }[] };
    expect(second.alerts.filter((a) => a.id.startsWith('job-'))).toEqual([]);
    await expect(recordJob(adminEnv(), 'admin.purge', async () => { throw new Error('x'); }, () => now)).rejects.toThrow();
    const third = await (await call('/admin-api/v1/ops/alerts', { headers: { Cookie: who.cookie } })).json() as { alerts: { id: string; severity: string }[] };
    expect(third.alerts.find((a) => a.id === 'job-failed:admin.purge')?.severity).toBe('critical');
  });

  it('runs daily metrics and the audit checkpoint even if the retention job fails', async () => {
    const db = {
      prepare(sql: string) {
        if (sql.startsWith('DELETE FROM support_case_events')) throw new Error('test database failure');
        return env.DB.prepare(sql);
      },
      batch: env.DB.batch.bind(env.DB),
    } as unknown as D1Database;
    await expect(adminWorker.scheduled({} as ScheduledController, { ...adminEnv(), DB: db })).rejects.toThrow('An admin scheduled job failed');
    const { results } = await env.DB.prepare('SELECT job, ok FROM job_runs ORDER BY id').all();
    expect(results).toEqual([
      { job: 'admin.purge', ok: 0 },
      { job: 'admin.metrics', ok: 1 },
      { job: 'admin.audit-checkpoint', ok: 1 },
    ]);
  });

  it('exports aggregate metrics as CSV, validates names and audits the export', async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO metrics_daily (metric, day, value) VALUES ('groups_created', ?, 2), ('expenses_created', ?, 9)").bind(Math.floor(now / 86_400_000) * 86_400_000, Math.floor(now / 86_400_000) * 86_400_000),
    ]);
    const who = await signedIn('csv@example.com', 'SUPPORT_READONLY');
    const res = await call('/admin-api/v1/insights/export?metrics=groups_created,expenses_created&days=7', { headers: { Cookie: who.cookie } });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toMatch(/text\/csv/);
    const lines = (await res.text()).trim().split('\n');
    expect(lines[0]).toBe('date,groups_created,expenses_created');
    expect(lines[1]).toMatch(/^\d{4}-\d{2}-\d{2},2,9$/);
    expect((await call('/admin-api/v1/insights/export?metrics=a%3Bb', { headers: { Cookie: who.cookie } })).status).toBe(400);
    expect((await call('/admin-api/v1/insights/export', { headers: { Cookie: who.cookie } })).status).toBe(400);
    expect(await auditActions()).toContain('export.metrics');
  });

  it('verifies the audit chain against a checkpoint, and flags a rewritten row', async () => {
    const who = await signedIn('ver@example.com', 'SECURITY_ADMIN');
    const hit = async () => (await (await call('/admin-api/v1/ops/audit-verify', { headers: { Cookie: who.cookie } })).json()) as { ok: boolean; rowsChecked: number; firstBadId: number | null; checkpoint: { ok: boolean } | null };
    const clean = await hit();
    expect(clean).toMatchObject({ ok: true, firstBadId: null });
    expect(clean.rowsChecked).toBeGreaterThan(1);

    await recordJob(adminEnv(), 'admin.audit-checkpoint', () => auditCheckpoint(adminEnv()), () => now);
    expect((await hit()).checkpoint?.ok).toBe(true);

    const row = await env.DB.prepare('SELECT id FROM admin_audit ORDER BY id LIMIT 1').first<{ id: number }>();
    await env.DB.exec('DROP TRIGGER admin_audit_no_update');
    try {
      await env.DB.prepare("UPDATE admin_audit SET action = 'forged' WHERE id = ?").bind(row!.id).run();
      const bad = await hit();
      expect(bad.ok).toBe(false);
      expect(bad.firstBadId).toBe(row!.id);
    } finally {
      await env.DB.exec(UPDATE_TRIGGER);
    }
  });

  it('role-gates the audit verification to SECURITY_ADMIN', async () => {
    const who = await signedIn('op@example.com', 'OPERATIONS_ADMIN');
    expect((await call('/admin-api/v1/ops/audit-verify', { headers: { Cookie: who.cookie } })).status).toBe(403);
  });
});

describe('admin management and in-place re-auth (admin v2, phase 3)', () => {
  const post2 = (path: string, who: { cookie: string; csrf: string }, body: unknown) =>
    call(path, { method: 'POST', headers: { Cookie: who.cookie, Origin: ORIGIN, 'X-CSRF-Token': who.csrf }, body });
  const act = (confirm: string, extra: Record<string, unknown>) => ({ reasonCode: 'OTHER', idempotencyKey: idem(), confirm, ...extra });
  const seedTarget = (id: string, role: string, bound = true) =>
    env.DB.prepare('INSERT INTO admin_users (admin_id, email, google_sub, role, created_at) VALUES (?1, ?2, ?3, ?4, 1)').bind(id, id + '@example.com', bound ? 'sub-' + id : null, role).run();
  const me = async (who: { cookie: string }) => ((await (await call('/admin-api/v1/session', { headers: { Cookie: who.cookie } })).json()) as { admin: { id: string } }).admin.id;

  it('invites an admin without putting the address in the audit trail, and rejects duplicates and bad input', async () => {
    const who = await signedIn('boss@example.com', 'SECURITY_ADMIN');
    const res = await post2('/admin-api/v1/admins/invite', who, act('INVITE', { email: 'New.Admin@Example.com', role: 'SUPPORT_OPERATOR' }));
    expect(res.status).toBe(200);
    const row = await env.DB.prepare("SELECT email, role, google_sub FROM admin_users WHERE email = 'new.admin@example.com'").first<{ role: string; google_sub: string | null }>();
    expect(row).toMatchObject({ role: 'SUPPORT_OPERATOR', google_sub: null });
    const dump = JSON.stringify((await env.DB.prepare("SELECT * FROM admin_audit WHERE action = 'admin.invite'").all()).results);
    expect(dump).not.toMatch(/new\.admin/i);
    expect((await post2('/admin-api/v1/admins/invite', who, act('INVITE', { email: 'new.admin@example.com', role: 'SUPPORT_READONLY' }))).status).toBeGreaterThanOrEqual(400);
    expect((await post2('/admin-api/v1/admins/invite', who, act('INVITE', { email: 'not-an-email', role: 'SUPPORT_READONLY' }))).status).toBe(400);
    expect((await post2('/admin-api/v1/admins/invite', who, act('INVITE', { email: 'x@example.com', role: 'SUPERADMIN' }))).status).toBe(400);
  });

  it('changes a role at once (the live session sees it) and refuses self-changes', async () => {
    const who = await signedIn('boss2@example.com', 'SECURITY_ADMIN');
    await seedTarget('adm_other_01', 'SUPPORT_OPERATOR');
    expect((await post2('/admin-api/v1/admins/role', who, act('CHANGE', { adminId: 'adm_other_01', role: 'OPERATIONS_ADMIN' }))).status).toBe(200);
    expect((await env.DB.prepare("SELECT role FROM admin_users WHERE admin_id = 'adm_other_01'").first<{ role: string }>())!.role).toBe('OPERATIONS_ADMIN');
    const mine = await me(who);
    expect((await post2('/admin-api/v1/admins/role', who, act('CHANGE', { adminId: mine, role: 'SUPPORT_READONLY' }))).status).toBeGreaterThanOrEqual(400);
    expect((await post2('/admin-api/v1/admins/disable', who, act('DISABLE', { adminId: mine }))).status).toBeGreaterThanOrEqual(400);
  });

  it('lets a security admin demote another one, always leaving the acting admin in place', async () => {
    // The actor must itself be an active SECURITY_ADMIN and cannot target itself, so one always remains; assertNotLastSecurity is defence in depth.
    const who = await signedIn('boss3@example.com', 'SECURITY_ADMIN');
    await seedTarget('adm_sec_other', 'SECURITY_ADMIN');
    expect((await post2('/admin-api/v1/admins/role', who, act('CHANGE', { adminId: 'adm_sec_other', role: 'SUPPORT_READONLY' }))).status).toBe(200);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'SECURITY_ADMIN' AND disabled_at IS NULL").first<{ n: number }>())!.n).toBe(1);
  });

  it('disabling an admin ends their sessions', async () => {
    const boss = await signedIn('boss4@example.com', 'SECURITY_ADMIN');
    const other = await signedIn('victim@example.com', 'SUPPORT_OPERATOR');
    const otherId = await me(other);
    expect((await call('/admin-api/v1/session', { headers: { Cookie: other.cookie } })).status).toBe(200);
    expect((await post2('/admin-api/v1/admins/disable', boss, act('DISABLE', { adminId: otherId }))).status).toBe(200);
    expect((await call('/admin-api/v1/session', { headers: { Cookie: other.cookie } })).status).toBe(401);
    expect((await post2('/admin-api/v1/admins/enable', boss, act('ENABLE', { adminId: otherId }))).status).toBe(200);
    expect((await env.DB.prepare('SELECT disabled_at FROM admin_users WHERE admin_id = ?').bind(otherId).first<{ disabled_at: number | null }>())!.disabled_at).toBeNull();
  });

  it('only SECURITY_ADMIN may manage admins, and a stale sign-in must re-authenticate first', async () => {
    const op = await signedIn('ops-only@example.com', 'OPERATIONS_ADMIN');
    expect((await post2('/admin-api/v1/admins/invite', op, act('INVITE', { email: 'a@example.com', role: 'SUPPORT_READONLY' }))).status).toBe(403);
    const boss = await signedIn('boss5@example.com', 'SECURITY_ADMIN');
    now += 20 * 60_000; // past the 15-minute window
    const res = await post2('/admin-api/v1/admins/invite', boss, act('INVITE', { email: 'late@example.com', role: 'SUPPORT_READONLY' }));
    expect(res.status).toBe(403);
    expect(await res.text()).toMatch(/Re-authentication/);
  });
});

describe('in-place re-authentication (admin v2, phase 3)', () => {
  async function reauth(who: { cookie: string }, sub: string, email: string) {
    const start = await call('/admin-api/v1/auth/reauth', { headers: { Cookie: who.cookie } });
    expect(start.status).toBe(302);
    const loc = new URL(start.headers.get('Location')!);
    expect(loc.searchParams.get('prompt')).toBe('login');
    nonce = loc.searchParams.get('nonce')!;
    googleClaims = { sub, email };
    return call(`/admin-api/v1/auth/callback?code=c&state=${loc.searchParams.get('state')}`, { headers: { Cookie: cookieOf(start, ADMIN_FLOW_COOKIE)! } }); // Strict session cookie is not sent on Google's cross-site redirect
  }
  const reauthAt = async () => (await env.DB.prepare('SELECT reauth_at FROM admin_sessions').first<{ reauth_at: number }>())!.reauth_at;

  it('refreshes reauth_at on the same session and unlocks a destructive action', async () => {
    const who = await signedIn('re@example.com', 'SECURITY_ADMIN', 'sub-re');
    const body = { email: 'x@example.com', role: 'SUPPORT_READONLY', reasonCode: 'OTHER', idempotencyKey: 'reauth-key-0001', confirm: 'INVITE' };
    const send = () => call('/admin-api/v1/admins/invite', { method: 'POST', headers: { Cookie: who.cookie, Origin: ORIGIN, 'X-CSRF-Token': who.csrf }, body });
    now += 20 * 60_000;
    expect((await send()).status).toBe(403);
    const res = await reauth(who, 'sub-re', 're@example.com');
    expect(res.status).toBe(302);
    expect(res.headers.get('Location')).toBe('/app/');
    expect(await reauthAt()).toBe(now);
    expect((await send()).status).toBe(200);
    expect(await auditActions()).toContain('auth.reauth');
  });

  it('refuses a different Google account and leaves reauth_at alone', async () => {
    const who = await signedIn('re2@example.com', 'SECURITY_ADMIN', 'sub-re2');
    const before = await reauthAt();
    now += 20 * 60_000;
    const res = await reauth(who, 'sub-someone-else', 'someone@example.com');
    expect(res.status).toBe(401);
    expect(await reauthAt()).toBe(before);
    expect(await auditActions()).toContain('auth.login_denied');
  });

  it('needs a live session to start', async () => {
    expect((await call('/admin-api/v1/auth/reauth')).status).toBe(401);
  });
});

describe('growth and security views (admin v2, phase 2)', () => {
  const DAY = 86_400_000;
  beforeEach(async () => {
    await env.DB.batch(['operations', 'access', 'groups', 'devices', 'account_locks'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  });

  it('retention cohorts count devices by first-seen week and return no ids', async () => {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO groups (group_id, name, description, currency_code, currency_exponent, tz, start_date, created_at, created_by, revision, updated_at, updated_by, next_seq)
        VALUES ('grp_ret_1', 'Secret', 's', 'USD', 2, 'UTC', '2026-01-01', 1, 'uid_ret_1', 1, 1, 'uid_ret_1', 1)`),
      env.DB.prepare(`INSERT INTO devices (uid, created_at, last_seen_at, secret_hash) VALUES ('uid_ret_1', ?, 1, 'h')`).bind(NOW - 2 * DAY),
      env.DB.prepare(`INSERT INTO devices (uid, created_at, last_seen_at, secret_hash) VALUES ('uid_ret_2', ?, 1, 'h')`).bind(NOW - 2 * DAY),
      env.DB.prepare(`INSERT INTO operations (group_id, operation_id, uid, type, request_hash, completed_at) VALUES ('grp_ret_1', 'op1', 'uid_ret_1', 'x', 'h', ?)`).bind(NOW - DAY),
    ]);
    const who = await signedIn('ret@example.com', 'SUPPORT_READONLY');
    const res = await call('/admin-api/v1/insights/retention', { headers: { Cookie: who.cookie } });
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toMatch(/uid_ret|grp_ret|Secret/);
    const { cohorts } = JSON.parse(text) as { cohorts: { size: number; retained: number[] }[] };
    expect(cohorts).toHaveLength(8);
    const last = cohorts[7];
    expect(last.size).toBe(2);
    expect(last.retained).toEqual([1]);
  });

  it('audit log and locks need SECURITY_ADMIN, filter by exact action and stay detail-free', async () => {
    await env.DB.prepare(`INSERT INTO account_locks (uid, locked_at, locked_by, reason_code) VALUES ('uid_locked_1', ?, 'adm1', 'ABUSE')`).bind(NOW).run();
    const low = await signedIn('opsx@example.com', 'OPERATIONS_ADMIN');
    expect((await call('/admin-api/v1/security/audit', { headers: { Cookie: low.cookie } })).status).toBe(403);
    expect((await call('/admin-api/v1/security/locks', { headers: { Cookie: low.cookie } })).status).toBe(403);
    const sec = await signedIn('secx@example.com', 'SECURITY_ADMIN');
    const locks = await (await call('/admin-api/v1/security/locks', { headers: { Cookie: sec.cookie } })).json() as { locks: { uid: string; reasonCode: string }[] };
    expect(locks.locks).toEqual([expect.objectContaining({ uid: 'uid_locked_1', reasonCode: 'ABUSE' })]);
    const text = await (await call('/admin-api/v1/security/audit?action=list.locks', { headers: { Cookie: sec.cookie } })).text();
    expect(text).not.toMatch(/before|after/i);
    const body = JSON.parse(text) as { rows: { action: string }[] };
    expect(body.rows.length).toBeGreaterThan(0);
    expect(body.rows.every((r) => r.action === 'list.locks')).toBe(true);
    expect((await call('/admin-api/v1/security/audit?action=x%27%3B--', { headers: { Cookie: sec.cookie } })).status).toBe(400);
    expect(await auditActions()).toEqual(expect.arrayContaining(['list.locks', 'view.audit-log']));
  });
});

// docs/PROJECT_REVIEW_2026-11-11.md findings 1, 2 and 4: the handlers are called directly so a test can step between
// one request's reads and its commit, which HTTP calls through a serialised D1 cannot do.
describe('admin actions commit atomically (review 2026-11-11)', () => {
  const sessionOf = (adminId: string, role: AdminRole = 'SECURITY_ADMIN'): AdminSession =>
    ({ adminId, email: adminId + '@example.com', role, sessionHash: 'h-' + adminId, reauthAt: now, expiresAt: now + 3_600_000 });
  const seedSec = (id: string, role = 'SECURITY_ADMIN') =>
    env.DB.prepare('INSERT INTO admin_users (admin_id, email, google_sub, role, created_at) VALUES (?1, ?2, ?3, ?4, 1)').bind(id, id + '@example.com', 'sub-' + id, role).run();
  const activeSecurity = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_users WHERE role = 'SECURITY_ADMIN' AND disabled_at IS NULL AND google_sub IS NOT NULL").first<{ n: number }>())!.n;
  const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())!.n;
  /** An env whose first batch() first runs `before` to completion: the other request commits between this one's reads and its writes. */
  const interleaved = (before: () => Promise<unknown>): AdminEnv => {
    let fired = false;
    const db = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === 'batch') return async (stmts: D1PreparedStatement[]) => {
          if (!fired) { fired = true; await before(); }
          return target.batch(stmts);
        };
        const v = Reflect.get(target, prop);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    return { ...adminEnv(), DB: db };
  };
  const act = (confirm: string, extra: Record<string, unknown>) => ({ reasonCode: 'OTHER', idempotencyKey: idem(), confirm, ...extra });

  beforeEach(async () => {
    await env.DB.batch(['account_locks', 'admin_idempotency', 'web_sessions', 'native_sessions'].map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  });

  it('two security admins demoting each other at once leave one security admin', async () => {
    await seedSec('adm_sec_aaaa'); await seedSec('adm_sec_bbbb');
    const aDemotesB = () => setAdminRole(adminEnv(), sessionOf('adm_sec_aaaa'), act('CHANGE', { adminId: 'adm_sec_bbbb', role: 'SUPPORT_READONLY' }), now, 'r-a');
    const bDemotesA = setAdminRole(interleaved(aDemotesB), sessionOf('adm_sec_bbbb'), act('CHANGE', { adminId: 'adm_sec_aaaa', role: 'SUPPORT_READONLY' }), now, 'r-b');
    await expect(bDemotesA).rejects.toMatchObject({ code: 'ACCESS_DENIED' });
    expect(await activeSecurity()).toBe(1);
    expect((await env.DB.prepare("SELECT role FROM admin_users WHERE admin_id = 'adm_sec_aaaa'").first<{ role: string }>())!.role).toBe('SECURITY_ADMIN');
    expect(await auditActions()).toEqual(['admin.role']); // only the winner's change is recorded
  });

  it('a demote racing a disable (and a disable racing a disable) leave one security admin', async () => {
    await seedSec('adm_sec_cccc'); await seedSec('adm_sec_dddd');
    const cDisablesD = () => setAdminDisabled(adminEnv(), sessionOf('adm_sec_cccc'), act('DISABLE', { adminId: 'adm_sec_dddd' }), now, 'r-c', true);
    await expect(setAdminRole(interleaved(cDisablesD), sessionOf('adm_sec_dddd'), act('CHANGE', { adminId: 'adm_sec_cccc', role: 'SUPPORT_READONLY' }), now, 'r-d'))
      .rejects.toMatchObject({ code: 'ACCESS_DENIED' });
    expect(await activeSecurity()).toBe(1);

    await seedSec('adm_sec_eeee');
    const cDisablesE = () => setAdminDisabled(adminEnv(), sessionOf('adm_sec_cccc'), act('DISABLE', { adminId: 'adm_sec_eeee' }), now, 'r-c2', true);
    await expect(setAdminDisabled(interleaved(cDisablesE), sessionOf('adm_sec_eeee'), act('DISABLE', { adminId: 'adm_sec_cccc' }), now, 'r-e', true))
      .rejects.toMatchObject({ code: 'ACCESS_DENIED' });
    expect(await activeSecurity()).toBe(1);
  });

  it('the in-batch guard holds even if the early check is passed by stale reads', async () => {
    // B's own live-role read happens before A's commit; only the guards inside B's batch can stop it.
    await seedSec('adm_sec_ffff'); await seedSec('adm_sec_gggg');
    const db = env.DB;
    const aDemotes = db.prepare("UPDATE admin_users SET role = 'SUPPORT_READONLY' WHERE admin_id = 'adm_sec_gggg'");
    const bEnv = interleaved(() => aDemotes.run());
    await expect(setAdminRole(bEnv, sessionOf('adm_sec_gggg'), act('CHANGE', { adminId: 'adm_sec_ffff', role: 'SUPPORT_READONLY' }), now, 'r-g'))
      .rejects.toMatchObject({ code: 'ACCESS_DENIED' }); // the retry sees B's role changed
    expect(await activeSecurity()).toBe(1);
  });

  it('a failed audit write leaves no lock, no session revoke and no idempotency record', async () => {
    await seedSec('adm_sec_hhhh');
    await env.DB.prepare('INSERT INTO web_sessions (session_id_hash, uid, created_at, last_seen_at, expires_at, absolute_expires_at) VALUES (?1, ?2, ?3, ?3, ?4, ?4)')
      .bind('wsh_audit_fail_1', 'uid_audit_fail', now, now + 86_400_000).run();
    await env.DB.exec("CREATE TRIGGER test_audit_fail BEFORE INSERT ON admin_audit BEGIN SELECT RAISE(ABORT, 'injected audit failure'); END");
    try {
      await expect(lockAccount(adminEnv(), sessionOf('adm_sec_hhhh'), act('LOCK', { uid: 'uid_audit_fail' }), now, 'r-h')).rejects.toBeTruthy();
    } finally {
      await env.DB.exec('DROP TRIGGER test_audit_fail');
    }
    expect(await count("SELECT COUNT(*) AS n FROM account_locks WHERE uid = 'uid_audit_fail'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM web_sessions WHERE uid = 'uid_audit_fail' AND revoked_at IS NOT NULL")).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM admin_idempotency')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM admin_audit')).toBe(0);
  });

  it('refuses a key reused for another target instead of replaying the first result', async () => {
    await seedSec('adm_sec_iiii');
    const s = sessionOf('adm_sec_iiii');
    const key = 'reuse-key-0001';
    const lockA = { reasonCode: 'OTHER', idempotencyKey: key, confirm: 'LOCK', uid: 'uid_target_aaa' };
    expect(await lockAccount(adminEnv(), s, lockA, now, 'r-1')).toMatchObject({ uid: 'uid_target_aaa', locked: true });
    // The same key and body replays without a second audit row.
    expect(await lockAccount(adminEnv(), s, { ...lockA }, now, 'r-2')).toMatchObject({ uid: 'uid_target_aaa' });
    expect(await count('SELECT COUNT(*) AS n FROM admin_audit')).toBe(1);
    // The same key for account B (or a different reason) is refused, and B stays unlocked.
    await expect(lockAccount(adminEnv(), s, { ...lockA, uid: 'uid_target_bbb' }, now, 'r-3')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    await expect(lockAccount(adminEnv(), s, { ...lockA, reasonCode: 'ABUSE' }, now, 'r-4')).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(await count("SELECT COUNT(*) AS n FROM account_locks WHERE uid = 'uid_target_bbb'")).toBe(0);
  });

  it('two simultaneous calls with one key execute once and both get its result', async () => {
    await seedSec('adm_sec_jjjj');
    const s = sessionOf('adm_sec_jjjj');
    const body = { reasonCode: 'OTHER', idempotencyKey: 'twin-key-0001', confirm: 'LOCK', uid: 'uid_twin_target' };
    // The second request reads "no key yet" and then the first commits before its batch.
    const first = () => lockAccount(adminEnv(), s, { ...body }, now, 'r-first');
    const second = await lockAccount(interleaved(first), s, { ...body }, now, 'r-second');
    expect(second).toMatchObject({ uid: 'uid_twin_target', locked: true });
    expect(await count("SELECT COUNT(*) AS n FROM admin_audit WHERE action = 'account.lock'")).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM admin_idempotency')).toBe(1);
  });

  it('an expired key record gives way to a new action under the same key', async () => {
    await seedSec('adm_sec_kkkk');
    await env.DB.prepare('INSERT INTO admin_idempotency (idem_key, admin_id, action, result_json, expires_at) VALUES (?, ?, ?, ?, ?)').bind('old-key-00001', 'adm_sec_kkkk', 'account.lock', '{}', now - 1).run();
    expect(await lockAccount(adminEnv(), sessionOf('adm_sec_kkkk'), { reasonCode: 'OTHER', idempotencyKey: 'old-key-00001', confirm: 'LOCK', uid: 'uid_fresh_target' }, now, 'r-k'))
      .toMatchObject({ uid: 'uid_fresh_target', locked: true });
    expect(await count("SELECT COUNT(*) AS n FROM account_locks WHERE uid = 'uid_fresh_target'")).toBe(1);
  });
});

describe('analytics access and monitoring', () => {
  const website = '/admin-api/v1/insights/website';
  const denials = '/admin-api/v1/security/sign-in-denials';

  it('requires Access, an enabled admin session, the operations role and a matching Access identity for website reports', async () => {
    expect((await call(website, { access: null })).status).toBe(403);
    expect((await call(website)).status).toBe(401);
    const support = await signedIn('help@example.com', 'SUPPORT_READONLY');
    expect((await call(website, { headers: { Cookie: support.cookie }, access: await accessToken({ email: 'help@example.com' }) })).status).toBe(403);
    const operator = await signedIn('owner@example.com', 'OPERATIONS_ADMIN');
    const headers = { Cookie: operator.cookie };
    expect((await call(website, { headers, access: await accessToken({ email: 'other@example.com' }) })).status).toBe(403);
    expect((await call(website, { headers, access: await accessToken({ email: undefined }) })).status).toBe(403);
    expect((await call(website + '?days=365', { headers })).status).toBe(400);
    const response = await call(website + '?days=30', { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.json()).toEqual({ status: 'not_configured' });
    for (let i = 0; i < 19; i++) expect((await call(website, { headers })).status).toBe(200);
    expect((await call(website, { headers })).status).toBe(429);
    const limiter = await env.DB.prepare("SELECT key FROM rate_limits WHERE key LIKE 'admin-website:%'").first<{ key: string }>();
    expect(limiter?.key).toBe(`admin-website:${await sha256Hex('a_owner')}`);
    await env.DB.prepare("UPDATE admin_users SET disabled_at = ? WHERE admin_id = 'a_owner'").bind(now).run();
    expect((await call(website, { headers })).status).toBe(401);
  });

  it('shows security admins aggregate recorded login denials scoped to the stated windows', async () => {
    const support = await signedIn('help@example.com', 'SUPPORT_READONLY');
    expect((await call(denials, { headers: { Cookie: support.cookie }, access: await accessToken({ email: 'help@example.com' }) })).status).toBe(403);
    const security = await signedIn();
    const headers = { Cookie: security.cookie };
    const read = async () => (await call(denials, { headers })).json();
    expect(await read()).toEqual({ last24h: 0, last7d: 0 });
    const clock = now;
    for (const offset of [-8, -3, 0, 1]) {
      now = clock + offset * 86_400_000;
      expect((await call('/admin-api/v1/auth/callback')).status).toBe(401);
    }
    now = clock;
    expect(await read()).toEqual({ last24h: 1, last7d: 2 });
  });

  it('keeps missing days absent and excludes today from completed app adoption trends', async () => {
    const who = await signedIn();
    const headers = { Cookie: who.cookie };
    const day = 86_400_000;
    const today = Math.floor(now / day) * day;
    for (const [offset, value] of [[-8, 100], [-7, 2], [-1, 4], [0, 6]]) {
      await env.DB.prepare("INSERT INTO metrics_daily (metric, day, value) VALUES ('adoption_test', ?, ?)").bind(today + offset * day, value).run();
    }
    const response = await call('/admin-api/v1/insights/timeseries?metric=adoption_test&days=7&complete=1', { headers });
    expect(await response.json()).toEqual({ metric: 'adoption_test', days: 7, points: [{ day: today - 7 * day, value: 2 }, { day: today - day, value: 4 }] });
  });
});
