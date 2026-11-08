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

// #3: deleting an account rewrites the name inside saved approval requests (by participant/account id), keeping amounts,
// statuses, votes and free-text descriptions exactly as they were.
describe('#3: account deletion removes the name from saved requests', () => {
  const lunch = { expenseId: 'e1', description: 'Cake for Bala', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL',
    explicitParticipantIds: ['pA', 'pC'], originalCurrencyCode: 'INR', originalAmountMinor: 20000, originalCurrencyExponent: 2, rateToGroupCurrency: '1',
    rateSource: 'SAME_CURRENCY', rateEnteredAt: 1, convertedGroupAmountMinor: 20000, categoryId: 'food', categorySource: 'AUTO' };
  const requestOf = async (g: string, kind: string) => (await one('SELECT * FROM change_requests WHERE group_id = ? AND kind = ?', g, kind));

  // Three requests mentioning Bala (pB), all closed before Bob deletes his account: Alice's expense-deletion request
  // (cancelled), Carol's payment to Bob (rejected by Bob) and Alice's ownership hand-over to Bob (cancelled).
  async function closedRequests() {
    const t = await trip();
    expect((await create(t.alice, t.g, lunch)).status).toBe(200);
    expect((await request(t.alice, t.g, { kind: 'delete', expenseId: 'e1', expectedRevision: await rev(t.g, 'e1') })).status).toBe(200);
    const del = await requestOf(t.g, 'EXPENSE_DELETE');
    expect((await call(t.alice, 'v2CancelRequest', { operationId: op(), requestId: del.request_id })).status).toBe(200);
    expect((await create(t.carol, t.g, payment('p1', 'pC', 'pB'))).code).toBe('APPROVAL_REQUIRED');
    const pay = await requestOf(t.g, 'EXPENSE_CREATE');
    expect((await call(t.bob, 'v2RespondToRequest', { operationId: op(), requestId: pay.request_id, approve: false })).status).toBe(200);
    expect((await call(t.alice, 'v2TransferOwnership', { operationId: op(), groupId: t.g, successorUid: t.bob.uid })).status).toBe(200);
    const own = await requestOf(t.g, 'OWNER_TRANSFER');
    expect((await call(t.alice, 'v2CancelRequest', { operationId: op(), requestId: own.request_id })).status).toBe(200);
    // Before deletion every snapshot carries the name.
    for (const r of [del, pay, own]) expect((await one('SELECT payload_json FROM change_requests WHERE request_id = ?', r.request_id)).payload_json).toContain('Bala');
    return { ...t, ids: { del: del.request_id, pay: pay.request_id, own: own.request_id } };
  }

  async function check(t: Awaited<ReturnType<typeof closedRequests>>) {
    const before = await all(t.g);
    expect((await call(t.bob, 'v2DeleteAccount', { confirm: true })).status).toBe(200);
    expect((await one("SELECT display_name FROM participants WHERE group_id = ? AND participant_id = 'pB'", t.g)).display_name).toBe('Former member');

    // What other members are shown: no trace of the name, except inside the expense's own description.
    const listed = await call(t.alice, 'v2ListRequests', { groupId: t.g });
    expect(listed.status).toBe(200);
    expect(JSON.stringify(listed.data).replaceAll('Cake for Bala', '')).not.toContain('Bala');
    // At rest too, including rows outside the 30-day listing window.
    const after = await all(t.g);
    for (const r of after) expect(r.payload_json.replaceAll('Cake for Bala', '')).not.toContain('Bala');

    const p = (id: string) => JSON.parse(after.find((r) => r.request_id === id)!.payload_json);
    const was = (id: string) => JSON.parse(before.find((r) => r.request_id === id)!.payload_json);
    const del = p(t.ids.del), pay = p(t.ids.pay), own = p(t.ids.own);
    expect(del.review.names).toEqual({ pA: 'Asha', pB: 'Former member', pC: 'Chitra' });
    expect(del.review.before.description).toBe('Cake for Bala');
    expect(del.summary.description).toBe('Cake for Bala');
    expect(pay.review.payment).toMatchObject({ senderName: 'Chitra', receiverName: 'Former member', senderParticipantId: 'pC', receiverParticipantId: 'pB', amountMinor: 10000 });
    expect(pay.names.pB).toBe('Former member');
    expect(own).toEqual({ ...was(t.ids.own), successorName: 'Former member' });
    // Only the names changed: amounts, effects, bindings and everything else are byte-for-byte the same.
    const strip = (x: any) => JSON.parse(JSON.stringify(x).replaceAll('"Bala"', '"Former member"'));
    for (const id of Object.values(t.ids)) expect(p(id)).toEqual(strip(was(id)));
    // Decision history is untouched.
    for (const r of before) {
      const a = after.find((x) => x.request_id === r.request_id)!;
      expect({ ...a, payload_json: null }).toEqual({ ...r, payload_json: null });
    }
    expect((await one("SELECT vote FROM change_request_votes WHERE request_id = ? AND uid = ?", t.ids.pay, t.bob.uid)).vote).toBe('reject');
  }
  const all = async (g: string) => (await env.DB.prepare('SELECT * FROM change_requests WHERE group_id = ? ORDER BY request_id').bind(g).all<any>()).results;

  it('in a group the person is still in', async () => {
    await check(await closedRequests());
  });

  it('in a group the person had already left', async () => {
    const t = await closedRequests();
    expect((await call(t.bob, 'v2LeaveGroup', { operationId: op(), groupId: t.g })).status).toBe(200);
    await check(t);
  });

  it('leaves requests that never mentioned the person alone', async () => {
    const t = await closedRequests();
    const other = await trip();
    expect((await create(other.alice, other.g, lunch)).status).toBe(200);
    expect((await request(other.alice, other.g, { kind: 'delete', expenseId: 'e1', expectedRevision: await rev(other.g, 'e1') })).status).toBe(200);
    const untouched = await all(other.g);
    expect((await call(t.bob, 'v2DeleteAccount', { confirm: true })).status).toBe(200);
    expect(await all(other.g)).toEqual(untouched);
  });
});
