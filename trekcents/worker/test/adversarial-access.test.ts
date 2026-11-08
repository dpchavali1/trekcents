// Real Worker + D1 adversarial authorization checks. No external accounts or production requests.
// An untrusted groupId, operationId, or guessed receipt ID never confers permission.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

let serial = Math.floor(Math.random() * 1e7);
const next = () => ++serial;
const ORIGIN = 'https://api.test';
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(next() >> 16) & 255}.${(serial >> 8) & 255}.${serial & 255}`;
  const res = await SELF.fetch(`${ORIGIN}/v1/auth/register`, {
    method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}',
  });
  expect(res.status).toBe(200);
  const data = ((await res.json()) as any).data;
  return { uid: data.uid, token: data.accessToken, ip };
}
async function call(u: User, name: string, body: unknown, expectedAccount?: string) {
  const res = await SELF.fetch(`${ORIGIN}/v1/call/${name}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip,
      ...(expectedAccount === undefined ? {} : { 'X-Expected-Account': expectedAccount }),
    },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as any;
  return { status: res.status, code: json.error?.details?.code as string | undefined, data: json.data };
}
async function feed(u: User, groupId: string) {
  const res = await SELF.fetch(`${ORIGIN}/v1/groups/${groupId}/changes?since=0`, {
    headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip },
  });
  const json = (await res.json()) as any;
  return { status: res.status, code: json.error?.details?.code as string | undefined };
}
const op = () => `attack-${next()}`;
const expense = (id: string) => ({
  expenseId: id, description: 'Test', expenseDate: '2026-11-02', payerParticipantId: 'pA',
  splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'INR', originalAmountMinor: 1500,
  originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
  rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 1500,
  categoryId: 'food', categorySource: 'AUTO',
});
async function createGroup(owner: User) {
  const groupId = `guard-${next()}`;
  const result = await call(owner, 'v2CreateGroup', {
    operationId: op(), groupId, name: 'Authorization boundary', groupCurrencyCode: 'INR',
    accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'A' }], creatorParticipantId: 'pA',
  });
  expect(result.status).toBe(200);
  return groupId;
}
async function countExpenses(groupId: string) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS total FROM expenses WHERE group_id = ?')
    .bind(groupId).first<{ total: number }>();
  return row?.total ?? 0;
}

describe('adversarial multi-tenant boundaries', () => {
  it('outsider cannot read, create expense, or issue a privileged invite by guessing a real group ID', async () => {
    const owner = await user();
    const outsider = await user();
    const groupId = await createGroup(owner);
    expect(await feed(outsider, groupId)).toMatchObject({ status: 403, code: 'ACCESS_DENIED' });

    const before = await countExpenses(groupId);
    const add = await call(outsider, 'v2CreateExpense', { operationId: op(), groupId, expense: expense(`e-${next()}`) });
    expect(add).toMatchObject({ status: 403, code: 'ACCESS_DENIED' });
    const invite = await call(outsider, 'v2CreateInvite', { groupId, role: 'editor' });
    expect(invite).toMatchObject({ status: 403, code: 'ACCESS_DENIED' });
    expect(await countExpenses(groupId)).toBe(before);
  });

  it('membership in one group does not authorize reading or writing a different group', async () => {
    const alice = await user();
    const bob = await user();
    const aliceGroup = await createGroup(alice);
    const bobGroup = await createGroup(bob);
    expect((await feed(bob, bobGroup)).status).toBe(200); // credentials are valid; this is an IDOR check
    expect(await feed(bob, aliceGroup)).toMatchObject({ status: 403, code: 'ACCESS_DENIED' });

    const attemptedId = `e-${next()}`;
    expect(await call(bob, 'v2CreateExpense', {
      operationId: op(), groupId: aliceGroup, expense: expense(attemptedId),
    })).toMatchObject({ status: 403, code: 'ACCESS_DENIED' });
    expect(await countExpenses(aliceGroup)).toBe(0);
    expect(await countExpenses(bobGroup)).toBe(0);
  });

  it('view-only membership cannot be used to write or escalate privileges', async () => {
    const owner = await user();
    const groupId = await createGroup(owner);
    const viewer = await user();
    const invitation = await call(owner, 'v2CreateInvite', { groupId, role: 'viewer' });
    expect(invitation.status).toBe(200);
    expect((await call(viewer, 'v2RedeemInvite', { token: invitation.data.token })).status).toBe(200);
    expect((await feed(viewer, groupId)).status).toBe(200);

    const before = await countExpenses(groupId);
    expect(await call(viewer, 'v2CreateExpense', { operationId: op(), groupId, expense: expense(`e-${next()}`) }))
      .toMatchObject({ status: 403, code: 'ROLE_FORBIDDEN' });
    expect(await call(viewer, 'v2CreateInvite', { groupId, role: 'editor' }))
      .toMatchObject({ status: 403, code: 'ROLE_FORBIDDEN' });
    expect(await countExpenses(groupId)).toBe(before);
  });

  it('revocation cuts off reads and writes without erasing the original group', async () => {
    const owner = await user();
    const groupId = await createGroup(owner);
    const editor = await user();
    const invitation = await call(owner, 'v2CreateInvite', { groupId, role: 'editor' });
    expect(invitation.status).toBe(200);
    expect((await call(editor, 'v2RedeemInvite', { token: invitation.data.token })).status).toBe(200);
    expect((await feed(editor, groupId)).status).toBe(200);

    const revoke = await call(owner, 'v2RevokeAccess', { operationId: op(), groupId, targetUid: editor.uid });
    expect(revoke.status).toBe(200);
    expect(await feed(editor, groupId)).toMatchObject({ status: 403, code: 'ACCESS_REVOKED' });
    const before = await countExpenses(groupId);
    expect(await call(editor, 'v2CreateExpense', { operationId: op(), groupId, expense: expense(`e-${next()}`) }))
      .toMatchObject({ status: 403, code: 'ACCESS_REVOKED' });
    expect(await countExpenses(groupId)).toBe(before);
    expect((await feed(owner, groupId)).status).toBe(200);
  });

  it('replaying an operation ID from a different account never reveals the saved result', async () => {
    const owner = await user();
    const outsider = await user();
    const groupId = await createGroup(owner);
    const operationId = op();
    const expenseId = `e-${next()}`;
    const body = { operationId, groupId, expense: expense(expenseId) };
    const saved = await call(owner, 'v2CreateExpense', body);
    expect(saved.status).toBe(200);
    const before = await countExpenses(groupId);

    // Replaying a known operation ID must not return the other member's cached result.
    const replay = await call(outsider, 'v2CreateExpense', body);
    expect(replay).toMatchObject({ status: 403, code: 'ACCESS_DENIED' });
    expect(replay.data).toBeUndefined();
    expect(await countExpenses(groupId)).toBe(before);
  });

  it('an expected-account mismatch refuses a valid bearer before any mutation', async () => {
    const owner = await user();
    const other = await user();
    const groupId = await createGroup(owner);
    const before = await countExpenses(groupId);
    const denied = await call(owner, 'v2CreateExpense', {
      operationId: op(), groupId, expense: expense(`e-${next()}`),
    }, other.uid);
    expect(denied).toMatchObject({ status: 412, code: 'ACCOUNT_CHANGED' });
    expect(await countExpenses(groupId)).toBe(before);
    // The same valid bearer still works with the correct account precondition.
    expect((await feed(owner, groupId)).status).toBe(200);
  });
});
