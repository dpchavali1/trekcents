// Account linking (docs/ACCOUNT_LINKING_PLAN.md): a phone shows a short-lived code, the signed-in web session redeems it
// and from then on acts as the phone's uid. Owner decisions: merge the web-only uid's groups; one phone per web account.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { outbox } from '../src/webauth/email';
import { createWebLinkCode, redeemWebLink } from '../src/webauth/link';
import { raceBeforeWrite } from './race';

const ORIGIN = 'https://app.test';
let n = Math.floor(Math.random() * 1e7);
const next = () => ++n;
const ipOf = () => `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
const pair = (c: string) => c.split(';')[0];

interface Phone { uid: string; token: string; ip: string }
async function phone(): Promise<Phone> {
  const ip = ipOf();
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function phoneCall(p: Phone, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${p.token}`, 'CF-Connecting-IP': p.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
}
const group = (id: string) => ({
  operationId: `op-${next()}`, groupId: id, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
  participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }], creatorParticipantId: 'pA',
});

interface Web { cookie: string; csrf: string; uid: string; ip: string }
async function webUser(): Promise<Web> {
  const ip = ipOf(); const email = `link${next()}@example.test`;
  await SELF.fetch(`${ORIGIN}/api/v1/auth/email/start`, { method: 'POST', headers: { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
  const code = outbox.filter((m) => m.to === email).at(-1)!.code;
  const res = await SELF.fetch(`${ORIGIN}/api/v1/auth/email/verify`, { method: 'POST', headers: { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, code }) });
  const d = ((await res.json()) as any).data;
  // Codes are only for accounts without email sign-in (2.7); once linked, the phone holds this login, so make it Google-only.
  await env.DB.prepare("UPDATE web_identities SET provider = 'google', provider_subject = 'g-' || identity_id WHERE uid = ?").bind(d.uid).run();
  return { cookie: pair(res.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!), csrf: d.csrfToken, uid: d.uid, ip };
}
function webApi(w: Web, method: string, path: string, body?: unknown, o: { csrf?: string | null } = {}) {
  const h: Record<string, string> = { 'CF-Connecting-IP': w.ip, Cookie: w.cookie, 'X-Expected-Account': w.uid };
  if (method !== 'GET') { h.Origin = ORIGIN; h['Content-Type'] = 'application/json'; }
  if (o.csrf !== null) h['X-TrekCents-CSRF'] = o.csrf ?? w.csrf;
  return SELF.fetch(`${ORIGIN}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}
const link = async (w: Web, code: string) => {
  const r = await webApi(w, 'POST', '/api/v1/auth/link', { code });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
};
const mintCode = async (p: Phone) => (await phoneCall(p, 'v2CreateWebLinkCode', {})).data.code as string;
const groupsOf = async (w: Web) => JSON.stringify(((await (await webApi(w, 'GET', '/api/v1/me/groups')).json()) as any).data);

describe('v2CreateWebLinkCode', () => {
  it('returns an 8-digit code that expires in about five minutes', async () => {
    const p = await phone();
    const r = await phoneCall(p, 'v2CreateWebLinkCode', {});
    expect(r.status).toBe(200);
    expect(r.data.code).toMatch(/^\d{8}$/);
    expect(r.data.expiresAt - Date.now()).toBeGreaterThan(4 * 60_000);
    expect(r.data.expiresAt - Date.now()).toBeLessThanOrEqual(5 * 60_000);
  });

  it('never stores the code itself', async () => {
    const p = await phone();
    const code = await mintCode(p);
    const rows = await env.DB.prepare('SELECT * FROM link_codes WHERE uid = ?').bind(p.uid).all();
    expect(rows.results).toHaveLength(1);
    expect(JSON.stringify(rows.results)).not.toContain(code);
  });
});

describe('POST /api/v1/auth/link', () => {
  it('makes the web session act as the phone uid, so the phone groups appear', async () => {
    const p = await phone(); const gid = `link-${next()}`;
    expect((await phoneCall(p, 'v2CreateGroup', group(gid))).status).toBe(200);
    const w = await webUser();
    expect(await groupsOf(w)).not.toContain(gid);
    const r = await link(w, await mintCode(p));
    expect(r.status).toBe(200);
    expect(r.data.uid).toBe(p.uid);
    expect(await groupsOf(w)).toBe(undefined); // the tab still names the old account until it re-reads its session
    w.uid = r.data.uid;
    expect(await groupsOf(w)).toContain(gid);
    const s = ((await (await webApi(w, 'GET', '/api/v1/auth/session')).json()) as any).data;
    expect(s.uid).toBe(p.uid);
  });

  it('refuses a web uid that already has a group of its own, and leaves the code usable (never merges)', async () => {
    const p = await phone(); const w = await webUser(); const webGid = `weblink-${next()}`;
    // The web uid creates a group through its own session before linking.
    const created = await webApi(w, 'POST', '/api/v1/call/v2CreateGroup', group(webGid));
    expect(created.status).toBe(200);
    const code = await mintCode(p);
    expect((await link(w, code)).code).toBe('IDENTITY_IN_USE');
    expect(JSON.parse(await groupsOf(w)).map((x: any) => x.groupId)).toEqual([webGid]);
    expect((await link(await webUser(), code)).status).toBe(200);
  });

  it('refuses a web uid that joined one of the phone\'s groups', async () => {
    const p = await phone(); const w = await webUser(); const gid = `both-${next()}`;
    expect((await phoneCall(p, 'v2CreateGroup', group(gid))).status).toBe(200);
    const inv = (await phoneCall(p, 'v2CreateInvite', { groupId: gid, role: 'editor' })).data;
    expect((await webApi(w, 'POST', '/api/v1/call/v2RedeemInvite', { token: inv.token })).status).toBe(200);
    expect((await link(w, await mintCode(p))).code).toBe('IDENTITY_IN_USE');
  });

  it('accepts a code only once', async () => {
    const p = await phone(); const code = await mintCode(p);
    expect((await link(await webUser(), code)).status).toBe(200);
    const again = await link(await webUser(), code);
    expect(again.status).not.toBe(200);
    expect(again.code).toBe('LINK_CODE_INVALID');
  });

  it('refuses an expired code with the same answer as a wrong one', async () => {
    const p = await phone(); const code = await mintCode(p);
    await env.DB.prepare('UPDATE link_codes SET expires_at = ? WHERE uid = ?').bind(Date.now() - 1, p.uid).run();
    const expired = await link(await webUser(), code);
    const wrong = await link(await webUser(), '00000000');
    expect(expired.status).toBe(wrong.status);
    expect(expired.code).toBe('LINK_CODE_INVALID');
    expect(wrong.code).toBe('LINK_CODE_INVALID');
  });

  it('rejects a code replaced between its lookup and the merge transaction', async () => {
    const p = await phone(); const w = await webUser(); const code = await mintCode(p);
    const racing = raceBeforeWrite(env, () => createWebLinkCode(env, p.uid, {}, Date.now()));
    await expect(redeemWebLink(racing, w.uid, { code }, w.ip, Date.now())).rejects.toMatchObject({ code: 'LINK_CODE_INVALID' });
    const session = ((await (await webApi(w, 'GET', '/api/v1/auth/session')).json()) as any).data;
    expect(session.uid).toBe(w.uid);
  });

  it('refuses a malformed code', async () => {
    expect((await link(await webUser(), 'abc')).code).toBe('INVALID_ARGUMENT');
  });

  it('needs the CSRF header like every other web mutation', async () => {
    const p = await phone(); const w = await webUser();
    const r = await webApi(w, 'POST', '/api/v1/auth/link', { code: await mintCode(p) }, { csrf: null });
    expect(r.status).toBe(403);
  });

  it('needs a web session', async () => {
    const p = await phone();
    const r = await SELF.fetch(`${ORIGIN}/api/v1/auth/link`, { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: await mintCode(p) }) });
    expect(r.status).toBe(401);
  });

  it('allows one web account per phone: a second account is refused', async () => {
    const p = await phone();
    expect((await link(await webUser(), await mintCode(p))).status).toBe(200);
    const second = await link(await webUser(), await mintCode(p));
    expect(second.status).not.toBe(200);
    expect(second.code).toBe('ALREADY_LINKED');
  });

  it('is a no-op success when the session is already the phone uid', async () => {
    const p = await phone(); const w = await webUser();
    expect((await link(w, await mintCode(p))).status).toBe(200);
    w.uid = p.uid;
    expect((await link(w, await mintCode(p))).status).toBe(200);
  });

  it('rate-limits redemption attempts per session', async () => {
    const w = await webUser(); let last = 0;
    for (let i = 0; i < 12; i++) last = (await link(w, '00000000')).status;
    expect(last).toBe(429);
  });
});

describe('2.7 codes only for accounts without email sign-in', () => {
  const on = { ...env, REQUIRE_SIGN_IN: 'on' };
  const addEmail = (uid: string) => env.DB.prepare(`INSERT INTO web_identities (identity_id, provider, provider_subject, uid, normalized_email, email_verified, created_at, last_login_at)
    VALUES (?1, 'email', ?2, ?3, ?2, 1, 0, 0)`).bind(`id-${next()}`, `link27-${n}@example.test`, uid).run();
  const errorCode = (p: Promise<unknown>) => p.then(() => 'OK', (e: any) => e?.details?.code ?? e?.code ?? String(e));

  it('a phone with email sign-in gets no link code: it signs in on the web with that address', async () => {
    const p = await phone();
    await addEmail(p.uid);
    const r = await phoneCall(p, 'v2CreateWebLinkCode', {});
    expect(r.code).toBe('USE_EMAIL_SIGN_IN');
  });

  it('a code made before the phone added email is refused, unused, and the web account is unchanged', async () => {
    const p = await phone(); const w = await webUser();
    const code = await mintCode(p);
    await addEmail(p.uid);
    expect((await link(w, code)).code).toBe('USE_EMAIL_SIGN_IN');
    expect((await env.DB.prepare('SELECT used_at FROM link_codes WHERE uid = ?').bind(p.uid).first<{ used_at: number }>())?.used_at).toBe(0);
    expect((await env.DB.prepare('SELECT COUNT(*) AS c FROM web_identities WHERE uid = ?').bind(w.uid).first<{ c: number }>())?.c).toBe(1);
  });

  it('with REQUIRE_SIGN_IN on, link codes are retired for every account', async () => {
    const p = await phone(); const w = await webUser();
    const code = await mintCode(p);
    expect(await errorCode(createWebLinkCode(on, p.uid, {}, Date.now()))).toBe('USE_EMAIL_SIGN_IN');
    expect(await errorCode(redeemWebLink(on, w.uid, { code }, w.ip, Date.now()))).toBe('USE_EMAIL_SIGN_IN');
  });
});
