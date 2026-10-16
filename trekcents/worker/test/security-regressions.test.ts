// Regression tests for findings S01-S08 of the 2026-10-12 security review (docs/SECURITY_REVIEW_2026-10-12.md). They began as the
// review's reproductions; every assertion now states the SECURE outcome. S11 (OAuth flow rate limit) is not covered here yet.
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

import { createRecoveryCode } from '../src/webauth/recovery';
import { cancelRequest, finalizeIfReady, revokeAccess } from '../src/membership';
import { setLink, resolveClaim } from '../src/groups';
import { raceBeforeWrite } from './race';

const claimedPayment = (amountMinor = 10000, more: object = {}) =>
  ({ expenseId: 'claimed-payment', ...repaymentFields({ from: 'pB', to: 'pA', amountMinor, currencyCode: 'INR', date: todayIn(TZ), note: 'Claimed paid', now: Date.now() }), ...more });

describe('S01: claimed repayments need the receiver', () => {
  it('a debtor cannot invent a repayment: it stays a pending request and does not touch the balance or the departure guard', async () => {
    const { alice, bob, g } = await owing();
    expect((await call(bob, 'v2LeaveGroup', { groupId: g, operationId: op() })).code).toBe('BALANCE_NOT_ZERO');
    const claim = await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: claimedPayment() });
    expect(claim.code).toBe('APPROVAL_REQUIRED');
    expect(claim.details.requestId).toEqual(expect.any(String));
    expect(await one("SELECT 1 AS x FROM expenses WHERE group_id = ? AND expense_id = 'claimed-payment'", g)).toBeNull();
    expect((await preview(bob, g)).balanceMinor).toBe(-10000);
    expect((await call(bob, 'v2LeaveGroup', { groupId: g, operationId: op() })).code).toBe('BALANCE_NOT_ZERO');
    // Retrying (any operation id) finds the same open request rather than filing another.
    expect((await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: claimedPayment() })).details.requestId).toBe(claim.details.requestId);
    const listed = (await call(alice, 'v2ListRequests', { groupId: g })).data.requests;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ kind: 'EXPENSE_CREATE', status: 'pending', requestedBy: bob.uid });
  });

  it('the receiver confirming makes it a real ledger entry; declining or cancelling never does', async () => {
    const { alice, bob, g } = await owing();
    const claim = await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: claimedPayment() });
    expect((await respond(alice, claim.details.requestId, true)).data.status).toBe('approved');
    expect((await totals(g)).pB[1]).toBe(0);
    expect((await call(bob, 'v2LeaveGroup', { groupId: g, operationId: op() })).status).toBe(200);

    const other = await owing();
    const declined = await call(other.bob, 'v2CreateExpense', { operationId: op(), groupId: other.g, expense: claimedPayment() });
    expect((await respond(other.alice, declined.details.requestId, false)).data.status).toBe('rejected');
    expect((await totals(other.g)).pB[1]).toBe(-10000);
  });

  it('the receiver can record money they received directly, and nobody can edit a payment into existence', async () => {
    const { alice, bob, g } = await owing();
    expect((await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: claimedPayment() })).status).toBe(200);
    expect((await totals(g)).pB[1]).toBe(0);
    // Turning an ordinary expense into a repayment, or changing a repayment's amount, is also a claim.
    const t = await owing();
    const sneak = await call(t.bob, 'v2CreateExpense', { operationId: op(), groupId: t.g, expense: exp('mine', { payerParticipantId: 'pB', explicitParticipantIds: ['pB', 'pC'], originalAmountMinor: 100, convertedGroupAmountMinor: 100 }) });
    expect(sneak.status).toBe(200);
    const edit = await call(t.bob, 'v2UpdateExpense', { operationId: op(), groupId: t.g, expectedRevision: 1, expense: { ...claimedPayment(10000, { expenseId: 'mine' }) } });
    expect(edit.code).toBe('APPROVAL_REQUIRED');
    expect((await totals(t.g)).pB[1]).toBe(-10000 + 100 - 50);
  });
});

describe('S02: restoring an expense needs the same agreement as deleting it', () => {
  it('a restore by an affected member files a request instead of reintroducing debt', async () => {
    const { alice, bob, carol, g } = await owing();
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    const req = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 1, kind: 'delete' });
    await respond(bob, req.data.requestId, true);
    expect((await respond(carol, req.data.requestId, true)).data.status).toBe('approved');
    expect((await totals(g)).pB[1]).toBe(0);
    const restored = await call(bob, 'v2RestoreExpense', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 2 });
    expect(restored.code).toBe('APPROVAL_REQUIRED');
    expect((await totals(g)).pB[1]).toBe(0);
    const reqs = (await call(bob, 'v2ListRequests', { groupId: g })).data.requests;
    expect(reqs).toHaveLength(2);
    expect(reqs.find((r: any) => r.requestId === restored.details.requestId)).toMatchObject({ kind: 'EXPENSE_RESTORE', status: 'pending' });
    // Once the others agree, the restore is applied.
    await respond(alice, restored.details.requestId, true);
    expect((await respond(carol, restored.details.requestId, true)).data.status).toBe('approved');
    expect((await totals(g)).pB[1]).toBe(-10000);
  });
});

describe('S08: creator grace ends once someone has settled against the entry', () => {
  it('the creator cannot delete an expense without consent after another member repaid it', async () => {
    const { alice, bob, g } = await owing();
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    await spend(alice, g, { expenseId: 'real-payment', ...repaymentFields({ from: 'pB', to: 'pA', amountMinor: 10000, currencyCode: 'INR', date: todayIn(TZ), note: 'Paid', now: Date.now() }) });
    expect((await totals(g)).pB[1]).toBe(0);
    const del = await call(alice, 'v2DeleteExpense', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 1 });
    expect(del.code).toBe('APPROVAL_REQUIRED');
    expect((await totals(g)).pB[1]).toBe(0);
  });
  it('still allows the creator to undo a mistake nobody has settled against', async () => {
    const { alice, g } = await owing();
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    expect((await call(alice, 'v2DeleteExpense', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 1 })).status).toBe(200);
  });
});

describe('S03: account merges cannot abandon debt or the last owner', () => {
  it('recovery into an identity in the same group is refused while the discarded claim owes money', async () => {
    const { alice, bob, g } = await owing();
    const target = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    await call(target, 'v2RedeemInvite', { token: inv.data.token });
    await call(alice, 'v2SetLink', { groupId: g, operationId: op(), targetUid: target.uid, participantId: 'pD' });
    await call(target, 'v2LinkSelf', { groupId: g, operationId: op(), participantId: 'pD' }); // accepts the owner's proposal
    const code = await createRecoveryCode(env, target.uid, Date.now());
    const rec = await call(bob, 'v2RecoverAccount', { code: code.code });
    expect(rec.status).toBe(412);
    expect(rec.code).toBe('BALANCE_NOT_ZERO');
    expect(rec.details.balanceMinor).toBe(-10000);
    expect(rec.details.currencyCode).toBe((await one('SELECT currency_code FROM groups WHERE group_id = ?', g)).currency_code);
    expect(rec.details.currencyCode).toMatch(/^[A-Z]{3}$/);
    expect((await one("SELECT claimed_by_uid FROM participants WHERE group_id = ? AND participant_id = 'pB'", g)).claimed_by_uid).toBe(bob.uid);
    expect((await one('SELECT COUNT(*) AS n FROM access WHERE group_id = ? AND uid = ? AND revoked_at IS NULL', g, bob.uid)).n).toBe(1);
    // The recovery code was not spent by the refused attempt.
    expect((await one('SELECT COUNT(*) AS n FROM recovery_codes WHERE uid = ?', target.uid)).n).toBe(1);
  });

  it('at a zero balance the merge goes through, and an owner folded into a non-owner leaves the group owned', async () => {
    const { alice, g } = await trip();
    const other = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    await call(other, 'v2RedeemInvite', { token: inv.data.token });
    const code = await createRecoveryCode(env, other.uid, Date.now());
    expect((await call(alice, 'v2RecoverAccount', { code: code.code })).status).toBe(200);
    expect((await one("SELECT COUNT(*) AS n FROM access WHERE group_id = ? AND role = 'owner' AND revoked_at IS NULL", g)).n).toBe(1);
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', g, other.uid)).role).toBe('owner');
  });
});

describe('S04: participant-change consent is bound to the monetary effect', () => {
  it('an expense change after the participant request was reviewed makes that request stale instead of applying it', async () => {
    const { alice, bob, carol, dora, g } = await trip(true);
    await spend(alice, g, auto('auto', '2026-02-01'));
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    const participantReq = await call(bob, 'v2RequestParticipantChange', { groupId: g, operationId: op(), kind: 'update', participant: { participantId: 'pB', expectedRevision: await participantRev(g, 'pB'), effectiveFromDate: '2026-03-01' } });
    expect(participantReq.data.payload.review.effects.find((e: any) => e.participantId === 'pB').balanceDeltaMinor).toBe(7500);
    await respond(alice, participantReq.data.requestId, true);
    const expenseReq = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'auto', expectedRevision: 1, kind: 'update', expense: auto('auto', '2026-02-01', { originalAmountMinor: 3000000, convertedGroupAmountMinor: 3000000 }) });
    await respond(bob, expenseReq.data.requestId, true);
    await respond(carol, expenseReq.data.requestId, true);
    expect((await respond(dora!, expenseReq.data.requestId, true)).data.status).toBe('approved');
    expect((await totals(g)).pB[1]).toBe(-750000);
    await respond(dora!, participantReq.data.requestId, true);
    const last = await respond(carol, participantReq.data.requestId, true);
    expect(last.data.status).toBe('stale');
    expect((await totals(g)).pB[1]).toBe(-750000);
    expect((await one('SELECT effective_from FROM participants WHERE group_id = ? AND participant_id = ?', g, 'pB')).effective_from).not.toBe('2026-03-01');
  });
});

describe('S05: a closed request cannot commit its mutation', () => {
  it('a request cancelled just before the child write leaves the expense untouched', async () => {
    const { alice, g } = await owing();
    const req = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 1, kind: 'update', expense: exp('e1', { originalAmountMinor: 60000, convertedGroupAmountMinor: 60000 }) });
    await env.DB.prepare("UPDATE change_request_votes SET vote = 'approve' WHERE request_id = ?").bind(req.data.requestId).run();
    const racing = raceBeforeWrite(env, () => cancelRequest(env, alice.uid, { requestId: req.data.requestId, operationId: op() }, Date.now()));
    await finalizeIfReady(racing, req.data.requestId, Date.now());
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', req.data.requestId)).status).toBe('cancelled');
    const doc = JSON.parse((await one("SELECT doc_json FROM expenses WHERE group_id = ? AND expense_id = 'e1'", g)).doc_json);
    expect(doc.convertedGroupAmountMinor).toBe(30000);
    expect(doc.revision).toBe(1);
  });

  it('an approved request applies its mutation and its approved status together', async () => {
    const { alice, g } = await owing();
    const req = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 1, kind: 'update', expense: exp('e1', { originalAmountMinor: 60000, convertedGroupAmountMinor: 60000 }) });
    await env.DB.prepare("UPDATE change_request_votes SET vote = 'approve' WHERE request_id = ?").bind(req.data.requestId).run();
    await finalizeIfReady(env, req.data.requestId, Date.now());
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', req.data.requestId)).status).toBe('approved');
    expect(JSON.parse((await one("SELECT doc_json FROM expenses WHERE group_id = ? AND expense_id = 'e1'", g)).doc_json).convertedGroupAmountMinor).toBe(60000);
  });

  it('an expired request is not applied even if it was fully voted', async () => {
    const { alice, g } = await owing();
    const req = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 1, kind: 'delete' });
    await env.DB.prepare("UPDATE change_request_votes SET vote = 'approve' WHERE request_id = ?").bind(req.data.requestId).run();
    await finalizeIfReady(env, req.data.requestId, Date.now() + 365 * 24 * 3600_000);
    expect((await one("SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = 'e1'", g)).deleted_at).toBeNull();
  });
});

describe('S06: owner claim actions are guarded by the actor\'s live owner access', () => {
  it('an owner demoted after authorization cannot assign another member an identity', async () => {
    const { alice, bob, carol, g } = await trip();
    const transfer = await call(alice, 'v2TransferOwnership', { groupId: g, operationId: op(), successorUid: bob.uid });
    const racing = raceBeforeWrite(env, () => respond(bob, transfer.data.requestId, true));
    await expect(setLink(racing, alice.uid, { groupId: g, operationId: op(), targetUid: carol.uid, participantId: 'pD' }, Date.now()))
      .rejects.toMatchObject({ code: 'ROLE_FORBIDDEN' });
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', g, alice.uid)).role).toBe('editor');
    expect((await one("SELECT claimed_by_uid FROM participants WHERE group_id = ? AND participant_id = 'pD'", g)).claimed_by_uid).toBeNull();
  });

  it('an owner revoked after authorization cannot approve a pending participant claim', async () => {
    const { alice, bob, g } = await trip();
    await call(alice, 'v2LinkSelf', { groupId: g, operationId: op(), participantId: null });
    await call(alice, 'v2SetClaimApproval', { groupId: g, enabled: true });
    const claimant = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    await call(claimant, 'v2RedeemInvite', { token: inv.data.token });
    await call(claimant, 'v2LinkSelf', { groupId: g, operationId: op(), participantId: 'pD' });
    const transfer = await call(alice, 'v2TransferOwnership', { groupId: g, operationId: op(), successorUid: bob.uid });
    const racing = raceBeforeWrite(env, async () => {
      await respond(bob, transfer.data.requestId, true);
      await revokeAccess(env, bob.uid, { groupId: g, operationId: op(), targetUid: alice.uid }, Date.now());
    });
    await expect(resolveClaim(racing, alice.uid, { groupId: g, operationId: op(), targetUid: claimant.uid, approve: true }, Date.now()))
      .rejects.toMatchObject({ code: 'ACCESS_REVOKED' });
    expect((await one('SELECT revoked_at FROM access WHERE group_id = ? AND uid = ?', g, alice.uid)).revoked_at).not.toBeNull();
    expect((await one("SELECT claimed_by_uid FROM participants WHERE group_id = ? AND participant_id = 'pD'", g)).claimed_by_uid).toBeNull();
  });

  it('a no-op assignment is not recorded for an owner who was demoted in the race', async () => {
    const { alice, bob, carol, g } = await trip();
    const transfer = await call(alice, 'v2TransferOwnership', { groupId: g, operationId: op(), successorUid: bob.uid });
    const racing = raceBeforeWrite(env, () => respond(bob, transfer.data.requestId, true));
    const id = op();
    await expect(setLink(racing, alice.uid, { groupId: g, operationId: id, targetUid: carol.uid, participantId: 'pC' }, Date.now())).rejects.toMatchObject({ code: 'ROLE_FORBIDDEN' });
    expect(await one('SELECT 1 AS x FROM operations WHERE group_id = ? AND operation_id = ?', g, id)).toBeNull();
  });
});

describe('S07: a removal request is revalidated against current ownership', () => {
  it('ownership transfer closes the old removal, so the only owner can never be removed by it', async () => {
    const { alice, bob, g } = await owing();
    const p = await preview(alice, g, bob.uid);
    const removal = await propose(alice, g, bob.uid, p.version);
    expect(removal.data.status).toBe('pending');
    const transfer = await call(alice, 'v2TransferOwnership', { groupId: g, operationId: op(), successorUid: bob.uid });
    expect((await respond(bob, transfer.data.requestId, true)).data.status).toBe('approved');
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).role).toBe('owner');
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', removal.data.requestId)).status).toBe('stale');
    expect((await respond(bob, removal.data.requestId, true)).code).toBe('REQUEST_CLOSED');
    expect((await one("SELECT COUNT(*) AS n FROM access WHERE group_id = ? AND role = 'owner' AND revoked_at IS NULL", g)).n).toBe(1);
    expect((await one('SELECT revoked_at FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).revoked_at).toBeNull();
  });

  it('the finalizer itself refuses a removal whose requester or target roles changed (defence in depth)', async () => {
    const { alice, bob, g } = await owing();
    const p = await preview(alice, g, bob.uid);
    const removal = await propose(alice, g, bob.uid, p.version);
    // Ownership moves by some path that did not close the request: the old removal must still not apply.
    await env.DB.prepare("UPDATE access SET role = 'owner' WHERE group_id = ? AND uid = ?").bind(g, bob.uid).run();
    await env.DB.prepare("UPDATE access SET role = 'editor' WHERE group_id = ? AND uid = ?").bind(g, alice.uid).run();
    await env.DB.prepare("UPDATE change_request_votes SET vote = 'approve' WHERE request_id = ?").bind(removal.data.requestId).run();
    await finalizeIfReady(env, removal.data.requestId, Date.now());
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', removal.data.requestId)).status).toBe('stale');
    expect((await one('SELECT revoked_at FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).revoked_at).toBeNull();
  });
});

describe('review follow-ups', () => {
  it('only the receiver can delete a confirmed repayment', async () => {
    const { alice, bob, g } = await owing();
    const claim = await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: claimedPayment() });
    await respond(alice, claim.details.requestId, true);
    const v = (await one("SELECT revision FROM expenses WHERE group_id = ? AND expense_id = 'claimed-payment'", g)).revision;
    const del = await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'claimed-payment', expectedRevision: v });
    expect(del.code).toBe('APPROVAL_REQUIRED');
    expect((await totals(g)).pB[1]).toBe(0);
    expect((await call(alice, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'claimed-payment', expectedRevision: v })).status).toBe(200);
    expect((await totals(g)).pB[1]).toBe(-10000);
  });

  it('a pending update request is not returned for a restore of the same expense', async () => {
    const { alice, bob, g } = await owing();
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    const upd = await call(alice, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 1, kind: 'update', expense: exp('e1', { description: 'Dinner' }) });
    expect(upd.status).toBe(200);
    // The creator withdraws it within the grace window, leaving the update request pending.
    expect((await call(alice, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'e1', expectedRevision: 1 })).status).toBe(200);
    const restored = await call(bob, 'v2RestoreExpense', { groupId: g, operationId: op(), expenseId: 'e1', expectedRevision: 2 });
    expect(restored.code).toBe('APPROVAL_REQUIRED');
    expect(restored.details.requestId).not.toBe(upd.data.requestId);
    expect((await one('SELECT kind FROM change_requests WHERE request_id = ?', restored.details.requestId)).kind).toBe('EXPENSE_RESTORE');
  });

  it('a merge that promotes the kept identity to owner leaves an audit row', async () => {
    const { alice, g } = await trip();
    const other = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    await call(other, 'v2RedeemInvite', { token: inv.data.token });
    const code = await createRecoveryCode(env, other.uid, Date.now());
    expect((await call(alice, 'v2RecoverAccount', { code: code.code })).status).toBe(200);
    expect((await one("SELECT COUNT(*) AS n FROM audit WHERE group_id = ? AND type = 'OWNER_TRANSFERRED' AND subject_id = ?", g, other.uid)).n).toBe(1);
  });
});
