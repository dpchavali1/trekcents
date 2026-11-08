// Role/state/action matrix for the payment policy (worker/src/policy.ts, docs/PROCESS_HARDENING_PLAN.md step 3): every way of
// changing a payment (direct update/delete/restore, a change request, applying an approved request, and an owner confirming
// for a receiver) must reach the same verdict for the same person, group state and payment. Driven through the real
// endpoints. Verdicts: 'applied' (written now), 'consent' (someone has to agree first), or the refusal's error code.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { repaymentFields } from '../../src/domain/repayment';
import { todayIn } from '../../src/domain/dates';
import { OWNER_CONFIRM_AFTER_MS } from '../../src/domain/membershipCommands';
import { finalizeIfReady } from '../src/membership';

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
const T = 60_000; // each case builds a whole group through the endpoints
const ok = (r: Res) => expect(r.status, JSON.stringify(r)).toBe(200);

const payment = (id: string, from: string, to: string, more: object = {}) =>
  ({ expenseId: id, ...repaymentFields({ from, to, amountMinor: 10000, currencyCode: 'INR', date: todayIn('Asia/Kolkata'), note: 'Paid', now: Date.now() }), ...more });
const smaller = (id: string) => payment(id, 'pB', 'pC', { originalAmountMinor: 5000, convertedGroupAmountMinor: 5000 });
const rev = async (g: string, id: string) => (await one('SELECT revision FROM expenses WHERE group_id = ? AND expense_id = ?', g, id)).revision as number;

type State = 'active' | 'receiverLeft' | 'payerLeft';
type ActorName = 'owner' | 'sender' | 'receiver' | 'viewer' | 'departed';
type Verdict = 'applied' | 'consent' | string;

// Alice: owner (pA). Bob: editor, the payment's sender (pB). Carol: editor, its receiver (pC). Vic: viewer. Dan: editor (pD)
// who has already left. Every payment pX (Bob paid Carol) was recorded by Carol, and is squared by qX (Carol paid Bob,
// recorded by Bob) so either can leave at zero; rX is a payment Carol deleted, for restoring.
async function world(state: State, approval: boolean) {
  const alice = await user(); const g = `pm-${next()}`;
  ok(await call(alice, 'v2CreateGroup', {
    operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
    participants: ['A', 'B', 'C', 'D'].map((x) => ({ participantId: `p${x}`, displayName: x })), creatorParticipantId: 'pA',
  }));
  const member = async (role: 'editor' | 'viewer', pid?: string) => {
    const u = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role });
    ok(await call(u, 'v2RedeemInvite', { token: inv.data.token }));
    if (pid) {
      ok(await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: u.uid, participantId: pid }));
      ok(await call(u, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: pid }));
    }
    return u;
  };
  const bob = await member('editor', 'pB'); const carol = await member('editor', 'pC');
  const vic = await member('viewer'); const dan = await member('editor', 'pD');
  ok(await call(dan, 'v2LeaveGroup', { operationId: op(), groupId: g }));
  for (const who of ['owner', 'sender', 'receiver']) {
    for (const act of ['du', 'dd', 'ru', 'rd']) {
      ok(await call(carol, 'v2CreateExpense', { operationId: op(), groupId: g, expense: payment(`p-${who}-${act}`, 'pB', 'pC') }));
    }
    ok(await call(carol, 'v2CreateExpense', { operationId: op(), groupId: g, expense: payment(`r-${who}`, 'pB', 'pC') }));
    ok(await call(carol, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: `r-${who}`, expectedRevision: 1 }));
  }
  // Recorded after every pX, so Carol's creator grace on them has ended (someone settled against them since).
  for (const who of ['owner', 'sender', 'receiver']) {
    for (const act of ['du', 'dd', 'ru', 'rd']) {
      ok(await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: payment(`q-${who}-${act}`, 'pC', 'pB') }));
    }
  }
  if (state === 'receiverLeft') ok(await call(carol, 'v2LeaveGroup', { operationId: op(), groupId: g }));
  if (state === 'payerLeft') ok(await call(bob, 'v2LeaveGroup', { operationId: op(), groupId: g }));
  if (approval) ok(await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true }));
  const actors: Record<ActorName, User> = { owner: alice, sender: bob, receiver: carol, viewer: vic, departed: dan };
  return { g, actors, byUid: new Map(Object.values(actors).map((u) => [u.uid, u])) };
}
type World = Awaited<ReturnType<typeof world>>;

// Which payment an actor's action uses (viewer and departed are refused before anything is read, so they share the owner's).
const subject = (who: ActorName, act: string) => `p-${['viewer', 'departed'].includes(who) ? 'owner' : who}-${act}`;
const restoreSubject = (who: ActorName) => `r-${['viewer', 'departed'].includes(who) ? 'owner' : who}`;

async function direct(w: World, who: ActorName, action: 'update' | 'delete' | 'restore'): Promise<Verdict> {
  const u = w.actors[who];
  const id = action === 'restore' ? restoreSubject(who) : subject(who, action === 'update' ? 'du' : 'dd');
  const base = { operationId: op(), groupId: w.g, expectedRevision: await rev(w.g, id) };
  const r = action === 'update' ? await call(u, 'v2UpdateExpense', { ...base, expense: smaller(id) })
    : await call(u, action === 'delete' ? 'v2DeleteExpense' : 'v2RestoreExpense', { ...base, expenseId: id });
  if (r.status === 200) return 'applied';
  // A restore that needs agreement files its request and says APPROVAL_REQUIRED with the request's id.
  if (r.code === 'APPROVAL_REQUIRED') return 'consent';
  return r.code!;
}

async function viaRequest(w: World, who: ActorName, kind: 'update' | 'delete'): Promise<{ verdict: Verdict; requestId?: string }> {
  const id = subject(who, kind === 'update' ? 'ru' : 'rd');
  const r = await call(w.actors[who], 'v2RequestExpenseChange', { operationId: op(), groupId: w.g, kind, expenseId: id,
    expectedRevision: await rev(w.g, id), ...(kind === 'update' && { expense: smaller(id) }) });
  if (r.status !== 200) return { verdict: r.code! };
  return { verdict: r.data.status === 'approved' ? 'applied' : 'consent', requestId: r.data.requestId };
}

// Everyone still to answer approves; returns the request's final status.
async function approveAll(w: World, requestId: string): Promise<string> {
  const { results } = await env.DB.prepare('SELECT uid FROM change_request_votes WHERE request_id = ? AND vote IS NULL').bind(requestId).all<{ uid: string }>();
  for (const { uid } of results) ok(await call(w.byUid.get(uid)!, 'v2RespondToRequest', { operationId: op(), requestId, approve: true }));
  return (await one('SELECT status FROM change_requests WHERE request_id = ?', requestId)).status;
}

interface Row { direct: Verdict; request: Verdict; restore: Verdict }
const R = (direct: Verdict, request: Verdict = direct, restore: Verdict = direct): Row => ({ direct, request, restore });
const refused = (code: string) => R(code, code, code);

// The expected verdicts. "request" covers both kinds and "direct" both update and delete.
const EXPECTED: Record<State, Record<'off' | 'on', Record<ActorName, Row>>> = {
  active: {
    // The receiver's own record needs nobody directly; a request always asks everyone affected (here, the sender).
    off: { owner: R('consent'), sender: R('consent'), receiver: R('applied', 'consent', 'applied'), viewer: refused('ROLE_FORBIDDEN'), departed: refused('ACCESS_REVOKED') },
    on: { owner: R('consent'), sender: R('consent'), receiver: R('consent', 'consent', 'applied'), viewer: refused('ROLE_FORBIDDEN'), departed: refused('ACCESS_REVOKED') },
  },
  receiverLeft: {
    off: { owner: refused('RECEIVER_LEFT'), sender: refused('RECEIVER_LEFT'), receiver: refused('ACCESS_REVOKED'), viewer: refused('ROLE_FORBIDDEN'), departed: refused('ACCESS_REVOKED') },
    on: { owner: refused('RECEIVER_LEFT'), sender: refused('RECEIVER_LEFT'), receiver: refused('ACCESS_REVOKED'), viewer: refused('ROLE_FORBIDDEN'), departed: refused('ACCESS_REVOKED') },
  },
  payerLeft: {
    // Nobody is left to ask but the receiver, whose own record it is (a departed sender has no account to ask).
    off: { owner: R('consent'), sender: refused('ACCESS_REVOKED'), receiver: R('applied'), viewer: refused('ROLE_FORBIDDEN'), departed: refused('ACCESS_REVOKED') },
    on: { owner: R('consent'), sender: refused('ACCESS_REVOKED'), receiver: R('applied'), viewer: refused('ROLE_FORBIDDEN'), departed: refused('ACCESS_REVOKED') },
  },
};
const ACTORS: ActorName[] = ['owner', 'sender', 'receiver', 'viewer', 'departed'];
// Strictness order: a request may ask more people than a direct write, never fewer.
const rank = (v: Verdict) => (v === 'applied' ? 0 : v === 'consent' ? 1 : 2);

describe('payment policy matrix', () => {
  for (const state of ['active', 'receiverLeft', 'payerLeft'] as State[]) {
    for (const approval of [false, true]) {
      it(`${state}, approval ${approval ? 'on' : 'off'}: every path agrees`, async () => {
        const w = await world(state, approval);
        for (const who of ACTORS) {
          const want = EXPECTED[state][approval ? 'on' : 'off'][who];
          const got = {
            update: await direct(w, who, 'update'), delete: await direct(w, who, 'delete'), restore: await direct(w, who, 'restore'),
            requestUpdate: await viaRequest(w, who, 'update'), requestDelete: await viaRequest(w, who, 'delete'),
          };
          const label = `${who}: ${JSON.stringify(got)}`;
          expect(got.update, label).toBe(want.direct);
          expect(got.delete, label).toBe(want.direct);
          expect(got.restore, label).toBe(want.restore);
          expect(got.requestUpdate.verdict, label).toBe(want.request);
          expect(got.requestDelete.verdict, label).toBe(want.request);
          // Same refusal on every path; a request is never more permissive than the direct write.
          for (const r of [got.requestUpdate.verdict, got.requestDelete.verdict]) {
            if (rank(r) === 2 || rank(got.update) === 2) expect(r, label).toBe(got.update);
            expect(rank(r), label).toBeGreaterThanOrEqual(rank(got.update));
          }
          // Finalizing after everyone agreed applies what the direct path would have applied with their agreement.
          for (const r of [got.requestUpdate, got.requestDelete]) {
            if (r.verdict === 'consent') expect(await approveAll(w, r.requestId!), label).toBe('approved');
          }
          if (got.restore === 'consent') {
            const pending = await one(`SELECT request_id FROM change_requests WHERE group_id = ? AND kind = 'EXPENSE_RESTORE' AND subject_id = ? AND status = 'pending'`,
              w.g, restoreSubject(who));
            expect(await approveAll(w, pending.request_id), label).toBe('approved');
          }
        }
        // Nothing reached a departed receiver's payments by any path.
        if (state === 'receiverLeft') {
          const touched = await one(`SELECT COUNT(*) AS c FROM expenses WHERE group_id = ? AND expense_id LIKE 'p-%' AND revision != 1`, w.g);
          expect(touched.c).toBe(0);
          expect((await one(`SELECT COUNT(*) AS c FROM expenses WHERE group_id = ? AND expense_id LIKE 'r-%' AND deleted_at IS NULL`, w.g)).c).toBe(0);
        }
      }, T);
    }
  }
});

describe('an approval is re-checked against the group as it is when applied', () => {
  it('a payment request approved by its receiver who then left goes stale instead of applying', async () => {
    const w = await world('active', false);
    const { receiver: carol } = w.actors;
    const r = await viaRequest(w, 'owner', 'delete');
    expect(r.verdict).toBe('consent');
    ok(await call(carol, 'v2RespondToRequest', { operationId: op(), requestId: r.requestId, approve: true }));
    ok(await call(carol, 'v2LeaveGroup', { operationId: op(), groupId: w.g }));
    // Bob, the sender, is the last to answer; his yes must not remove a departed receiver's payment.
    expect(await approveAll(w, r.requestId!)).toBe('stale');
    expect((await one(`SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = ?`, w.g, subject('owner', 'rd'))).deleted_at).toBeNull();
  }, T);

  it('a requester demoted to viewer before the last answer: stale', async () => {
    const w = await world('active', false);
    const r = await viaRequest(w, 'owner', 'update');
    await env.DB.prepare(`UPDATE access SET role = 'viewer', revision = revision + 1 WHERE group_id = ? AND uid = ?`).bind(w.g, w.actors.owner.uid).run();
    expect(await approveAll(w, r.requestId!)).toBe('stale');
    expect(await rev(w.g, subject('owner', 'ru'))).toBe(1);
  }, T);

  it('a request whose recorded votes miss someone who must agree now is not applied (no binding to lean on)', async () => {
    const w = await world('active', false);
    const id = subject('owner', 'rd');
    // A pending deletion that only its filer agreed to, as a request filed before bindings existed would look.
    const requestId = `legacy-${next()}`;
    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO change_requests (request_id, group_id, kind, subject_id, requested_by, status, expires_at, payload_json, created_at)
          VALUES (?, ?, 'EXPENSE_DELETE', ?, ?, 'pending', ?, ?, ?)`)
        .bind(requestId, w.g, id, w.actors.owner.uid, now + 86400_000, JSON.stringify({ operationId: op(), expenseId: id, expectedRevision: 1, threshold: 'all' }), now),
      env.DB.prepare(`INSERT INTO change_request_votes (request_id, uid, vote, voted_at) VALUES (?, ?, 'approve', ?)`).bind(requestId, w.actors.owner.uid, now),
    ]);
    await finalizeIfReady(env, requestId, now);
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', requestId)).status).toBe('stale');
    expect((await one(`SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = ?`, w.g, id)).deleted_at).toBeNull();
  }, T);
});

describe('owner-assisted confirmation follows the same rule', () => {
  // Bob claims he paid Carol; the request waits on Carol and is old enough for an owner to confirm.
  async function claimed(w: World, id: string) {
    expect((await call(w.actors.sender, 'v2CreateExpense', { operationId: op(), groupId: w.g, expense: payment(id, 'pB', 'pC') })).code).toBe('APPROVAL_REQUIRED');
    const r = await one(`SELECT request_id FROM change_requests WHERE group_id = ? AND kind = 'EXPENSE_CREATE' AND subject_id = ?`, w.g, id);
    await env.DB.prepare('UPDATE change_requests SET created_at = created_at - ? WHERE request_id = ?').bind(OWNER_CONFIRM_AFTER_MS + 1000, r.request_id).run();
    return r.request_id as string;
  }
  const confirm = (u: User, requestId: string) => call(u, 'v2ConfirmPaymentAsOwner', { operationId: op(), requestId });
  const exists = async (g: string, id: string) => !!(await one('SELECT 1 x FROM expenses WHERE group_id = ? AND expense_id = ?', g, id));

  it('only the owner, and the payment lands like a receiver-confirmed one', async () => {
    const w = await world('active', true);
    const req = await claimed(w, 'oc1');
    for (const who of ['sender', 'receiver', 'viewer'] as ActorName[]) expect((await confirm(w.actors[who], req)).code).toBe('NOT_ELIGIBLE');
    expect((await confirm(w.actors.departed, req)).code).toBe('ACCESS_REVOKED');
    expect((await confirm(w.actors.owner, req)).data.status).toBe('approved');
    expect(await exists(w.g, 'oc1')).toBe(true);
  }, T);

  it('a receiver who left closes the claim; the owner cannot confirm it for them', async () => {
    const w = await world('active', false);
    const req = await claimed(w, 'oc2');
    ok(await call(w.actors.receiver, 'v2LeaveGroup', { operationId: op(), groupId: w.g }));
    expect((await confirm(w.actors.owner, req)).code).toBe('REQUEST_CLOSED');
    expect(await exists(w.g, 'oc2')).toBe(false);
  }, T);

  it('a receiver who left after the claim was filed by someone else: the confirmation does not apply it', async () => {
    const w = await world('active', false);
    // Alice files Bob->Carol; Carol is the only voter. Carol leaving cancels it, but even a request that slipped past
    // (re-opened here by hand) must not be applied to a departed receiver.
    expect((await call(w.actors.owner, 'v2CreateExpense', { operationId: op(), groupId: w.g, expense: payment('oc3', 'pB', 'pC') })).code).toBe('APPROVAL_REQUIRED');
    const r = await one(`SELECT request_id FROM change_requests WHERE group_id = ? AND subject_id = 'oc3'`, w.g);
    ok(await call(w.actors.receiver, 'v2LeaveGroup', { operationId: op(), groupId: w.g }));
    await env.DB.prepare(`UPDATE change_requests SET status = 'pending', resolved_at = NULL, created_at = created_at - ? WHERE request_id = ?`)
      .bind(OWNER_CONFIRM_AFTER_MS + 1000, r.request_id).run();
    // Alice filed it, so she can't confirm it; it is applied only through finalize, which must refuse.
    await finalizeIfReady(env, r.request_id, Date.now());
    await env.DB.prepare(`UPDATE change_request_votes SET vote = 'approve', voted_at = ? WHERE request_id = ?`).bind(Date.now(), r.request_id).run();
    await finalizeIfReady(env, r.request_id, Date.now());
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', r.request_id)).status).toBe('stale');
    expect(await exists(w.g, 'oc3')).toBe(false);
  }, T);
});
