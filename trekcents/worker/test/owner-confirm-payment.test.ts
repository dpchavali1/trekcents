// A group owner confirms a payment for a receiver who hasn't answered (v2ConfirmPaymentAsOwner): only after two days,
// never for the owner's own payment, never in place of the owner's own vote, and the audit says who confirmed for whom.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { repaymentFields } from '../../src/domain/repayment';
import { todayIn } from '../../src/domain/dates';
import { OWNER_CONFIRM_AFTER_MS } from '../../src/domain/membershipCommands';
import { confirmPaymentAsOwner } from '../src/membership';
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
  const alice = await user(); const g = `ocp-${next()}`;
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
const payment = (id: string, from: string, to: string) =>
  ({ expenseId: id, ...repaymentFields({ from, to, amountMinor: 10000, currencyCode: 'INR', date: todayIn('Asia/Kolkata'), note: 'Paid', now: Date.now() }) });

// Records a payment someone else must confirm and returns its request id, backdated by `ageMs`.
async function claim(u: User, g: string, id: string, from: string, to: string, ageMs = 0): Promise<string> {
  await call(u, 'v2CreateExpense', { operationId: op(), groupId: g, expense: payment(id, from, to) });
  const r = await one(`SELECT request_id FROM change_requests WHERE group_id = ? AND kind = 'EXPENSE_CREATE' AND status = 'pending'
    AND json_extract(payload_json, '$.expense.expenseId') = ?`, g, id);
  expect(r).toBeTruthy();
  if (ageMs) await env.DB.prepare('UPDATE change_requests SET created_at = created_at - ? WHERE request_id = ?').bind(ageMs, r.request_id).run();
  return r.request_id;
}
const confirm = (u: User, requestId: string, operationId = op()) => call(u, 'v2ConfirmPaymentAsOwner', { operationId, requestId });
const expenseExists = async (g: string, id: string) => !!(await one('SELECT 1 x FROM expenses WHERE group_id = ? AND expense_id = ? AND deleted_at IS NULL', g, id));

describe('v2ConfirmPaymentAsOwner', () => {
  it('lets the owner confirm a payment between two others once the receiver has had two days', async () => {
    const { alice, bob, carol, g } = await trip();
    const fresh = await claim(bob, g, 'p1', 'pB', 'pC');
    expect((await confirm(alice, fresh)).code).toBe('TOO_EARLY');
    expect(await expenseExists(g, 'p1')).toBe(false);

    const old = await claim(bob, g, 'p2', 'pB', 'pC', OWNER_CONFIRM_AFTER_MS + 1000);
    expect((await confirm(carol, old)).code).toBe('NOT_ELIGIBLE'); // the receiver answers with v2RespondToRequest, and isn't an owner
    expect((await confirm(bob, old)).code).toBe('NOT_ELIGIBLE');
    const opId = op();
    const r = await confirm(alice, old, opId);
    expect(r.status).toBe(200);
    expect(r.data.status).toBe('approved');
    expect(await expenseExists(g, 'p2')).toBe(true);
    const audit = await one(`SELECT actor_uid, after_json FROM audit WHERE group_id = ? AND type = 'REQUEST_OWNER_CONFIRMED' AND subject_id = ?`, g, old);
    expect(audit.actor_uid).toBe(alice.uid);
    expect(JSON.parse(audit.after_json)).toEqual({ onBehalfOf: [carol.uid] });
    // A retry of the same operation replays; a new one finds the request closed.
    expect((await confirm(alice, old, opId)).data.status).toBe('approved');
    expect((await confirm(alice, old)).code).toBe('REQUEST_CLOSED');
    expect((await one(`SELECT COUNT(*) c FROM audit WHERE subject_id = ? AND type = 'REQUEST_OWNER_CONFIRMED'`, old)).c).toBe(1);
  });

  it('does not attribute a concurrent receiver approval to the owner', async () => {
    const { alice, bob, carol, g } = await trip();
    const requestId = await claim(bob, g, 'race', 'pB', 'pC', OWNER_CONFIRM_AFTER_MS + 1000);
    const raced = raceBeforeWrite(env, async () => {
      const vote = await call(carol, 'v2RespondToRequest', { operationId: op(), requestId, approve: true });
      expect(vote.data.status).toBe('approved');
    });
    await expect(confirmPaymentAsOwner(raced, alice.uid, { operationId: op(), requestId }, Date.now()))
      .rejects.toMatchObject({ code: 'REQUEST_CLOSED' });
    expect(await expenseExists(g, 'race')).toBe(true);
    expect(await one("SELECT 1 FROM audit WHERE subject_id = ? AND type = 'REQUEST_OWNER_CONFIRMED'", requestId)).toBeNull();
  });

  it("refuses the owner's own payment and a payment the owner must answer themself", async () => {
    const { alice, bob, g } = await trip();
    const mine = await claim(alice, g, 'p3', 'pA', 'pB', OWNER_CONFIRM_AFTER_MS + 1000);
    expect((await confirm(alice, mine)).code).toBe('NOT_ELIGIBLE');
    const toMe = await claim(bob, g, 'p4', 'pB', 'pA', OWNER_CONFIRM_AFTER_MS + 1000);
    expect((await confirm(alice, toMe)).code).toBe('NOT_ELIGIBLE');
    expect(await expenseExists(g, 'p3')).toBe(false);
    expect(await expenseExists(g, 'p4')).toBe(false);
  });

  it('refuses a payment filed by someone else for a sender the owner is', async () => {
    const { alice, carol, g } = await trip();
    // Carol records that Asha (the owner) paid Bala: the owner is the sender, so it is still their own payment.
    const req = await claim(carol, g, 'p5', 'pA', 'pB', OWNER_CONFIRM_AFTER_MS + 1000);
    expect((await confirm(alice, req)).code).toBe('NOT_ELIGIBLE');
  });
});
