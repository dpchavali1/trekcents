// v2DeleteGroup: an owner can hard-delete a group nobody else is in (sample and throwaway groups).
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createExpense } from '../src/expenses';
import { deleteGroup } from '../src/groupDeletion';
import { deleteGroupRows, GROUP_TABLES } from '../src/groupData';
import { raceBeforeWrite } from './race';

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
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, {
    method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body),
  });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
}
const op = () => `op-${next()}`;
const count = async (table: string, g: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE group_id = ?`).bind(g).first<{ n: number }>())!.n;

async function solo(owner: User) {
  const g = `del-${next()}`;
  const r = await call(owner, 'v2CreateGroup', {
    operationId: op(), groupId: g, name: 'Sample', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }], creatorParticipantId: 'pA',
  });
  expect(r.status).toBe(200);
  const e = await call(owner, 'v2CreateExpense', {
    operationId: op(), groupId: g, expense: {
      expenseId: 'e1', description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB'],
      originalCurrencyCode: 'INR', originalAmountMinor: 30000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
      rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 30000, categoryId: 'food', categorySource: 'AUTO',
    },
  });
  expect(e.status).toBe(200);
  return g;
}

describe('v2DeleteGroup', () => {
  it('removes every row of a solo group and leaves other groups alone', async () => {
    const alice = await user();
    const g = await solo(alice);
    const other = await solo(alice);
    const r = await call(alice, 'v2DeleteGroup', { operationId: op(), groupId: g });
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ deleted: true });
    for (const t of ['groups', 'access', 'participants', 'expenses', 'operations']) expect(await count(t, g)).toBe(0);
    expect(await count('expenses', other)).toBe(1);
    const audit = await env.DB.prepare("SELECT target_id FROM admin_audit WHERE action = 'user.group-delete' AND target_id = ?").bind(g).first();
    expect(audit).not.toBeNull();
  });

  it('refuses while anyone else is in the group', async () => {
    const alice = await user(); const bob = await user();
    const g = await solo(alice);
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    expect((await call(bob, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
    const r = await call(alice, 'v2DeleteGroup', { operationId: op(), groupId: g });
    expect(r.code).toBe('GROUP_HAS_MEMBERS');
    expect(await count('groups', g)).toBe(1);
  });

  it('is owner-only and not available to strangers', async () => {
    const alice = await user(); const bob = await user();
    const g = await solo(alice);
    expect((await call(bob, 'v2DeleteGroup', { operationId: op(), groupId: g })).code).toBe('ACCESS_DENIED');
    expect(await count('groups', g)).toBe(1);
  });

  it('a repeat after success finds no access', async () => {
    const alice = await user();
    const g = await solo(alice);
    const id = op();
    expect((await call(alice, 'v2DeleteGroup', { operationId: id, groupId: g })).status).toBe(200);
    expect((await call(alice, 'v2DeleteGroup', { operationId: id, groupId: g })).code).toBe('ACCESS_DENIED');
  });
});

describe('races with group deletion', () => {
  const expenseBody = (g: string) => ({
    operationId: op(), groupId: g, expense: {
      expenseId: `e${next()}`, description: 'Late', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB'],
      originalCurrencyCode: 'INR', originalAmountMinor: 100, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
      rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 100, categoryId: 'food', categorySource: 'AUTO',
    },
  });

  it('a write that loses to the group being deleted leaves no orphan rows', async () => {
    const alice = await user();
    const g = await solo(alice);
    const racing = raceBeforeWrite(env, () => deleteGroupRows(env.DB, g)); // the delete commits after the write's reads, before its batch
    await expect(createExpense(racing, alice.uid, expenseBody(g), Date.now())).rejects.toBeDefined();
    for (const t of GROUP_TABLES) expect(await count(t, g)).toBe(0);
    expect(await count('groups', g)).toBe(0);
  });

  it('a join that lands between the member check and the delete stops the delete', async () => {
    const alice = await user(); const bob = await user();
    const g = await solo(alice);
    const racing = raceBeforeWrite(env, () => env.DB.prepare(
      "INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'editor', 1, 1, 1, ?)",
    ).bind(g, bob.uid, bob.uid).run());
    await expect(deleteGroup(racing, alice.uid, { operationId: op(), groupId: g }, Date.now())).rejects.toMatchObject({ code: 'GROUP_HAS_MEMBERS' });
    expect(await count('groups', g)).toBe(1);
    expect(await count('expenses', g)).toBe(1);
    expect(await count('access', g)).toBe(2);
  });

  it('a rejected delete leaves the surviving group\'s receipt objects in the bucket', async () => {
    const alice = await user(); const bob = await user();
    const g = await solo(alice);
    const key = `receipts/${g}/r1`;
    await env.DB.prepare(`INSERT INTO receipts (group_id, receipt_id, r2_key, status, doc_json, revision, created_at, updated_at) VALUES (?, 'r1', ?, 'READY', '{}', 1, 1, 1)`).bind(g, key).run();
    await env.RECEIPTS.put(key, new Uint8Array([1, 2, 3]));
    const racing = raceBeforeWrite(env, () => env.DB.prepare(
      "INSERT INTO access (group_id, uid, role, joined_at, revision, updated_at, updated_by) VALUES (?, ?, 'editor', 1, 1, 1, ?)",
    ).bind(g, bob.uid, bob.uid).run());
    await expect(deleteGroup(racing, alice.uid, { operationId: op(), groupId: g }, Date.now())).rejects.toMatchObject({ code: 'GROUP_HAS_MEMBERS' });
    expect(await env.RECEIPTS.get(key)).not.toBeNull();
  });

  it('a successful delete removes the receipt objects', async () => {
    const alice = await user();
    const g = await solo(alice);
    const key = `receipts/${g}/r1`;
    await env.DB.prepare(`INSERT INTO receipts (group_id, receipt_id, r2_key, status, doc_json, revision, created_at, updated_at) VALUES (?, 'r1', ?, 'READY', '{}', 1, 1, 1)`).bind(g, key).run();
    await env.RECEIPTS.put(key, new Uint8Array([1, 2, 3]));
    await deleteGroup(env, alice.uid, { operationId: op(), groupId: g }, Date.now());
    expect(await env.RECEIPTS.get(key)).toBeNull();
  });
});
