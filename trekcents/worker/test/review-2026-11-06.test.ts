// Regression tests for the two High findings of the 2026-11-06 review (docs/APP_REVIEW_2026-11-06.md): a repayment to someone who
// has left skipped the receiver's confirmation, and an editor's old invite came back to life when they were readmitted.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { repaymentFields } from '../../src/domain/repayment';
import { todayIn } from '../../src/domain/dates';

let n = Math.floor(Math.random() * 1e7);
const next = () => ++n;
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
interface Res { status: number; data?: any; code?: string }
async function call(u: User, name: string, body: unknown): Promise<Res> {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, {
    method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body),
  });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
}
const op = () => `op-${next()}`;
const one = async (sql: string, ...b: unknown[]) => await env.DB.prepare(sql).bind(...b).first<any>();

// Alice (owner, pA), Bob (editor, pB) and Carol (editor, pC), all signed in and linked.
async function trip() {
  const alice = await user(); const g = `rev-${next()}`;
  expect((await call(alice, 'v2CreateGroup', {
    operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }],
    creatorParticipantId: 'pA',
  })).status).toBe(200);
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
const payment = (id: string, from: string, to: string, more: object = {}) =>
  ({ expenseId: id, ...repaymentFields({ from, to, amountMinor: 10000, currencyCode: 'INR', date: todayIn('Asia/Kolkata'), note: 'Paid', now: Date.now() }), ...more });
const rev = async (g: string, id: string) => (await one('SELECT revision FROM expenses WHERE group_id = ? AND expense_id = ?', g, id)).revision;
const create = (u: User, g: string, expense: object) => call(u, 'v2CreateExpense', { operationId: op(), groupId: g, expense });

describe('#1: a repayment to someone who left needs a confirmation nobody can give, so it is refused', () => {
  it('refuses creating, changing, deleting and restoring a payment whose receiver has left', async () => {
    const { alice, bob, carol, g } = await trip();
    // Carol records two payments she received (one later removed), and Bob one from her, so she can leave square.
    expect((await create(carol, g, payment('p1', 'pB', 'pC'))).status).toBe(200);
    expect((await create(carol, g, payment('p3', 'pB', 'pC'))).status).toBe(200);
    expect((await call(carol, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'p3', expectedRevision: 1 })).status).toBe(200);
    expect((await create(bob, g, payment('p2', 'pC', 'pB'))).status).toBe(200);
    expect((await call(carol, 'v2LeaveGroup', { operationId: op(), groupId: g })).status).toBe(200);
    expect((await one("SELECT left_date FROM participants WHERE group_id = ? AND participant_id = 'pC'", g)).left_date).not.toBeNull();

    // Backdated to before she left, so date validation alone lets it through.
    const backdated = await create(alice, g, payment('p4', 'pA', 'pC', { expenseDate: '2026-02-01' }));
    expect(backdated.code).toBe('RECEIVER_LEFT');
    expect(await one("SELECT 1 AS x FROM expenses WHERE group_id = ? AND expense_id = 'p4'", g)).toBeNull();
    expect(await one("SELECT 1 AS x FROM change_requests WHERE group_id = ? AND status = 'pending'", g)).toBeNull();

    const v1 = await rev(g, 'p1');
    expect((await call(alice, 'v2UpdateExpense', { operationId: op(), groupId: g, expectedRevision: v1,
      expense: payment('p1', 'pB', 'pC', { originalAmountMinor: 1, convertedGroupAmountMinor: 1 }) })).code).toBe('RECEIVER_LEFT');
    expect((await call(alice, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'p1', expectedRevision: v1 })).code).toBe('RECEIVER_LEFT');
    expect(await rev(g, 'p1')).toBe(v1);
    const v3 = await rev(g, 'p3');
    expect((await call(alice, 'v2RestoreExpense', { operationId: op(), groupId: g, expenseId: 'p3', expectedRevision: v3 })).code).toBe('RECEIVER_LEFT');
    expect((await one("SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = 'p3'", g)).deleted_at).not.toBeNull();
  });
});

describe('#2: an invite ends with its issuer\'s membership', () => {
  it('a removed editor readmitted as a viewer, or as an editor again, cannot revive an old editor invite', async () => {
    const { alice, bob, g } = await trip();
    const old = await call(bob, 'v2CreateInvite', { groupId: g, role: 'editor' });
    expect(old.status).toBe(200);
    expect((await call(alice, 'v2RemoveMember', { operationId: op(), groupId: g, targetUid: bob.uid })).status).toBe(200);
    expect((await one('SELECT revoked_at FROM invites WHERE group_id = ? AND created_by = ?', g, bob.uid)).revoked_at).not.toBeNull();

    const back = await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' });
    expect((await call(bob, 'v2RedeemInvite', { token: back.data.token })).data.role).toBe('viewer');
    const stranger = await user();
    expect((await call(stranger, 'v2PreviewInvite', { token: old.data.token })).status).not.toBe(200);
    expect((await call(stranger, 'v2RedeemInvite', { token: old.data.token })).status).not.toBe(200);
    expect(await one('SELECT 1 AS x FROM access WHERE group_id = ? AND uid = ?', g, stranger.uid)).toBeNull();

    // Even an invite the departure didn't revoke (made before this fix) stays dead: it predates the issuer's current
    // membership, and a viewer can't invite. Promoting Bob back to editor doesn't revive it either.
    await env.DB.prepare('UPDATE invites SET revoked_at = NULL WHERE group_id = ? AND created_by = ?').bind(g, bob.uid).run();
    expect((await call(stranger, 'v2RedeemInvite', { token: old.data.token })).status).not.toBe(200);
    await env.DB.prepare("UPDATE access SET role = 'editor' WHERE group_id = ? AND uid = ?").bind(g, bob.uid).run();
    expect((await call(stranger, 'v2PreviewInvite', { token: old.data.token })).status).not.toBe(200);
    expect((await call(stranger, 'v2RedeemInvite', { token: old.data.token })).status).not.toBe(200);
    expect(await one('SELECT 1 AS x FROM access WHERE group_id = ? AND uid = ?', g, stranger.uid)).toBeNull();

    // An invite from Bob's current membership as an editor works.
    const fresh = await call(bob, 'v2CreateInvite', { groupId: g, role: 'editor' });
    expect((await call(stranger, 'v2RedeemInvite', { token: fresh.data.token })).data).toMatchObject({ role: 'editor', alreadyMember: false });
  });
});
