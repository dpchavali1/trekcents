import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { signToken, verifyToken } from '../src/jwt';
import { tokenKeys } from '../src/env';
import { requireAccess, WRITE } from '../src/access';
import { rateLimit, REFRESH_PER_CREDENTIAL, REFRESH_PER_IP } from '../src/ratelimit';
import { createNativeSession } from '../src/nativeSession';

const post = (path: string, body: unknown, token?: string, ip = '1.1.1.1') =>
  SELF.fetch(`https://api.test${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'CF-Connecting-IP': ip, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
const data = async (r: Response) => ((await r.json()) as { data: Record<string, any> }).data;
const errorCode = async (r: Response) => ((await r.json()) as { error: { details: { code: string } } }).error.details.code;

describe('device auth', () => {
  it('register returns a uid, secret and a token that /v1/me accepts', async () => {
    const reg = await data(await post('/v1/auth/register', {}));
    expect(reg.uid).toMatch(/^[0-9a-f-]{36}$/);
    expect(reg.deviceSecret.length).toBeGreaterThan(30);
    const me = await SELF.fetch('https://api.test/v1/me', { headers: { Authorization: `Bearer ${reg.accessToken}` } });
    expect(await data(me)).toEqual({ uid: reg.uid });
  });

  it('the secret is stored hashed, never in clear', async () => {
    const reg = await data(await post('/v1/auth/register', {}, undefined, '2.2.2.2'));
    const row = await env.DB.prepare('SELECT secret_hash FROM devices WHERE uid = ?').bind(reg.uid).first<{ secret_hash: string }>();
    expect(row!.secret_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.secret_hash).not.toContain(reg.deviceSecret);
  });

  it('missing, malformed and forged tokens are AUTH_REQUIRED', async () => {
    const r1 = await post('/v1/call/v2CreateGroup', {});
    expect(r1.status).toBe(401); expect(await errorCode(r1)).toBe('AUTH_REQUIRED');
    expect(await errorCode(await post('/v1/call/v2CreateGroup', {}, 'not.a.jwt'))).toBe('AUTH_REQUIRED');
    const forged = (await signToken('someone', { ...tokenKeys(env), secrets: ['another-secret-another-secret-12345'] }, Date.now())).token;
    expect(await errorCode(await post('/v1/call/v2CreateGroup', {}, forged))).toBe('AUTH_REQUIRED');
  });

  it('an expired token is rejected, and a tampered payload fails the signature', async () => {
    const secrets = tokenKeys(env);
    const old = await signToken('u1', secrets, Date.now() - 2 * 3600_000);
    expect(await verifyToken(old.token, secrets, Date.now())).toBeNull();
    const fresh = await signToken('u1', secrets, Date.now());
    expect(await verifyToken(fresh.token, secrets, Date.now())).toBe('u1');
    const [h, , s] = fresh.token.split('.');
    const evil = btoa(JSON.stringify({ sub: 'admin', exp: 9999999999 })).replace(/=+$/, '');
    expect(await verifyToken(`${h}.${evil}.${s}`, secrets, Date.now())).toBeNull();
  });

  it('a token signed with the previous secret still verifies during rotation', async () => {
    const keys = tokenKeys(env);
    const t = await signToken('u9', { ...keys, secrets: ['old-secret-old-secret-old-secret-123'] }, Date.now());
    expect(await verifyToken(t.token, { ...keys, secrets: [env.JWT_SECRET, 'old-secret-old-secret-old-secret-123'] }, Date.now())).toBe('u9');
  });

  it('refresh works with the right secret and fails alike for a wrong secret or unknown uid', async () => {
    const reg = await data(await post('/v1/auth/register', {}, undefined, '3.3.3.3'));
    const ok = await post('/v1/auth/refresh', { uid: reg.uid, deviceSecret: reg.deviceSecret });
    expect((await data(ok)).uid).toBe(reg.uid);
    const wrong = await post('/v1/auth/refresh', { uid: reg.uid, deviceSecret: 'nope' });
    const unknown = await post('/v1/auth/refresh', { uid: 'ghost', deviceSecret: reg.deviceSecret });
    expect(wrong.status).toBe(401); expect(unknown.status).toBe(401);
    expect(await errorCode(wrong)).toBe('AUTH_REQUIRED'); expect(await errorCode(unknown)).toBe('AUTH_REQUIRED');
    expect(await errorCode(await post('/v1/auth/refresh', { uid: 5 }))).toBe('INVALID_ARGUMENT');
  });

  // docs/REFRESH_LOOP_PROGRESS.md: one stuck client behind a shared (CGNAT or home) IP must not lock out the others.
  const saturate = (key: string, count: number) =>
    env.DB.prepare('INSERT OR REPLACE INTO rate_limits (key, window_start, count) VALUES (?, ?, ?)').bind(key, Date.now(), count).run();

  it('refresh is limited per device, so one device at its limit leaves others on the same IP alone', async () => {
    const a = await data(await post('/v1/auth/register', {}, undefined, '6.6.6.1'));
    const b = await data(await post('/v1/auth/register', {}, undefined, '6.6.6.2'));
    await saturate(`refresh-cred:device:${a.uid}`, REFRESH_PER_CREDENTIAL);
    const stuck = await post('/v1/auth/refresh', { uid: a.uid, deviceSecret: a.deviceSecret }, undefined, '6.6.6.6');
    expect(stuck.status).toBe(429); expect(await errorCode(stuck)).toBe('RATE_LIMITED');
    const other = await post('/v1/auth/refresh', { uid: b.uid, deviceSecret: b.deviceSecret }, undefined, '6.6.6.6');
    expect((await data(other)).uid).toBe(b.uid);
  });

  it('wrong-secret refreshes for a known uid do not use up that device\'s bucket', async () => {
    const victim = await data(await post('/v1/auth/register', {}, undefined, '6.6.9.1'));
    await saturate(`refresh-cred:device:${victim.uid}`, REFRESH_PER_CREDENTIAL - 1);
    for (let i = 0; i < 3; i++) {
      expect(await errorCode(await post('/v1/auth/refresh', { uid: victim.uid, deviceSecret: 'guess' }, undefined, '6.6.9.9'))).toBe('AUTH_REQUIRED');
    }
    expect((await data(await post('/v1/auth/refresh', { uid: victim.uid, deviceSecret: victim.deviceSecret }, undefined, '6.6.9.2'))).uid).toBe(victim.uid);
  });

  it('wrong-token session refreshes do not use up that session\'s bucket', async () => {
    const victim = await createNativeSession(env, 'acct-rl-3', 'email', Date.now());
    await saturate(`refresh-cred:session:${victim.sessionId}`, REFRESH_PER_CREDENTIAL - 1);
    for (let i = 0; i < 3; i++) {
      expect(await errorCode(await post('/v1/auth/session/refresh', { sessionId: victim.sessionId, refreshToken: 'guess' }, undefined, '6.6.10.9'))).toBe('AUTH_REQUIRED');
    }
    const ok = await post('/v1/auth/session/refresh', { sessionId: victim.sessionId, refreshToken: victim.refreshToken }, undefined, '6.6.10.2');
    expect((await data(ok)).sessionId).toBe(victim.sessionId);
  });

  it('a rate-limited session refresh does not rotate the secret', async () => {
    const one = await createNativeSession(env, 'acct-rl-4', 'email', Date.now());
    await saturate(`refresh-cred:session:${one.sessionId}`, REFRESH_PER_CREDENTIAL);
    expect(await errorCode(await post('/v1/auth/session/refresh', { sessionId: one.sessionId, refreshToken: one.refreshToken }, undefined, '6.6.11.1'))).toBe('RATE_LIMITED');
    await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(`refresh-cred:session:${one.sessionId}`).run();
    const ok = await post('/v1/auth/session/refresh', { sessionId: one.sessionId, refreshToken: one.refreshToken }, undefined, '6.6.11.1');
    expect((await data(ok)).sessionId).toBe(one.sessionId); // the same secret still works: nothing was rotated or revoked
  });

  it('native session refresh is limited per session', async () => {
    const one = await createNativeSession(env, 'acct-rl-1', 'email', Date.now());
    const two = await createNativeSession(env, 'acct-rl-2', 'email', Date.now());
    await saturate(`refresh-cred:session:${one.sessionId}`, REFRESH_PER_CREDENTIAL);
    const stuck = await post('/v1/auth/session/refresh', { sessionId: one.sessionId, refreshToken: one.refreshToken }, undefined, '6.6.7.7');
    expect(await errorCode(stuck)).toBe('RATE_LIMITED');
    const other = await post('/v1/auth/session/refresh', { sessionId: two.sessionId, refreshToken: two.refreshToken }, undefined, '6.6.7.7');
    expect((await data(other)).sessionId).toBe(two.sessionId);
  });

  it('a much higher per-IP refresh ceiling still stops abuse from one address', async () => {
    expect(REFRESH_PER_IP).toBeGreaterThanOrEqual(10 * REFRESH_PER_CREDENTIAL);
    const reg = await data(await post('/v1/auth/register', {}, undefined, '6.6.8.1'));
    await saturate('refresh:6.6.8.8', REFRESH_PER_IP);
    expect(await errorCode(await post('/v1/auth/refresh', { uid: reg.uid, deviceSecret: reg.deviceSecret }, undefined, '6.6.8.8'))).toBe('RATE_LIMITED');
  });

  it('registration is rate limited per IP', async () => {
    let last = 200;
    for (let i = 0; i < 21; i++) last = (await post('/v1/auth/register', {}, undefined, '9.9.9.9')).status;
    expect(last).toBe(429);
  });
});

describe('router', () => {
  it('unknown routes are 404 and unknown commands (authenticated) are not found', async () => {
    expect((await SELF.fetch('https://api.test/v1/nope')).status).toBe(404);
    const reg = await data(await post('/v1/auth/register', {}, undefined, '4.4.4.4'));
    const r = await post('/v1/call/doesNotExist', {}, reg.accessToken);
    expect(r.status).toBe(404);
    const proto = await post('/v1/call/constructor', {}, reg.accessToken);
    expect(proto.status).toBe(404);
  });
  it('a non-JSON body is INVALID_ARGUMENT', async () => {
    const reg = await data(await post('/v1/auth/register', {}, undefined, '5.5.5.5'));
    const r = await SELF.fetch('https://api.test/v1/auth/refresh', { method: 'POST', body: 'x{' });
    expect(r.status).toBe(400);
    void reg;
  });
});

describe('requireAccess', () => {
  const grant = (uid: string, role: string, revokedAt: number | null = null) =>
    env.DB.prepare('INSERT INTO access (group_id, uid, role, joined_at, revoked_at, revision, updated_at, updated_by) VALUES (?, ?, ?, 1, ?, 1, 1, ?)')
      .bind('g1', uid, role, revokedAt, uid).run();
  const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e) => e.code as string);

  it('answers ACCESS_DENIED for strangers and unknown groups alike, and enforces role and revocation', async () => {
    await grant('owner1', 'owner'); await grant('viewer1', 'viewer'); await grant('gone1', 'editor', 5);
    expect(await code(requireAccess(env.DB, 'owner1', 'g1', WRITE))).toBe('ok');
    expect(await code(requireAccess(env.DB, 'stranger', 'g1', WRITE))).toBe('ACCESS_DENIED');
    expect(await code(requireAccess(env.DB, 'owner1', 'no-such-group', WRITE))).toBe('ACCESS_DENIED');
    expect(await code(requireAccess(env.DB, 'viewer1', 'g1', WRITE))).toBe('ROLE_FORBIDDEN');
    expect(await code(requireAccess(env.DB, 'gone1', 'g1', WRITE))).toBe('ACCESS_REVOKED');
    expect(await code(requireAccess(env.DB, 'owner1', '../etc', WRITE))).toBe('INVALID_ARGUMENT');
  });
});

describe('rateLimit', () => {
  it('allows up to the limit, blocks the next, and resets after the window', async () => {
    for (let i = 0; i < 3; i++) await rateLimit(env.DB, 'k', 3, 1000, 10_000);
    await expect(rateLimit(env.DB, 'k', 3, 1000, 10_500)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(rateLimit(env.DB, 'k', 3, 1000, 11_001)).resolves.toBeUndefined();
  });

  it('does not count attempts already over the limit', async () => {
    for (let i = 0; i < 2; i++) await rateLimit(env.DB, 'k2', 2, 1000, 10_000);
    for (let i = 0; i < 5; i++) await expect(rateLimit(env.DB, 'k2', 2, 1000, 10_100)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    const row = await env.DB.prepare("SELECT count FROM rate_limits WHERE key = 'k2'").first<{ count: number }>();
    expect(row!.count).toBe(3);
  });
});
