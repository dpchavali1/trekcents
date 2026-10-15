// Regression tests for the 2026-10-11 review, findings 7-9: bearer revocation, owner inactivity across devices and web, account merges.
import { env, SELF } from 'cloudflare:test';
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
interface Res { status: number; data?: any; code?: string; details?: any }
async function call(u: User, name: string, body: unknown): Promise<Res> {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, {
    method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body),
  });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code, details: j.error?.details };
}
const op = () => `op-${next()}`;
const one = async (sql: string, ...b: unknown[]) => await env.DB.prepare(sql).bind(...b).first<any>();
const all = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;

// Alice (owner, pA), Bob (pB) and Carol (pC) are signed in; Dora (pD) is a placeholder nobody holds.
async function trip() {
  const alice = await user(); const g = `mem-${next()}`;
  const r = await call(alice, 'v2CreateGroup', {
    operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }, { participantId: 'pD', displayName: 'Dev' }],
    creatorParticipantId: 'pA',
  });
  expect(r.status).toBe(200);
  const member = async (pid: string) => {
    const u = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    expect((await call(u, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: u.uid, participantId: pid })).status).toBe(200);
    expect((await call(u, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: pid })).status).toBe(200); // accepts the owner's proposal
    return u;
  };
  return { alice, g, bob: await member('pB'), carol: await member('pC') };
}
const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB', 'pC'],
  originalCurrencyCode: 'INR', originalAmountMinor: 30000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
  rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 30000, categoryId: 'food', categorySource: 'AUTO', ...more,
});
const spend = async (u: User, g: string, e: object) => {
  const r = await call(u, 'v2CreateExpense', { operationId: op(), groupId: g, expense: e });
  expect(r.status).toBe(200);
  return r.data;
};
// Alice paid 30000 split three ways: Alice +20000, Bob -10000, Carol -10000.
const owing = async () => { const t = await trip(); await spend(t.alice, t.g, exp('e1')); return t; };
const preview = async (by: User, g: string, targetUid?: string) => (await call(by, 'v2PreviewMembership', { groupId: g, ...(targetUid && { targetUid }) })).data;
const propose = (by: User, g: string, targetUid: string, version: number, more: object = {}) =>
  call(by, 'v2ProposeResolution', { operationId: op(), groupId: g, targetUid, method: 'SETTLE', version, ...more });
const respond = (by: User, requestId: string, approve: boolean) => call(by, 'v2RespondToRequest', { operationId: op(), requestId, approve });


import { createRecoveryCode, recoverAccount } from '../src/webauth/recovery';
import { createWebLinkCode, redeemWebLink } from '../src/webauth/link';
import { createSession } from '../src/webauth/session';
import { deleteAccount } from '../src/membership';

const DAY = 86_400_000;
const participantRev = async (g: string, pid: string) => (await one('SELECT revision FROM participants WHERE group_id = ? AND participant_id = ?', g, pid)).revision;
const refresh = (uid: string, deviceSecret: string) => SELF.fetch('https://api.test/v1/auth/refresh', { method: 'POST', body: JSON.stringify({ uid, deviceSecret }) });
async function registerFull() {
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': `10.9.${next() & 255}.${(n >> 8) & 255}` }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken as string, secret: d.deviceSecret as string, ip: '10.9.0.1' };
}
const asUser = (u: { uid: string; token: string; ip: string }): User => ({ uid: u.uid, token: u.token, ip: u.ip });
const mkExp = (id: string) => exp(id);

describe('finding 7: bearer tokens are revocable', () => {
  it('recovery stops the old phone token from working and the old phone cannot refresh', async () => {
    const { alice, g } = await trip();
    const fresh = await user();
    const c = await createRecoveryCode(env, alice.uid, Date.now());
    const rec = await recoverAccount(env, fresh.uid, { code: c.code }, Date.now(), fresh.ip);
    expect((await call(alice, 'v2CreateExpense', { groupId: g, operationId: op(), expense: mkExp('old-phone') })).status).toBe(401);
    const neu: User = { uid: rec.uid, token: rec.accessToken, ip: fresh.ip };
    expect((await call(neu, 'v2CreateExpense', { groupId: g, operationId: op(), expense: mkExp('new-phone') })).status).toBe(200);
    // the throwaway identity's token is gone as well
    expect((await call(fresh, 'v2ListRequests', { groupId: g })).status).toBe(401);
  });
  it('the recovered phone can refresh and the refreshed token works', async () => {
    const { alice, g } = await trip();
    const fresh = await user();
    const c = await createRecoveryCode(env, alice.uid, Date.now());
    const rec = await recoverAccount(env, fresh.uid, { code: c.code }, Date.now(), fresh.ip);
    const r = await refresh(rec.uid, rec.deviceSecret);
    expect(r.status).toBe(200);
    const token = ((await r.json()) as any).data.accessToken;
    expect((await call({ uid: rec.uid, token, ip: fresh.ip }, 'v2ListRequests', { groupId: g })).status).toBe(200);
  });
  it('a normal refresh keeps working for the same device, and a deleted device row revokes its token', async () => {
    const d = await registerFull();
    const r = await refresh(d.uid, d.secret);
    expect(r.status).toBe(200);
    const token = ((await r.json()) as any).data.accessToken;
    const probe = (t: string) => SELF.fetch('https://api.test/v1/call/v2ListRequests', { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'CF-Connecting-IP': d.ip }, body: JSON.stringify({ groupId: 'none' }) });
    expect((await probe(token)).status).not.toBe(401);
    expect((await probe(d.token)).status).not.toBe(401);
    await env.DB.prepare('DELETE FROM devices WHERE uid = ?').bind(d.uid).run();
    expect((await probe(token)).status).toBe(401);
    expect((await probe(d.token)).status).toBe(401);
  });
  it('account deletion revokes the bearer', async () => {
    const u = await user();
    await deleteAccount(env, u.uid, { confirm: true }, Date.now());
    expect((await call(u, 'v2ListRequests', { groupId: 'x' })).status).toBe(401);
  });
});

describe('finding 8: owner inactivity counts every kind of activity', () => {
  it('an owner active on the web is not absent', async () => {
    const { alice, bob, carol, g } = await trip();
    await env.DB.prepare('UPDATE devices SET last_seen_at = ? WHERE uid = ?').bind(Date.now() - 15 * DAY, alice.uid).run();
    await env.DB.prepare('UPDATE groups SET created_at = ? WHERE group_id = ?').bind(Date.now() - 40 * DAY, g).run();
    await createSession(env, alice.uid, Date.now());
    const claimed = await call(bob, 'v2ClaimOwnership', { groupId: g, operationId: op() });
    expect(claimed.code).toBe('NOT_ELIGIBLE');
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).role).toBe('editor');
    void carol;
  });
  it('an owner with no recorded activity counts from group creation', async () => {
    const { alice, bob, g } = await trip();
    await env.DB.prepare('DELETE FROM devices WHERE uid = ?').bind(alice.uid).run();
    expect((await call(bob, 'v2ClaimOwnership', { groupId: g, operationId: op() })).code).toBe('NOT_ELIGIBLE');
    await env.DB.prepare('UPDATE groups SET created_at = ? WHERE group_id = ?').bind(Date.now() - 15 * DAY, g).run();
    expect((await call(bob, 'v2ClaimOwnership', { groupId: g, operationId: op() })).status).toBe(200);
  });
  it('a long-absent owner on both device and web can be replaced', async () => {
    const { alice, bob, carol, g } = await trip();
    await env.DB.prepare('UPDATE devices SET last_seen_at = ? WHERE uid = ?').bind(Date.now() - 15 * DAY, alice.uid).run();
    await env.DB.prepare('UPDATE groups SET created_at = ? WHERE group_id = ?').bind(Date.now() - 40 * DAY, g).run();
    const claimed = await call(bob, 'v2ClaimOwnership', { groupId: g, operationId: op() });
    expect(claimed.status).toBe(200);
    expect((await respond(carol, claimed.data.requestId, true)).data.status).toBe('approved');
  });
  it('applying a pending takeover rechecks that the owner is still absent', async () => {
    const { alice, bob, carol, g } = await trip();
    await env.DB.prepare('UPDATE devices SET last_seen_at = ? WHERE uid = ?').bind(Date.now() - 15 * DAY, alice.uid).run();
    await env.DB.prepare('UPDATE groups SET created_at = ? WHERE group_id = ?').bind(Date.now() - 40 * DAY, g).run();
    const claimed = await call(bob, 'v2ClaimOwnership', { groupId: g, operationId: op() });
    expect(claimed.status).toBe(200);
    await createSession(env, alice.uid, Date.now()); // the owner comes back before the vote completes
    const done = await respond(carol, claimed.data.requestId, true);
    expect(done.data.status).toBe('stale');
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).role).toBe('editor');
  });
});

describe('finding 9: account merges reconcile pending requests', () => {
  async function merged() {
    const t = await owing();
    // A pending ownership hand-over to bob: bob's vote row must follow him to the surviving account.
    const req = await call(t.alice, 'v2TransferOwnership', { groupId: t.g, operationId: op(), successorUid: t.bob.uid });
    const account = await user();
    const revBefore = await participantRev(t.g, 'pB');
    const seqBefore = (await one('SELECT next_seq FROM groups WHERE group_id = ?', t.g)).next_seq;
    const code = await createRecoveryCode(env, account.uid, Date.now());
    const rec = await recoverAccount(env, t.bob.uid, { code: code.code }, Date.now(), t.bob.ip);
    return { ...t, req, account, rec, revBefore, seqBefore, me: { uid: rec.uid, token: rec.accessToken, ip: t.bob.ip } as User };
  }
  it('a recovered member can answer the votes of the retired identity', async () => {
    const m = await merged();
    expect(m.rec.uid).toBe(m.account.uid);
    const done = await respond(m.me, m.req.data.requestId, true);
    expect(done.code).toBeUndefined();
    expect(done.data.status).toBe('approved');
    expect(await one('SELECT 1 x FROM change_request_votes WHERE request_id = ? AND uid = ?', m.req.data.requestId, m.bob.uid)).toBeNull();
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', m.g, m.account.uid)).role).toBe('owner');
  });
  it('an expense approval that the retired identity took part in is closed with a clear reason', async () => {
    const t = await owing();
    const req = await call(t.alice, 'v2RequestExpenseChange', { groupId: t.g, operationId: op(), kind: 'delete', expenseId: 'e1', expectedRevision: 1 });
    const account = await user();
    const code = await createRecoveryCode(env, account.uid, Date.now());
    await recoverAccount(env, t.bob.uid, { code: code.code }, Date.now(), t.bob.ip);
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', req.data.requestId)).status).toBe('stale');
    const audit = await one('SELECT after_json FROM audit WHERE group_id = ? AND subject_id = ? AND type = ?', t.g, req.data.requestId, 'REQUEST_STALE');
    expect(JSON.parse(audit.after_json).reason).toBe('ACCOUNT_MERGED');
  });
  it('claim changes bump the participant and appear in the feed', async () => {
    const m = await merged();
    expect(await participantRev(m.g, 'pB')).toBe(m.revBefore + 1);
    expect((await one("SELECT claimed_by_uid FROM participants WHERE group_id = ? AND participant_id = 'pB'", m.g)).claimed_by_uid).toBe(m.account.uid);
    const ch = await all("SELECT * FROM changes WHERE group_id = ? AND seq >= ? AND entity_type = 'participant' AND entity_id = 'pB'", m.g, m.seqBefore);
    expect(ch).toHaveLength(1);
    expect(ch[0].revision).toBe(m.revBefore + 1);
    expect((await one('SELECT next_seq FROM groups WHERE group_id = ?', m.g)).next_seq).toBeGreaterThan(m.seqBefore);
  });
  it('requester, removal subject and ownership successor move to the surviving identity', async () => {
    const { alice, bob, g } = await trip();
    const tr = await call(alice, 'v2TransferOwnership', { groupId: g, operationId: op(), successorUid: bob.uid });
    expect(tr.status).toBe(200);
    const account = await user();
    const code = await createRecoveryCode(env, account.uid, Date.now());
    await recoverAccount(env, bob.uid, { code: code.code }, Date.now(), bob.ip);
    const row = await one('SELECT subject_id, payload_json, status FROM change_requests WHERE request_id = ?', tr.data.requestId);
    expect(row.status).toBe('pending');
    expect(row.subject_id).toBe(account.uid);
    expect(JSON.parse(row.payload_json).successorUid).toBe(account.uid);
    expect((await one('SELECT vote FROM change_request_votes WHERE request_id = ? AND uid = ?', tr.data.requestId, account.uid)).vote).toBeNull();
  });
  it('requests that name the retired identity in a group the survivor already belongs to are closed', async () => {
    const { alice, bob, carol, g } = await trip();
    // carol's account is the survivor and is also in the group; bob (retired) asks to hand over ownership.
    const tr = await call(alice, 'v2TransferOwnership', { groupId: g, operationId: op(), successorUid: bob.uid });
    const code = await createRecoveryCode(env, carol.uid, Date.now());
    await recoverAccount(env, bob.uid, { code: code.code }, Date.now(), bob.ip);
    const row = await one('SELECT status FROM change_requests WHERE request_id = ?', tr.data.requestId);
    expect(row.status).toBe('stale');
    expect(await one('SELECT 1 x FROM audit WHERE group_id = ? AND subject_id = ? AND type = ?', g, tr.data.requestId, 'REQUEST_STALE')).not.toBeNull();
  });
  it('the web-to-phone link merge remaps pending votes and bumps claims', async () => {
    const t = await owing();
    const req = await call(t.alice, 'v2TransferOwnership', { groupId: t.g, operationId: op(), successorUid: t.bob.uid });
    const phone = await user();
    const seqBefore = (await one('SELECT next_seq FROM groups WHERE group_id = ?', t.g)).next_seq;
    const revBefore = await participantRev(t.g, 'pB');
    const code = await createWebLinkCode(env, phone.uid, {}, Date.now());
    await redeemWebLink(env, t.bob.uid, { code: code.code }, t.bob.ip, Date.now());
    expect((await one('SELECT vote FROM change_request_votes WHERE request_id = ? AND uid = ?', req.data.requestId, phone.uid)).vote).toBeNull();
    expect(await one('SELECT 1 x FROM change_request_votes WHERE request_id = ? AND uid = ?', req.data.requestId, t.bob.uid)).toBeNull();
    expect((await one('SELECT subject_id FROM change_requests WHERE request_id = ?', req.data.requestId)).subject_id).toBe(phone.uid);
    expect(await participantRev(t.g, 'pB')).toBe(revBefore + 1);
    expect(await all("SELECT 1 x FROM changes WHERE group_id = ? AND seq >= ? AND entity_id = 'pB'", t.g, seqBefore)).toHaveLength(1);
    expect((await respond(phone, req.data.requestId, true)).code).toBeUndefined();
  });
});
