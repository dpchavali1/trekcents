// Account recovery: a signed-in web account mints a short-lived single-use code; a fresh install redeems it and takes over
// that account's uid with a new device secret (the old one stops working). Mirrors link.test.ts.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { outbox } from '../src/webauth/email';
import { createRecoveryCode, recoverAccount } from '../src/webauth/recovery';
import { raceBeforeWrite } from './race';

const ORIGIN = 'https://app.test';
let n = Math.floor(Math.random() * 1e7);
const next = () => ++n;
const ipOf = () => `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
const pair = (c: string) => c.split(';')[0];

interface Phone { uid: string; token: string; secret: string; ip: string }
async function phone(): Promise<Phone> {
  const ip = ipOf();
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, secret: d.deviceSecret, ip };
}
async function phoneCall(p: Phone, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${p.token}`, 'CF-Connecting-IP': p.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
}
const refresh = async (uid: string, deviceSecret: string) => {
  const r = await SELF.fetch('https://api.test/v1/auth/refresh', { method: 'POST', headers: { 'CF-Connecting-IP': ipOf() }, body: JSON.stringify({ uid, deviceSecret }) });
  return r.status;
};
const group = (id: string) => ({
  operationId: `op-${next()}`, groupId: id, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
  participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }], creatorParticipantId: 'pA',
});

interface Web { cookie: string; csrf: string; uid: string; ip: string }
async function webUser(opts: { google?: boolean } = {}): Promise<Web> {
  const ip = ipOf(); const email = `rec${next()}@example.test`;
  const start = await SELF.fetch(`${ORIGIN}/api/v1/auth/email/start`, { method: 'POST', headers: { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
  const sent = outbox.filter((m) => m.to === email);
  const code = sent.at(-1)!.code;
  const res = await SELF.fetch(`${ORIGIN}/api/v1/auth/email/verify`, { method: 'POST', headers: { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, code }) });
  const body = (await res.json()) as any;
  if (res.status !== 200) throw new Error(`webUser sign-in failed: start=${start.status} sent=${sent.length} email=${email} ip=${ip} verify=${res.status} ${JSON.stringify(body.error ?? body)}`);
  const d = body.data;
  // Codes are only for accounts without email sign-in (2.7): a Google-only web login, which a phone can't use yet.
  if (opts.google !== false) await env.DB.prepare("UPDATE web_identities SET provider = 'google', provider_subject = 'g-' || identity_id WHERE uid = ?").bind(d.uid).run();
  return { cookie: pair(res.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!), csrf: d.csrfToken, uid: d.uid, ip };
}
function webApi(w: Web, method: string, path: string, body?: unknown, o: { csrf?: string | null } = {}) {
  const h: Record<string, string> = { 'CF-Connecting-IP': w.ip, Cookie: w.cookie, 'X-Expected-Account': w.uid };
  if (method !== 'GET') { h.Origin = ORIGIN; h['Content-Type'] = 'application/json'; }
  if (o.csrf !== null) h['X-TrekCents-CSRF'] = o.csrf ?? w.csrf;
  return SELF.fetch(`${ORIGIN}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}
const mint = async (w: Web) => {
  const r = await webApi(w, 'POST', '/api/v1/auth/recovery-code', {});
  const j = (await r.json()) as any;
  return { status: r.status, code: j.data?.code as string, expiresAt: j.data?.expiresAt as number, error: j.error?.details?.code };
};
const recover = (p: Phone, code: string) => phoneCall(p, 'v2RecoverAccount', { code });
// An account that owns a group, as a phone with a linked web login would after link: web uid owns it.
async function accountWithGroup() {
  const w = await webUser();
  const gid = `g${next()}`;
  const r = await webApi(w, 'POST', '/api/v1/call/v2CreateGroup', group(gid));
  expect(r.status).toBe(200);
  return { w, gid };
}
const groupIdsOf = async (uid: string) => (await env.DB.prepare('SELECT group_id FROM access WHERE uid = ? AND revoked_at IS NULL').bind(uid).all<{ group_id: string }>()).results.map((r) => r.group_id);

describe('POST /api/v1/auth/recovery-code', () => {
  it('returns an 8-digit code that expires in about five minutes and stores only its hash', async () => {
    const { w } = await accountWithGroup();
    const r = await mint(w);
    expect(r.status).toBe(200);
    expect(r.code).toMatch(/^\d{8}$/);
    expect(r.expiresAt - Date.now()).toBeGreaterThan(4 * 60_000);
    expect(r.expiresAt - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    const rows = await env.DB.prepare('SELECT * FROM recovery_codes WHERE uid = ?').bind(w.uid).all();
    expect(rows.results).toHaveLength(1);
    expect(JSON.stringify(rows.results)).not.toContain(r.code);
  });

  it('replaces the account\'s earlier unused code', async () => {
    const { w } = await accountWithGroup();
    const first = (await mint(w)).code; const second = (await mint(w)).code;
    const p = await phone();
    if (first !== second) expect((await recover(p, first)).code).toBe('RECOVERY_CODE_INVALID');
    expect((await recover(p, second)).status).toBe(200);
  });

  it('needs a signed-in session and the CSRF header', async () => {
    const { w } = await accountWithGroup();
    expect((await webApi(w, 'POST', '/api/v1/auth/recovery-code', {}, { csrf: null })).status).toBe(403);
    const anon = await SELF.fetch(`${ORIGIN}/api/v1/auth/recovery-code`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: '{}' });
    expect(anon.status).toBe(401);
  });

  it('is rate limited per account', async () => {
    const { w } = await accountWithGroup();
    for (let i = 0; i < 10; i++) expect((await mint(w)).status).toBe(200);
    expect((await mint(w)).status).toBe(429);
  });
});

describe('v2RecoverAccount', () => {
  it('gives the fresh install the account\'s uid, groups and a working secret', async () => {
    const { w, gid } = await accountWithGroup();
    const fresh = await phone();
    const { code } = await mint(w);
    const r = await recover(fresh, code);
    expect(r.status).toBe(200);
    expect(r.data.uid).toBe(w.uid);
    expect(r.data.accessToken).toBeTruthy();
    expect(await groupIdsOf(w.uid)).toEqual([gid]);
    expect(await refresh(w.uid, r.data.deviceSecret)).toBe(200);
    const me = await SELF.fetch('https://api.test/v1/me', { headers: { Authorization: `Bearer ${r.data.accessToken}`, 'CF-Connecting-IP': fresh.ip } });
    expect(((await me.json()) as any).data.uid).toBe(w.uid);
  });

  it('revokes the old device secret', async () => {
    const old = await phone();
    const w = await webUser();
    // The account is the old phone: put the web login on its uid, as linking does.
    await env.DB.prepare('UPDATE web_identities SET uid = ? WHERE uid = ?').bind(old.uid, w.uid).run();
    await env.DB.prepare('UPDATE web_sessions SET uid = ? WHERE uid = ?').bind(old.uid, w.uid).run();
    const { code } = await mint({ ...w, uid: old.uid });
    const fresh = await phone();
    const r = await recover(fresh, code);
    expect(r.status).toBe(200);
    expect(r.data.uid).toBe(old.uid);
    expect(await refresh(old.uid, old.secret)).toBe(401);
    expect(await refresh(old.uid, r.data.deviceSecret)).toBe(200);
  });

  it('is single use', async () => {
    const { w } = await accountWithGroup();
    const { code } = await mint(w);
    expect((await recover(await phone(), code)).status).toBe(200);
    expect((await recover(await phone(), code)).code).toBe('RECOVERY_CODE_INVALID');
  });

  it('rejects an expired code and a code that never existed', async () => {
    const { w } = await accountWithGroup();
    const { code } = await mint(w);
    await env.DB.prepare('UPDATE recovery_codes SET expires_at = ? WHERE uid = ?').bind(Date.now() - 1000, w.uid).run();
    expect((await recover(await phone(), code)).code).toBe('RECOVERY_CODE_INVALID');
    expect((await recover(await phone(), '00000000')).code).toBe('RECOVERY_CODE_INVALID');
  });

  it('refuses a malformed code', async () => {
    expect((await recover(await phone(), 'abc')).code).toBe('INVALID_ARGUMENT');
  });

  it('does not accept a phone-to-web link code', async () => {
    const p = await phone();
    const linkCode = (await phoneCall(p, 'v2CreateWebLinkCode', {})).data.code as string;
    expect((await recover(await phone(), linkCode)).code).toBe('RECOVERY_CODE_INVALID');
  });

  it('refuses a caller that already made a group, keeps both accounts apart, and leaves the code usable', async () => {
    const { w, gid } = await accountWithGroup();
    const used = await phone();
    const mine = `g${next()}`;
    expect((await phoneCall(used, 'v2CreateGroup', group(mine))).status).toBe(200);
    const { code } = await mint(w);
    expect((await recover(used, code)).code).toBe('IDENTITY_IN_USE');
    expect(await groupIdsOf(w.uid)).toEqual([gid]);
    expect(await groupIdsOf(used.uid)).toEqual([mine]);
    expect(await refresh(used.uid, used.secret)).toBe(200);
    // The same code works from a fresh install, which can no longer sign in as itself afterwards.
    const fresh = await phone();
    expect((await recover(fresh, code)).status).toBe(200);
    expect(await refresh(fresh.uid, fresh.secret)).toBe(401);
  });

  it('moves push tokens to the account and drops the old device\'s', async () => {
    const { w } = await accountWithGroup();
    await env.DB.prepare('INSERT INTO push_tokens (token, uid, updated_at) VALUES (?, ?, 1)').bind(`old${next()}`, w.uid).run();
    const fresh = await phone();
    const tok = `new${next()}`;
    await env.DB.prepare('INSERT INTO push_tokens (token, uid, updated_at) VALUES (?, ?, 1)').bind(tok, fresh.uid).run();
    await recover(fresh, (await mint(w)).code);
    const rows = (await env.DB.prepare('SELECT token FROM push_tokens WHERE uid = ?').bind(w.uid).all<{ token: string }>()).results;
    expect(rows.map((r) => r.token)).toEqual([tok]);
  });

  it('rejects a code replaced between its lookup and the transaction, and changes nothing', async () => {
    const { w } = await accountWithGroup();
    const { code } = await mint(w);
    const fresh = await phone();
    const racing = raceBeforeWrite(env, () => createRecoveryCode(env, w.uid, Date.now()));
    await expect(recoverAccount(racing, fresh.uid, { code }, Date.now(), fresh.ip)).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
    expect(await refresh(fresh.uid, fresh.secret)).toBe(200);
    expect(await env.DB.prepare('SELECT 1 AS x FROM devices WHERE uid = ?').bind(w.uid).first()).toBeNull();
  });

  it('lets exactly one of two simultaneous redeems win', async () => {
    const { w } = await accountWithGroup();
    const { code } = await mint(w);
    const a = await phone(); const b = await phone();
    const results = await Promise.all([recover(a, code), recover(b, code)]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.code === 'RECOVERY_CODE_INVALID')).toHaveLength(1);
  });

  it('is rate limited per caller', async () => {
    const p = await phone();
    for (let i = 0; i < 5; i++) expect((await recover(p, '00000000')).code).toBe('RECOVERY_CODE_INVALID');
    expect((await recover(p, '00000000')).status).toBe(429);
  });
});

describe('2.7 recovery codes only for accounts without email sign-in', () => {
  const on = { ...env, REQUIRE_SIGN_IN: 'on' };
  const errorCode = (p: Promise<unknown>) => p.then(() => 'OK', (e: any) => e?.details?.code ?? e?.code ?? String(e));

  it('an account with email sign-in gets no code: the new phone signs in with that address', async () => {
    const w = await webUser({ google: false });
    expect((await mint(w)).error).toBe('USE_EMAIL_SIGN_IN');
  });

  it('a code made before the account added email is refused and stays unused', async () => {
    const { w } = await accountWithGroup();
    const { code } = await mint(w);
    await env.DB.prepare(`INSERT INTO web_identities (identity_id, provider, provider_subject, uid, normalized_email, email_verified, created_at, last_login_at)
      VALUES (?1, 'email', ?2, ?3, ?2, 1, 0, 0)`).bind(`id-${next()}`, `rec27-${n}@example.test`, w.uid).run();
    const fresh = await phone();
    expect((await recover(fresh, code)).code).toBe('USE_EMAIL_SIGN_IN');
    expect((await env.DB.prepare('SELECT used_at FROM recovery_codes WHERE uid = ?').bind(w.uid).first<{ used_at: number }>())?.used_at).toBe(0);
    expect(await groupIdsOf(fresh.uid)).toEqual([]);
  });

  it('with REQUIRE_SIGN_IN on, recovery codes are retired for every account', async () => {
    const { w } = await accountWithGroup();
    const { code } = await mint(w);
    const fresh = await phone();
    expect(await errorCode(createRecoveryCode(on, w.uid, Date.now()))).toBe('USE_EMAIL_SIGN_IN');
    expect(await errorCode(recoverAccount(on, fresh.uid, { code }, Date.now()))).toBe('USE_EMAIL_SIGN_IN');
  });
});

describe('per-account daily budget for 8-digit codes', () => {
  const errorCode = (p: Promise<unknown>) => p.then(() => 'OK', (e: any) => e?.details?.code ?? e?.code ?? String(e));
  const globalCount = async () => (await env.DB.prepare("SELECT count FROM rate_limits WHERE key = 'recoverRedeemAll'").first<{ count: number }>())?.count ?? 0;

  it('one account stops after its daily cap without spending the shared budget, and other accounts are unaffected', async () => {
    const hog = await phone(); const other = await phone();
    const t0 = Date.now();
    // Spaced past the 10-minute per-account window, so only the daily cap can stop it.
    for (let i = 0; i < 20; i++) expect(await errorCode(recoverAccount(env, hog.uid, { code: '12345678' }, t0 + i * 11 * 60_000))).toBe('RECOVERY_CODE_INVALID');
    const at = t0 + 20 * 11 * 60_000;
    const before = await globalCount();
    expect(await errorCode(recoverAccount(env, hog.uid, { code: '12345678' }, at))).toBe('RATE_LIMITED');
    expect(await globalCount()).toBe(before);
    expect(await errorCode(recoverAccount(env, other.uid, { code: '12345678' }, at))).toBe('RECOVERY_CODE_INVALID');
  });
});
