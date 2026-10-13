// Regression tests for findings R01-R03 and R06 (worker half) of docs/REVIEW_2026-10-13.md. Every assertion states the SECURE outcome.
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

import { createRecoveryCode, recoverAccount } from '../src/webauth/recovery';
import { cancelRequest, finalizeIfReady, revokeAccess } from '../src/membership';
import { setLink, resolveClaim } from '../src/groups';
import { raceBeforeWrite } from './race';

const claimedPayment = (amountMinor = 10000, more: object = {}) =>
  ({ expenseId: 'claimed-payment', ...repaymentFields({ from: 'pB', to: 'pA', amountMinor, currencyCode: 'INR', date: todayIn(TZ), note: 'Claimed paid', now: Date.now() }), ...more });


import { createExpense } from '../src/expenses';

describe('2026-10-13 review regressions', () => {
  it('R01: a confirmed payment cannot become an ordinary expense without the receiver', async () => {
    const {alice, bob, g} = await owing();
    await spend(alice, g, claimedPayment());
    expect((await totals(g)).pB[1]).toBe(0);
    const changed = await call(bob, 'v2UpdateExpense', {operationId: op(), groupId: g, expectedRevision: 1,
      expense: claimedPayment(10000, {categoryId: 'food', payerParticipantId: 'pA', explicitParticipantIds: ['pB']})});
    expect(changed.status).not.toBe(200);
    expect(changed.code).toBe('APPROVAL_REQUIRED');
    expect((await totals(g)).pB[1]).toBe(0);
  });
  it('R01: the receiver may still recategorize a payment they received', async () => {
    const {alice, g} = await owing();
    await spend(alice, g, claimedPayment());
    const r = await call(alice, 'v2UpdateExpense', {operationId: op(), groupId: g, expectedRevision: 1, expense: claimedPayment(10000, {categoryId: 'food'})});
    expect(r.status).toBe(200);
  });
  it('R01: creator grace cannot erase a confirmed payment with approval enabled', async () => {
    const {alice, bob, g} = await owing();
    await call(alice,'v2SetApprovalRequired',{groupId:g,enabled:true});
    const pending=await call(bob,'v2CreateExpense',{groupId:g,operationId:op(),expense:claimedPayment()});
    await respond(alice,pending.details.requestId,true);
    expect((await totals(g)).pB[1]).toBe(0);
    const recat = await call(bob,'v2UpdateExpense',{groupId:g,operationId:op(),expectedRevision:1,expense:claimedPayment(10000,{categoryId:'food'})});
    expect(recat.status).not.toBe(200);
    const del = await call(bob,'v2DeleteExpense',{groupId:g,operationId:op(),expenseId:'claimed-payment',expectedRevision:1});
    expect(del.status).not.toBe(200);
    expect((await totals(g)).pB[1]).toBe(0);
  });
  it('R02: deletion consent does not survive a change to the expense being deleted', async () => {
    const {alice, bob, carol, g} = await owing();
    await call(alice, 'v2SetApprovalRequired', {groupId:g, enabled:true});
    const req = await call(bob, 'v2RequestExpenseChange', {groupId:g, operationId:op(), expenseId:'e1', expectedRevision:1, kind:'delete'});
    expect(req.data.payload.review.before.amountMinor).toBe(30000);
    await respond(alice, req.data.requestId, true);
    expect((await call(alice, 'v2UpdateExpense', {groupId:g, operationId:op(), expectedRevision:1,
      expense:exp('e1', {originalAmountMinor:60000, convertedGroupAmountMinor:60000})})).status).toBe(200);
    expect((await respond(carol, req.data.requestId, true)).data.status).not.toBe('approved');
    const row = JSON.parse((await one('SELECT doc_json FROM expenses WHERE group_id=? AND expense_id=?', g, 'e1')).doc_json);
    expect(row.deletedAt ?? null).toBeNull();
    expect(row.convertedGroupAmountMinor).toBe(60000);
    expect((await one('SELECT status FROM change_requests WHERE request_id=?', req.data.requestId)).status).toBe('stale');
  });
  it('R03: a ledger write between merge balance validation and the final batch cannot abandon debt', async () => {
    const {alice, bob, g} = await trip();
    const other = await user();
    const invite = await call(alice, 'v2CreateInvite', {groupId:g, role:'editor'});
    await call(other, 'v2RedeemInvite', {token:invite.data.token});
    let fired = false;
    const racingDb = new Proxy(env.DB, {get(target, key) {
      if (key !== 'prepare') { const v = Reflect.get(target, key); return typeof v === 'function' ? v.bind(target) : v; }
      return (sql: string) => {
        const stmt = target.prepare(sql);
        if (!sql.startsWith('SELECT next_seq FROM groups')) return stmt;
        return new Proxy(stmt, {get(s, k) {
          if (k === 'bind') return (...args: unknown[]) => {
            const bound = s.bind(...args);
            return new Proxy(bound, {get(b, method) {
              if (method === 'first') return async (...a: unknown[]) => {
                const out = await (b.first as any)(...a);
                if (!fired) { fired = true; await createExpense(env, alice.uid, {groupId:g, operationId:op(), expense:exp('race-expense')}, Date.now()); }
                return out;
              };
              const v = Reflect.get(b, method); return typeof v === 'function' ? v.bind(b) : v;
            }});
          };
          const v = Reflect.get(s, k); return typeof v === 'function' ? v.bind(s) : v;
        }});
      };
    }});
    const code = await createRecoveryCode(env, other.uid, Date.now());
    // The write lands right after the group's sequence is first read; the merge must not commit on its stale zero-balance view.
    let outcome: unknown; try { outcome = await recoverAccount({...env, DB:racingDb}, bob.uid, {code:code.code}, Date.now(), bob.ip); } catch (e) { outcome = e; }
    expect(fired).toBe(true);
    expect((await totals(g)).pB[1]).toBe(-10000);
    expect((await one('SELECT claimed_by_uid FROM participants WHERE group_id=? AND participant_id=?',g,'pB')).claimed_by_uid).toBe(bob.uid);
    expect(await one('SELECT * FROM access WHERE group_id=? AND uid=?',g,bob.uid)).not.toBeNull();
    expect((outcome as any)?.uid).not.toBe(other.uid);
  });
  it('R06: automatically filed payment requests name the parties and carry a review snapshot', async () => {
    const {alice, bob, g} = await owing();
    const pending = await call(bob, 'v2CreateExpense', {groupId:g, operationId:op(), expense:claimedPayment()});
    const req = (await call(alice, 'v2ListRequests', {groupId:g})).data.requests.find((r:any)=>r.requestId===pending.details.requestId);
    expect(req.payload.names).toMatchObject({pA: 'Asha', pB: 'Bala'});
    const p = req.payload.review.payment;
    expect(p).toMatchObject({senderParticipantId:'pB', senderName:'Bala', receiverParticipantId:'pA', receiverName:'Asha', expenseDate: todayIn(TZ),
      amountMinor:10000, currencyCode:'INR', originalAmountMinor:10000, originalCurrencyCode:'INR'});
    expect(req.payload.review.after.amountMinor).toBe(10000);
    expect(req.payload.review.effects).toEqual(expect.arrayContaining([{participantId:'pB', shareDeltaMinor:0, balanceDeltaMinor:10000}]));
  });
  it('R06: restore requests carry names and a review snapshot', async () => {
    const {alice, bob, g} = await owing();
    await call(alice,'v2SetApprovalRequired',{groupId:g,enabled:true});
    await spend(alice, g, claimedPayment());
    expect((await call(alice,'v2DeleteExpense',{groupId:g,operationId:op(),expenseId:'claimed-payment',expectedRevision:1})).status).toBe(200);
    const r = await call(bob,'v2RestoreExpense',{groupId:g,operationId:op(),expenseId:'claimed-payment',expectedRevision:2});
    expect(r.code).toBe('APPROVAL_REQUIRED');
    const req = (await call(alice, 'v2ListRequests', {groupId:g})).data.requests.find((x:any)=>x.requestId===r.details.requestId);
    expect(req.payload.names.pB).toBe('Bala');
    expect(req.payload.review.payment.receiverName).toBe('Asha');
  });
});
