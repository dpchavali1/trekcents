// Account deletion vs the privacy policy ("Keeping and deleting data"): what is erased, what is anonymized, and what stops working.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { repaymentFields } from '../../src/domain/repayment';
import { createGuestLink, guestPage } from '../src/guestLinks';

let n = Math.floor(Math.random() * 1e7);
const next = () => ++n;
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined };
}
const op = () => `op-${next()}`;
const one = async (sql: string, ...b: unknown[]) => await env.DB.prepare(sql).bind(...b).first<any>();
const all = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;
const on = { ...env, FEATURES_ON: 'guestLinks' };

// Alice owns the group; Bob is pB and Carol is pC. Both joined by invite and linked.
async function trip() {
  const alice = await user(); const g = `del-${next()}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }], creatorParticipantId: 'pA' });
  const member = async (pid: string) => {
    const u = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    expect((await call(u, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: u.uid, participantId: pid })).status).toBe(200);
    expect((await call(u, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: pid })).status).toBe(200);
    return u;
  };
  return { alice, g, bob: await member('pB'), carol: await member('pC') };
}

describe('deleteAccount leaves no live credential or readable name behind', () => {
  it('purges every credential the account held', async () => {
    const { bob } = await trip();
    const t = Date.now();
    await call(bob, 'v2RegisterPushToken', { token: 'x'.repeat(40) });
    await call(bob, 'v2CreateWebLinkCode', {});
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO native_sessions (session_id, uid, auth_method, refresh_hash, created_at, last_used_at, idle_expires_at) VALUES (?, ?, 'email', 'h', ?, ?, ?)`).bind(`s-${next()}`, bob.uid, t, t, t + 1e9),
      env.DB.prepare(`INSERT INTO recovery_codes (code_hash, uid, created_at, expires_at) VALUES (?, ?, ?, ?)`).bind(`rc-${next()}`, bob.uid, t, t + 1e9),
      env.DB.prepare(`INSERT INTO auth_flows (flow_id_hash, kind, state, nonce, pkce_verifier, return_to, expires_at, uid) VALUES (?, 'link', 's', 'n', 'v', '/', ?, ?)`).bind(`af-${next()}`, t + 1e9, bob.uid),
    ]);
    expect((await call(bob, 'v2SetProfile', { displayName: 'Bobby' })).status).toBe(200);
    expect((await call(bob, 'v2SetNotificationPrefs', { prefs: { expenses: false } })).status).toBe(200);
    expect(await one('SELECT 1 x FROM notification_prefs WHERE uid = ?', bob.uid)).not.toBeNull();
    expect((await call(bob, 'v2DeleteAccount', { confirm: true })).data.deleted).toBe(true);
    for (const table of ['devices', 'push_tokens', 'native_sessions', 'web_sessions', 'web_identities', 'link_codes', 'recovery_codes', 'auth_flows', 'profiles', 'notification_prefs']) {
      expect(await one(`SELECT 1 x FROM ${table} WHERE uid = ?`, bob.uid), table).toBeNull();
    }
    expect((await call(bob, 'v2GetProfile', {})).code).toBe('AUTH_REQUIRED');
  });

  it('invites and guest links the account created stop working', async () => {
    const { alice, g, bob } = await trip();
    const inv = await call(bob, 'v2CreateInvite', { groupId: g, role: 'editor' });
    // Made as the owner, then attributed to Bob: editors made links before the owner-only rule (11-12).
    const link = await createGuestLink(on, alice.uid, { groupId: g }, 1_800_000_000_000);
    await env.DB.prepare('UPDATE guest_links SET created_by = ? WHERE link_id = ?').bind(bob.uid, link.linkId).run();
    expect((await guestPage(on, link.token, 1_800_000_001_000, '198.51.100.7')).status).toBe(200);
    expect((await call(bob, 'v2DeleteAccount', { confirm: true })).data.deleted).toBe(true);
    const stranger = await user();
    expect((await call(stranger, 'v2PreviewInvite', { token: inv.data.token })).code).toBe('INVITE_INVALID');
    expect((await call(stranger, 'v2RedeemInvite', { token: inv.data.token })).code).toBe('INVITE_INVALID');
    expect((await guestPage(on, link.token, 1_800_000_002_000, '198.51.100.8')).status).toBe(404);
    expect((await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' })).status).toBe(200); // the group itself carries on
  });

  it('erases the name from the roster and from rename history, for current groups', async () => {
    const { alice, g, bob } = await trip();
    const cur = await one("SELECT revision FROM participants WHERE group_id = ? AND participant_id = 'pB'", g);
    expect((await call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pB', expectedRevision: cur.revision, displayName: 'Bobby Real' })).status).toBe(200);
    expect(await one("SELECT 1 x FROM audit WHERE group_id = ? AND type = 'PARTICIPANT_RENAMED' AND after_json LIKE '%Bobby Real%'", g)).not.toBeNull();
    expect((await call(bob, 'v2DeleteAccount', { confirm: true })).data.deleted).toBe(true);
    expect((await one("SELECT display_name, claimed_by_uid FROM participants WHERE group_id = ? AND participant_id = 'pB'", g))).toEqual({ display_name: 'Former member', claimed_by_uid: null });
    const renames = await all("SELECT before_json, after_json FROM audit WHERE group_id = ? AND type = 'PARTICIPANT_RENAMED'", g);
    expect(renames).toEqual([{ before_json: null, after_json: null }]);
    expect(JSON.stringify(await all('SELECT * FROM audit WHERE group_id = ?', g))).not.toMatch(/Bala|Bobby/);
  });

  // Inventory gap G1: operation results are kept for idempotent replay and carry participant docs with the name.
  it('erases the name from saved operation results, keeping everyone else', async () => {
    const { alice, g, bob } = await trip();
    const cur = await one("SELECT revision FROM participants WHERE group_id = ? AND participant_id = 'pB'", g);
    expect((await call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pB', expectedRevision: cur.revision, displayName: 'Bobby Real' })).status).toBe(200);
    const ops = async () => JSON.stringify(await all('SELECT result_json FROM operations WHERE group_id = ?', g));
    const before = await ops();
    expect(before).toMatch(/Bobby Real/);
    expect((await call(bob, 'v2DeleteAccount', { confirm: true })).data.deleted).toBe(true);
    const after = await ops();
    expect(after).not.toMatch(/Bala|Bobby/);
    expect(after).toMatch(/Former member/);
    expect(after.match(/Chitra/g)?.length ?? 0).toBe(before.match(/Chitra/g)?.length ?? 0); // other people's names stay
  });

  it('erases the name of someone who left the group before deleting their account, and tells synced phones', async () => {
    const { g, carol } = await trip();
    expect((await call(carol, 'v2LeaveGroup', { operationId: op(), groupId: g })).status).toBe(200);
    expect((await one("SELECT display_name FROM participants WHERE group_id = ? AND participant_id = 'pC'", g)).display_name).toBe('Chitra'); // leaving keeps the name
    const before = await one('SELECT next_seq s FROM groups WHERE group_id = ?', g);
    const rev = (await one("SELECT revision r FROM participants WHERE group_id = ? AND participant_id = 'pC'", g)).r;
    expect((await call(carol, 'v2DeleteAccount', { confirm: true })).data.deleted).toBe(true);
    const row = await one("SELECT display_name, revision FROM participants WHERE group_id = ? AND participant_id = 'pC'", g);
    expect(row).toEqual({ display_name: 'Former member', revision: rev + 1 });
    expect(await one("SELECT revision FROM changes WHERE group_id = ? AND entity_type = 'participant' AND entity_id = 'pC' AND seq = ?", g, before.s)).toEqual({ revision: rev + 1 });
    expect((await one('SELECT next_seq s FROM groups WHERE group_id = ?', g)).s).toBe(before.s + 1);
  });

  it('keeps expenses for the other members but nothing identifies the deleted account', async () => {
    const { alice, g, bob } = await trip();
    const e = { expenseId: 'e1', description: 'Dinner', expenseDate: '2026-02-01', payerParticipantId: 'pB', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pB', 'pA'],
      originalCurrencyCode: 'INR', originalAmountMinor: 20000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
      rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 20000, categoryId: 'food', categorySource: 'AUTO' };
    expect((await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: e })).status).toBe(200);
    // Bob is owed money, so he records Alice paying him back (the receiver files it), then deletes.
    const pay = { expenseId: 'e2', ...repaymentFields({ from: 'pA', to: 'pB', amountMinor: 10000, currencyCode: 'INR', date: '2026-02-02', note: 'Paid back', now: 5 }) };
    const rp = await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: pay });
    expect(rp.code).toBeUndefined();
    expect((await call(bob, 'v2DeleteAccount', { confirm: true })).data.deleted).toBe(true);
    expect(await all("SELECT expense_id FROM expenses WHERE group_id = ? ORDER BY expense_id", g)).toEqual([{ expense_id: 'e1' }, { expense_id: 'e2' }]);
    expect(await one("SELECT display_name FROM participants WHERE group_id = ? AND participant_id = 'pB'", g)).toEqual({ display_name: 'Former member' });
    expect(await one('SELECT 1 x FROM access WHERE uid = ? AND revoked_at IS NULL', bob.uid)).toBeNull();
  });
});
