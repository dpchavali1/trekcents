// Regression tests for the 2026-11-08 review (docs/APP_WEB_LOGIC_POLICY_REVIEW_2026-11-08.md) #1: a change request (and applying
// an approved one) must follow the same departed-receiver payment rule as a direct edit or delete.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { repaymentFields } from '../../src/domain/repayment';
import { todayIn } from '../../src/domain/dates';
import { deleteExpense, updateExpense } from '../src/expenses';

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
const request = (u: User, g: string, body: object) => call(u, 'v2RequestExpenseChange', { operationId: op(), groupId: g, ...body });
const requestCount = async (g: string) => (await one('SELECT COUNT(*) AS c FROM change_requests WHERE group_id = ?', g)).c;

// Carol records a payment she received from Bob (p1) and squares up with a payment back (p2), then leaves at zero.
async function carolLeft() {
  const t = await trip();
  expect((await create(t.carol, t.g, payment('p1', 'pB', 'pC'))).status).toBe(200);
  expect((await create(t.bob, t.g, payment('p2', 'pC', 'pB'))).status).toBe(200);
  expect((await call(t.carol, 'v2LeaveGroup', { operationId: op(), groupId: t.g })).status).toBe(200);
  return { ...t, v1: await rev(t.g, 'p1') };
}

describe('#1: requests cannot change a payment to a receiver who left', () => {
  it('refuses a deletion request that would otherwise auto-approve with nobody left to ask', async () => {
    const { bob, g, v1 } = await carolLeft();
    // Bob, the sender, is the only affected person still in the group: before the fix this request approved itself.
    expect((await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'p1', expectedRevision: v1 })).code).toBe('RECEIVER_LEFT');
    expect((await request(bob, g, { kind: 'delete', expenseId: 'p1', expectedRevision: v1 })).code).toBe('RECEIVER_LEFT');
    expect(await rev(g, 'p1')).toBe(v1);
    expect((await one("SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = 'p1'", g)).deleted_at).toBeNull();
    expect(await requestCount(g)).toBe(0);
  });

  it('refuses requests to change the amount or to turn the payment into an ordinary expense', async () => {
    const { alice, bob, g, v1 } = await carolLeft();
    const smaller = payment('p1', 'pB', 'pC', { originalAmountMinor: 1, convertedGroupAmountMinor: 1 });
    const ordinary = payment('p1', 'pB', 'pC', { categoryId: 'food' });
    for (const u of [alice, bob]) {
      expect((await request(u, g, { kind: 'update', expenseId: 'p1', expectedRevision: v1, expense: smaller })).code).toBe('RECEIVER_LEFT');
      expect((await request(u, g, { kind: 'update', expenseId: 'p1', expectedRevision: v1, expense: ordinary })).code).toBe('RECEIVER_LEFT');
    }
    expect(await rev(g, 'p1')).toBe(v1);
    expect(await requestCount(g)).toBe(0);
  });

  it('still allows a request that leaves the payment terms alone', async () => {
    const { bob, g, v1 } = await carolLeft();
    const r = await request(bob, g, { kind: 'update', expenseId: 'p1', expectedRevision: v1, expense: payment('p1', 'pB', 'pC', { description: 'Cash' }) });
    expect(r.status).toBe(200);
  });

  it('applying an approved change re-checks the receiver', async () => {
    const { bob, g, v1 } = await carolLeft();
    const now = Date.now();
    await expect(deleteExpense(env, bob.uid, { operationId: op(), groupId: g, expenseId: 'p1', expectedRevision: v1 }, now, '', '', undefined, true))
      .rejects.toMatchObject({ code: 'RECEIVER_LEFT' });
    await expect(updateExpense(env, bob.uid, { operationId: op(), groupId: g, expectedRevision: v1, expense: payment('p1', 'pB', 'pC', { categoryId: 'food' }) },
      now, '', '', undefined, true)).rejects.toMatchObject({ code: 'RECEIVER_LEFT' });
    expect(await rev(g, 'p1')).toBe(v1);
  });
});
