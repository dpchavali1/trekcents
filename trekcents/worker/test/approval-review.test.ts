// Finding 6: a request carries what the voter must see, the current and proposed values and each person's effect.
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
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
}
const op = () => `op-${next()}`;
async function trip() {
  const alice = await user(); const g = `rev-${next()}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }], creatorParticipantId: 'pA' });
  const member = async (pid: string) => {
    const u = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    await call(u, 'v2RedeemInvite', { token: inv.data.token });
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: u.uid, participantId: pid });
    await call(u, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: pid }); // accepts the owner's proposal
    return u;
  };
  return { alice, g, bob: await member('pB'), carol: await member('pC') };
}
const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB', 'pC'],
  originalCurrencyCode: 'INR', originalAmountMinor: 30000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
  rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 30000, categoryId: 'food', categorySource: 'AUTO', ...more,
});

describe('finding 6: requests show what would change', () => {
  it('an expense update carries before, after and each person\'s share and balance delta', async () => {
    const { alice, bob, g } = await trip();
    const e = (await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1') })).data;
    const req = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: e.revision, kind: 'update',
      expense: exp('e1', { description: 'Dinner', payerParticipantId: 'pB', originalAmountMinor: 60000, convertedGroupAmountMinor: 60000, expenseDate: '2026-02-02', explicitParticipantIds: ['pA', 'pB'], receiptId: 'rc1' }) });
    expect(req.status).toBe(200);
    const list = (await call(bob, 'v2ListRequests', { groupId: g })).data.requests;
    const review = list.find((r: any) => r.requestId === req.data.requestId).payload.review;
    expect(review.before).toMatchObject({ description: 'Lunch', amountMinor: 30000, originalAmountMinor: 30000, originalCurrencyCode: 'INR', rate: '1', payerParticipantId: 'pA', expenseDate: '2026-02-01', splitIds: ['pA', 'pB', 'pC'] });
    expect(review.before.receiptId ?? null).toBeNull();
    expect(review.after).toMatchObject({ description: 'Dinner', amountMinor: 60000, payerParticipantId: 'pB', expenseDate: '2026-02-02', splitIds: ['pA', 'pB'], receiptId: 'rc1' });
    expect(review.names).toMatchObject({ pA: 'Asha', pB: 'Bala', pC: 'Chitra' });
    const by = Object.fromEntries(review.effects.map((x: any) => [x.participantId, x]));
    // Before: A +20000, B -10000, C -10000. After: B paid 60000 shared A/B: A -30000, B +30000, C 0.
    expect(by.pA).toMatchObject({ shareDeltaMinor: 20000, balanceDeltaMinor: -50000 });
    expect(by.pB).toMatchObject({ shareDeltaMinor: 20000, balanceDeltaMinor: 40000 });
    expect(by.pC).toMatchObject({ shareDeltaMinor: -10000, balanceDeltaMinor: 10000 });
  });
  it('an owner transfer names the successor', async () => {
    const { alice, bob, g } = await trip();
    const r = await call(alice, 'v2TransferOwnership', { operationId: op(), groupId: g, successorUid: bob.uid });
    expect(r.data.payload.successorName).toBe('Bala');
  });
  it('a participant change carries per-person effects', async () => {
    const { alice, bob, g } = await trip();
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('auto', { splitMode: 'AUTO_ELIGIBLE', explicitParticipantIds: undefined }) });
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    const rev = (await env.DB.prepare('SELECT revision FROM participants WHERE group_id = ? AND participant_id = ?').bind(g, 'pB').first<any>()).revision;
    const req = await call(bob, 'v2RequestParticipantChange', { operationId: op(), groupId: g, kind: 'update', participant: { participantId: 'pB', expectedRevision: rev, effectiveFromDate: '2026-03-01' } });
    expect(req.status).toBe(200);
    const review = req.data.payload.review;
    const by = Object.fromEntries(review.effects.map((x: any) => [x.participantId, x]));
    expect(by.pB).toMatchObject({ shareDeltaMinor: -10000, balanceDeltaMinor: 10000 });
    expect(by.pA.balanceDeltaMinor).toBe(-5000);
  });
});
