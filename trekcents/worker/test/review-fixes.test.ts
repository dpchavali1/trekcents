// Regression tests for the 2026-10-11 review, findings 1-5: departure boundary, removal, unlinking, participant approval, bound requests.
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

// Alice (owner, pA), Bob (pB) and Carol (pC) are signed in; Dora (pD) is a placeholder nobody holds, unless `withDora`.
async function trip(withDora = false) {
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
  return { alice, g, bob: await member('pB'), carol: await member('pC'), dora: withDora ? await member('pD') : null };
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

import { participantDoc } from '../src/docs';
import { summarize } from '../../src/domain/settle';
import { todayIn, nextDay } from '../../src/domain/dates';
import { repaymentFields } from '../../src/domain/repayment';
const actualSummary = async (g: string) => summarize(
  (await all('SELECT doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL', g)).map(r => JSON.parse(r.doc_json)),
  (await all('SELECT * FROM participants WHERE group_id = ?', g)).map(participantDoc), '2026-01-01');
const totals = async (g: string) => Object.fromEntries([...(await actualSummary(g)).people].map(([k, v]) => [k, [v.shareMinor, v.balanceMinor]]));
const TZ = 'Asia/Kolkata';
const auto = (id: string, date: string, more: object = {}) => exp(id, { splitMode: 'AUTO_ELIGIBLE', explicitParticipantIds: undefined, expenseDate: date, ...more });
const later = (days: number) => { let d = todayIn(TZ); for (let i = 0; i < days; i++) d = nextDay(d); return d; };
const participantRev = async (g: string, pid: string) => (await one('SELECT revision FROM participants WHERE group_id = ? AND participant_id = ?', g, pid)).revision;

describe('finding 1: leaving keeps existing allocations', () => {
  it('a zero-balance departure does not change already-saved automatic costs', async () => {
    const { alice, bob, g } = await trip();
    const date = todayIn(TZ);
    await spend(alice, g, auto('today-auto', date));
    await spend(alice, g, { expenseId: 'repay', ...repaymentFields({ from: 'pB', to: 'pA', amountMinor: 7500, currencyCode: 'INR', date, note: 'Paid', now: Date.now() }) });
    const before = await totals(g);
    expect(before.pB[1]).toBe(0);
    expect((await call(bob, 'v2LeaveGroup', { groupId: g, operationId: op() })).status).toBe(200);
    expect(await totals(g)).toEqual(before);
  });
  it('future-dated automatic expenses keep the leaver; later ones do not', async () => {
    const { alice, bob, g } = await trip();
    const far = later(10);
    await spend(alice, g, auto('future', far));
    const date = todayIn(TZ);
    await spend(alice, g, { expenseId: 'repay', ...repaymentFields({ from: 'pB', to: 'pA', amountMinor: 7500, currencyCode: 'INR', date, note: 'Paid', now: Date.now() }) });
    const before = await totals(g);
    expect((await call(bob, 'v2LeaveGroup', { groupId: g, operationId: op() })).status).toBe(200);
    expect(await totals(g)).toEqual(before);
    await spend(alice, g, auto('after', later(30)));
    expect((await totals(g)).pB[0]).toBe(before.pB[0]);
  });
  it('a new automatic expense on the departure day leaves them out when nothing existing needs them', async () => {
    const { alice, bob, g } = await trip();
    expect((await call(bob, 'v2LeaveGroup', { groupId: g, operationId: op() })).status).toBe(200);
    await spend(alice, g, auto('after', todayIn(TZ)));
    expect((await totals(g)).pB).toEqual([0, 0]);
  });
});

describe('finding 2: removing a named person', () => {
  it('stops new automatic shares but keeps earlier costs', async () => {
    const { alice, g } = await trip();
    const date = todayIn(TZ);
    await spend(alice, g, auto('old', date));
    const before = await totals(g);
    expect((await call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pD', expectedRevision: await participantRev(g, 'pD'), isActive: false })).status).toBe(200);
    expect(await totals(g)).toEqual(before);
    expect((await one("SELECT left_date FROM participants WHERE group_id = ? AND participant_id = 'pD'", g)).left_date).not.toBeNull();
    await spend(alice, g, auto('new', later(30)));
    expect((await totals(g)).pD[0]).toBe(before.pD[0]);
  });
  it('with nothing existing, the removal day itself is already excluded', async () => {
    const { alice, g } = await trip();
    await call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pD', expectedRevision: await participantRev(g, 'pD'), isActive: false });
    await spend(alice, g, auto('after-removal', todayIn(TZ)));
    expect((await totals(g)).pD[0]).toBe(0);
  });
});

describe('finding 3: unlinking needs a settled balance', () => {
  it('a member who owes cannot unlink themselves to leave', async () => {
    const { bob, g } = await owing();
    expect((await call(bob, 'v2LinkSelf', { groupId: g, operationId: op(), participantId: null })).code).toBe('BALANCE_NOT_ZERO');
    expect((await call(bob, 'v2LinkSelf', { groupId: g, operationId: op(), participantId: 'pD' })).code).toBe('BALANCE_NOT_ZERO');
    expect((await call(bob, 'v2LeaveGroup', { groupId: g, operationId: op() })).code).toBe('BALANCE_NOT_ZERO');
  });
  it('the owner cannot unlink or reassign someone who owes', async () => {
    const { alice, bob, g } = await owing();
    expect((await call(alice, 'v2SetLink', { groupId: g, operationId: op(), targetUid: bob.uid, participantId: null })).code).toBe('BALANCE_NOT_ZERO');
    expect((await call(alice, 'v2SetLink', { groupId: g, operationId: op(), targetUid: bob.uid, participantId: 'pD' })).code).toBe('BALANCE_NOT_ZERO');
  });
  it('at zero, a mistaken identity can still be corrected', async () => {
    const { alice, bob, g } = await trip();
    expect((await call(bob, 'v2LinkSelf', { groupId: g, operationId: op(), participantId: 'pD' })).status).toBe(200);
    expect((await call(alice, 'v2ResolveClaim', { groupId: g, operationId: op(), targetUid: bob.uid, approve: true })).status).toBe(200);
    expect((await call(bob, 'v2LinkSelf', { groupId: g, operationId: op(), participantId: null })).status).toBe(200);
  });
});

describe('finding 4: join changes that alter allocations need approval', () => {
  const setup = async () => {
    const t = await trip(true);
    await spend(t.alice, t.g, auto('auto', '2026-02-01'));
    await call(t.alice, 'v2SetApprovalRequired', { groupId: t.g, enabled: true });
    return t;
  };
  const change = async (u: User, g: string, more: object) => call(u, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pB', expectedRevision: await participantRev(g, 'pB'), ...more });
  it('refuses the direct change, applies it once everyone affected agrees', async () => {
    const { alice, bob, carol, dora, g } = await setup();
    const res = await change(bob, g, { effectiveFromDate: '2026-03-01' });
    expect(res.code).toBe('APPROVAL_REQUIRED');
    expect((await totals(g)).pB[0]).toBe(7500);
    const req = await call(bob, 'v2RequestParticipantChange', { operationId: op(), groupId: g, kind: 'update',
      participant: { participantId: 'pB', expectedRevision: await participantRev(g, 'pB'), effectiveFromDate: '2026-03-01' } });
    expect(req.status).toBe(200);
    expect(req.data.status).toBe('pending');
    expect((await totals(g)).pB[0]).toBe(7500);
    await respond(alice, req.data.requestId, true);
    await respond(carol, req.data.requestId, true);
    expect((await respond(dora!, req.data.requestId, true)).data.status).toBe('approved');
    expect((await totals(g)).pB[0]).toBe(0);
  });
  it('renames stay direct, and so do changes that alter no existing split', async () => {
    const { bob, g } = await setup();
    expect((await change(bob, g, { displayName: 'Balu' })).status).toBe(200);
    expect((await change(bob, g, { effectiveFromDate: '2026-01-15' })).status).toBe(200);
  });
  it('retroactive additions that join existing automatic splits need the new person\'s own agreement, so are refused', async () => {
    const { alice, g } = await setup();
    const res = await call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pE', displayName: 'Esha', joiningPolicy: 'RETROACTIVE', effectiveFromDate: '2026-01-01' });
    expect(res.code).toBe('UNLINKED_CONSENT_REQUIRED');
  });
  it('with approval off the change is direct', async () => {
    const { alice, bob, g } = await setup();
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: false });
    expect((await change(bob, g, { effectiveFromDate: '2026-03-01' })).status).toBe(200);
  });
});

describe('finding 5: approvals are bound to the state that was reviewed', () => {
  it('goes stale when someone affected unlinks before the votes complete', async () => {
    const { alice, bob, carol, dora, g } = await trip(true);
    // Dora is only in the proposed version, so she has no balance yet and may unlink.
    const e = await spend(alice, g, exp('approval-auto'));
    const req = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'approval-auto', expectedRevision: e.revision, kind: 'update',
      expense: auto('approval-auto', '2026-02-01') });
    expect(req.status).toBe(200);
    expect((await call(dora!, 'v2LinkSelf', { groupId: g, operationId: op(), participantId: null })).status).toBe(200);
    await respond(bob, req.data.requestId, true);
    await respond(carol, req.data.requestId, true);
    expect((await respond(dora!, req.data.requestId, true)).data.status).toBe('stale');
    expect((await one('SELECT revision FROM expenses WHERE group_id = ? AND expense_id = ?', g, 'approval-auto')).revision).toBe(e.revision);
  });
  it('still applies when nothing relevant changed', async () => {
    const { alice, bob, carol, dora, g } = await trip(true);
    const e = await spend(alice, g, auto('ok', '2026-02-01'));
    const req = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'ok', expectedRevision: e.revision, kind: 'delete' });
    await respond(bob, req.data.requestId, true);
    await respond(carol, req.data.requestId, true);
    expect((await respond(dora!, req.data.requestId, true)).data.status).toBe('approved');
  });
});
