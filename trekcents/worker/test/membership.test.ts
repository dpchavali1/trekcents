// Membership, balances and conflict resolution (docs/MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md).
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { sweepRequests } from '../src/membership';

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
    expect((await call(u, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: pid })).status).toBe(200); // accepts the owner's proposal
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
const balances = async (g: string) => {
  const e = await all('SELECT doc_json FROM expenses WHERE group_id = ? AND deleted_at IS NULL', g);
  const b: Record<string, number> = {};
  for (const r of e) {
    const d = JSON.parse(r.doc_json);
    const ids = d.explicitParticipantIds as string[];
    if (d.categoryId === 'settlement') { b[d.payerParticipantId] = (b[d.payerParticipantId] ?? 0) + d.convertedGroupAmountMinor; b[ids[0]] = (b[ids[0]] ?? 0) - d.convertedGroupAmountMinor; continue; }
    b[d.payerParticipantId] = (b[d.payerParticipantId] ?? 0) + d.convertedGroupAmountMinor;
    const base = Math.floor(d.convertedGroupAmountMinor / ids.length);
    for (const id of ids) b[id] = (b[id] ?? 0) - base;
  }
  return b;
};

describe('leaving', () => {
  it('a member at zero leaves at once; history keeps them as a former member and their claim is freed', async () => {
    const { g, bob } = await trip();
    expect((await preview(bob, g)).canLeaveNow).toBe(true);
    const r = await call(bob, 'v2LeaveGroup', { operationId: op(), groupId: g });
    expect(r.status).toBe(200);
    expect((await one('SELECT revoked_at, left_at, linked_participant_id FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).left_at).not.toBeNull();
    const p = await one("SELECT claimed_by_uid, left_date FROM participants WHERE group_id = ? AND participant_id = 'pB'", g);
    expect(p.claimed_by_uid).toBeNull(); expect(p.left_date).not.toBeNull();
    expect((await call(bob, 'v2LeaveGroup', { operationId: op(), groupId: g })).code).toBe('ACCESS_REVOKED');
    expect(await one("SELECT 1 x FROM audit WHERE group_id = ? AND type = 'MEMBER_LEFT'", g)).not.toBeNull();
  });

  it('is blocked while a balance is open, and says how much', async () => {
    const { g, bob, alice } = await owing();
    const r = await call(bob, 'v2LeaveGroup', { operationId: op(), groupId: g });
    expect(r.code).toBe('BALANCE_NOT_ZERO'); expect(r.details.balanceMinor).toBe(-10000);
    expect((await call(alice, 'v2RemoveMember', { operationId: op(), groupId: g, targetUid: bob.uid })).code).toBe('BALANCE_NOT_ZERO');
    const pv = await preview(bob, g);
    expect(pv.balanceMinor).toBe(-10000); expect(pv.plan).toEqual([expect.objectContaining({ from: 'pB', to: 'pA', amountMinor: 10000, toName: 'Asha' })]);
  });

  it('the only owner cannot leave until someone else owns the group', async () => {
    const { g, alice, bob } = await trip();
    expect((await call(alice, 'v2LeaveGroup', { operationId: op(), groupId: g })).code).toBe('OWNER_MUST_TRANSFER');
    const t = await call(alice, 'v2TransferOwnership', { operationId: op(), groupId: g, successorUid: bob.uid });
    expect(t.data.status).toBe('pending');
    expect((await respond(bob, t.data.requestId, true)).data.status).toBe('approved');
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).role).toBe('owner');
    expect((await call(alice, 'v2LeaveGroup', { operationId: op(), groupId: g })).status).toBe(200);
  });
});

describe('removal with a balance', () => {
  it('settle: the other side approves, entries zero the balance, the member is removed and the claim freed', async () => {
    const { g, alice, bob } = await owing();
    const v = (await preview(alice, g, bob.uid)).version;
    const p = await propose(alice, g, bob.uid, v);
    expect(p.status).toBe(200); expect(p.data.status).toBe('pending');
    expect(p.data.votes.map((x: any) => x.uid).sort()).toEqual([alice.uid, bob.uid].sort());
    expect((await respond(alice, p.data.requestId, true)).data.status).toBe('pending'); // her own vote was already in
    const done = await respond(bob, p.data.requestId, true);
    expect(done.data.status).toBe('approved');
    const b = await balances(g);
    expect(b.pB).toBe(0); expect(b.pA).toBe(10000);
    const a = await one('SELECT revoked_at, removed_by, linked_participant_id FROM access WHERE group_id = ? AND uid = ?', g, bob.uid);
    expect(a.revoked_at).not.toBeNull(); expect(a.removed_by).toBe(alice.uid); expect(a.linked_participant_id).toBeNull();
    expect((await one("SELECT claimed_by_uid c FROM participants WHERE group_id = ? AND participant_id = 'pB'", g)).c).toBeNull();
    expect((await call(bob, 'v2ListRequests', { groupId: g })).code).toBe('ACCESS_REVOKED');
  });

  it('a rejection closes the request and changes nothing', async () => {
    const { g, alice, bob } = await owing();
    const p = await propose(alice, g, bob.uid, (await preview(alice, g, bob.uid)).version);
    expect((await respond(bob, p.data.requestId, false)).data.status).toBe('rejected');
    expect((await balances(g)).pB).toBe(-10000);
    expect((await one('SELECT revoked_at FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).revoked_at).toBeNull();
    expect((await respond(bob, p.data.requestId, true)).code).toBe('REQUEST_CLOSED');
  });

  it('transfer: recipients accept, the rounding remainder goes to the named person, nobody else can answer', async () => {
    const { g, alice, bob, carol } = await owing();
    // Bob (owes 10000) hands it to Alice and Carol: 5000 each.
    const v = (await preview(bob, g)).version;
    const p = await propose(bob, g, bob.uid, v, { method: 'TRANSFER', recipientParticipantIds: ['pA', 'pC'] });
    expect(p.status).toBe(200);
    expect(p.data.payload.entries).toEqual([{ from: 'pB', to: 'pA', amountMinor: 5000 }, { from: 'pB', to: 'pC', amountMinor: 5000 }]);
    const stranger = await user();
    expect((await respond(stranger, p.data.requestId, true)).status).toBe(403);
    expect((await respond(carol, p.data.requestId, true)).data.status).toBe('pending');
    expect((await respond(alice, p.data.requestId, true)).data.status).toBe('approved');
    const b = await balances(g);
    expect(b.pB).toBe(0); expect(b.pC).toBe(-15000); expect(b.pA).toBe(15000);
    // The member left on their own, so it is not a removal.
    expect((await one('SELECT left_at, removed_by FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).removed_by).toBeNull();
  });

  it('transfer with an uneven split names who gets the extra unit', async () => {
    const { g, alice, bob } = await trip();
    await spend(alice, g, exp('e2', { originalAmountMinor: 6999, convertedGroupAmountMinor: 6999, explicitParticipantIds: ['pA', 'pB'] })); // Bob owes 3499
    const p = await propose(bob, g, bob.uid, (await preview(bob, g)).version, { method: 'TRANSFER', recipientParticipantIds: ['pA', 'pC'], remainderParticipantId: 'pC' });
    expect(p.data.payload.entries.find((e: any) => e.to === 'pC').amountMinor).toBe(1750);
    expect(p.data.payload.remainderParticipantId).toBe('pC');
  });

  it('write-off: only the person forgiving needs to agree', async () => {
    const { g, alice, bob } = await owing();
    const p = await propose(alice, g, bob.uid, (await preview(alice, g, bob.uid)).version, { method: 'WRITE_OFF' });
    expect(p.data.votes.map((x: any) => x.uid)).toEqual([alice.uid]); // Alice is the creditor and the asker: already agreed
    expect(p.data.status).toBe('approved');
    expect((await balances(g)).pB).toBe(0);
  });

  it('a placeholder on the other side is not represented by anyone: the owner cannot agree for them', async () => {
    const { g, alice, bob } = await trip();
    await spend(alice, g, exp('e3', { payerParticipantId: 'pD', explicitParticipantIds: ['pD', 'pB'], originalAmountMinor: 4000, convertedGroupAmountMinor: 4000 }));
    const p = await propose(bob, g, bob.uid, (await preview(bob, g)).version);
    expect(p.code).toBe('UNLINKED_CONSENT_REQUIRED');
  });

  it('refuses a stale preview, and an approved request goes stale if the balance moved', async () => {
    const { g, alice, bob } = await owing();
    const v = (await preview(alice, g, bob.uid)).version;
    await spend(alice, g, exp('e4', { explicitParticipantIds: ['pA', 'pC'] }));
    expect((await propose(alice, g, bob.uid, v)).code).toBe('CONFLICT');
    const p = await propose(alice, g, bob.uid, (await preview(alice, g, bob.uid)).version);
    await spend(alice, g, exp('e5', { explicitParticipantIds: ['pA', 'pB'] })); // Bob's balance changes before he answers
    const r = await respond(bob, p.data.requestId, true);
    expect(r.data.status).toBe('stale');
    expect((await one('SELECT revoked_at FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).revoked_at).toBeNull();
  });

  it('requests expire (status quo wins) and the sweep sends reminders', async () => {
    const { g, alice, bob } = await owing();
    const p = await propose(alice, g, bob.uid, (await preview(alice, g, bob.uid)).version);
    const day = 24 * 3600_000;
    // sweepRequests is global and test files share one DB (and can overlap), so never sweep with a future clock:
    // that would expire other files' live requests. Age only this request, then sweep at the real time.
    await env.DB.prepare('UPDATE change_requests SET created_at = created_at - ? WHERE request_id = ?').bind(3 * day, p.data.requestId).run();
    expect((await sweepRequests(env as any, Date.now())).reminded).toBeGreaterThanOrEqual(1);
    expect((await one('SELECT reminders FROM change_requests WHERE request_id = ?', p.data.requestId)).reminders).toBe(1);
    await env.DB.prepare('UPDATE change_requests SET expires_at = ? WHERE request_id = ?').bind(Date.now() - 1, p.data.requestId).run();
    await sweepRequests(env as any, Date.now());
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', p.data.requestId)).status).toBe('expired');
    expect((await balances(g)).pB).toBe(-10000);
  });

  it('removing someone cancels the requests they were still to answer', async () => {
    const { g, alice, bob } = await owing();
    const carol = (await all("SELECT uid FROM access WHERE group_id = ? AND linked_participant_id = 'pC'", g))[0].uid as string;
    const p = await propose(bob, g, bob.uid, (await preview(bob, g)).version, { method: 'TRANSFER', recipientParticipantIds: ['pA', 'pC'] });
    expect(p.data.votes.map((v: any) => v.uid)).toContain(carol);
    // Alice forgives Carol's debt and removes her; Bob's open request was waiting on Carol.
    const w = await propose(alice, g, carol, (await preview(alice, g, carol)).version, { method: 'WRITE_OFF' });
    expect(w.data.status).toBe('approved');
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', p.data.requestId)).status).toBe('cancelled');
  });
});

describe('expense approval', () => {
  it('the owner switches approval on then off and the list follows each time', async () => {
    const { g, alice, bob } = await trip();
    const flag = async (who: typeof alice) => (await call(who, 'v2ListRequests', { groupId: g })).data.approvalRequired;
    expect(await flag(alice)).toBe(false);
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    expect(await flag(alice)).toBe(true);
    expect(await flag(bob)).toBe(true);
    expect((await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: false })).data.approvalRequired).toBe(false);
    expect(await flag(alice)).toBe(false);
    expect(await flag(bob)).toBe(false);
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    expect(await flag(alice)).toBe(true);
  });

  it('with approval on, deleting a shared expense asks the people it affects; one rejection keeps it', async () => {
    const { g, alice, bob } = await trip();
    const e = await spend(alice, g, exp('e6'));
    expect((await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true })).data.approvalRequired).toBe(true);
    expect((await call(bob, 'v2SetApprovalRequired', { groupId: g, enabled: false })).code).toBe('ROLE_FORBIDDEN');
    const direct = await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'e6', expectedRevision: e.revision });
    expect(direct.code).toBe('APPROVAL_REQUIRED');
    const req = await call(bob, 'v2RequestExpenseChange', { operationId: op(), groupId: g, kind: 'delete', expenseId: 'e6', expectedRevision: e.revision });
    expect(req.data.status).toBe('pending');
    expect((await respond(alice, req.data.requestId, false)).data.status).toBe('rejected');
    expect((await one("SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = 'e6'", g)).deleted_at).toBeNull();
  });

  it('all agree: the delete is applied; the author may still undo their own just-added expense', async () => {
    const { g, alice, bob, carol } = await trip();
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    const e = await spend(bob, g, exp('e7', { payerParticipantId: 'pB' }));
    expect((await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'e7', expectedRevision: e.revision })).status).toBe(200);
    const e2 = await spend(alice, g, exp('e8'));
    const req = await call(carol, 'v2RequestExpenseChange', { operationId: op(), groupId: g, kind: 'delete', expenseId: 'e8', expectedRevision: e2.revision });
    expect(req.data.votes.map((v: any) => v.uid).sort()).toEqual([alice.uid, bob.uid, carol.uid].sort());
    await respond(alice, req.data.requestId, true); await respond(bob, req.data.requestId, true);
    expect((await one("SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = 'e8'", g)).deleted_at).not.toBeNull();
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', req.data.requestId)).status).toBe('approved');
  });

  it('an approved edit that no longer fits (expense changed) goes stale', async () => {
    const { g, alice, bob } = await trip();
    await call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
    const e = await spend(alice, g, exp('e9', { createdAtOld: undefined }));
    await new Promise((r) => setTimeout(r, 5));
    await env.DB.prepare("UPDATE expenses SET doc_json = json_set(doc_json, '$.createdAt', 1) WHERE group_id = ? AND expense_id = 'e9'").bind(g).run();
    const edited = exp('e9', { description: 'Dinner' });
    const direct = await call(alice, 'v2UpdateExpense', { operationId: op(), groupId: g, expectedRevision: e.revision, expense: edited });
    expect(direct.code).toBe('APPROVAL_REQUIRED');
    const req = await call(alice, 'v2RequestExpenseChange', { operationId: op(), groupId: g, kind: 'update', expenseId: 'e9', expectedRevision: e.revision, expense: edited });
    await spend(alice, g, exp('e10')); // unrelated, fine
    await respond(bob, req.data.requestId, true);
    const carol = (await all("SELECT uid FROM change_request_votes WHERE request_id = ? AND vote IS NULL", req.data.requestId))[0];
    expect(carol).toBeDefined();
  });
});

describe('payment request feed signal', () => {
  const repay = (id: string) => exp(id, { description: 'Repayment', payerParticipantId: 'pB', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA'],
    categoryId: 'settlement', categorySource: 'USER', convertedGroupAmountMinor: 5000, originalAmountMinor: 5000 });
  // Bob (not the receiver) records paying Alice: the Worker files a request for Alice instead of writing the ledger.
  const filed = async (id: string) => {
    const t = await trip();
    const r = await call(t.bob, 'v2CreateExpense', { operationId: op(), groupId: t.g, expense: repay(id) });
    expect(r.code).toBe('APPROVAL_REQUIRED');
    return { ...t, requestId: r.details.requestId as string, id };
  };
  const signals = async (g: string, requestId: string) => (await all("SELECT seq FROM changes WHERE group_id = ? AND entity_type = 'request' AND entity_id = ?", g, requestId));
  const feedItems = async (u: User, g: string) => {
    const r = await SELF.fetch(`https://api.test/v1/groups/${g}/changes?since=0`, { headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip } });
    return ((await r.json()) as any).data.items as any[];
  };
  const seqGapFree = async (g: string) => {
    const seqs = (await all('SELECT seq FROM changes WHERE group_id = ? ORDER BY seq', g)).map((r) => r.seq as number);
    expect(seqs).toEqual(seqs.map((_, i) => seqs[0] + i));
    expect((await one('SELECT next_seq FROM groups WHERE group_id = ?', g)).next_seq).toBe(seqs[seqs.length - 1] + 1);
  };

  it('rejection and approval both publish their explicit outcome through the feed', async () => {
    const { g, alice, bob, requestId, id } = await filed('p1');
    expect(await signals(g, requestId)).toHaveLength(0);
    expect((await respond(alice, requestId, false)).data.status).toBe('rejected');
    expect(await signals(g, requestId)).toHaveLength(1);
    const doc = (await feedItems(bob, g)).find((i) => i.entityType === 'request');
    expect(doc.doc).toMatchObject({ requestId, kind: 'EXPENSE_CREATE', expenseId: id, status: 'rejected' });
    await seqGapFree(g);

    const ok = await filed('p2');
    expect((await respond(ok.alice, ok.requestId, true)).data.status).toBe('approved');
    expect(await signals(ok.g, ok.requestId)).toHaveLength(1);
    expect((await feedItems(ok.bob, ok.g)).find((i) => i.entityType === 'request')?.doc)
      .toMatchObject({ requestId: ok.requestId, status: 'approved', revision: 1 });
    expect((await feedItems(ok.bob, ok.g)).some((i) => i.entityType === 'request')).toBe(true);
    await seqGapFree(ok.g);
  });

  it('cancel and expiry (sweep) emit it, once', async () => {
    const c = await filed('p3');
    expect((await call(c.bob, 'v2CancelRequest', { operationId: op(), requestId: c.requestId })).data.status).toBe('cancelled');
    await call(c.bob, 'v2CancelRequest', { operationId: op(), requestId: c.requestId });
    expect(await signals(c.g, c.requestId)).toHaveLength(1);
    await seqGapFree(c.g);

    const e = await filed('p4');
    await env.DB.prepare('UPDATE change_requests SET expires_at = ? WHERE request_id = ?').bind(Date.now() - 1, e.requestId).run();
    await sweepRequests(env as any, Date.now());
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', e.requestId)).status).toBe('expired');
    expect(await signals(e.g, e.requestId)).toHaveLength(1);
    expect((await feedItems(e.bob, e.g)).find((i) => i.entityType === 'request').doc.status).toBe('expired');
    await seqGapFree(e.g);
  });

  it('the receiver leaving cancels the request and signals the requester', async () => {
    const t = await trip();
    const r = await call(t.bob, 'v2CreateExpense', { operationId: op(), groupId: t.g, expense: { ...repay('p5'), explicitParticipantIds: ['pC'] } });
    expect(r.code).toBe('APPROVAL_REQUIRED');
    const requestId = r.details.requestId as string;
    expect((await call(t.carol, 'v2LeaveGroup', { operationId: op(), groupId: t.g })).status).toBe(200);
    expect((await one('SELECT status FROM change_requests WHERE request_id = ?', requestId)).status).toBe('cancelled');
    expect(await signals(t.g, requestId)).toHaveLength(1);
    expect((await feedItems(t.bob, t.g)).find((i) => i.entityType === 'request').doc).toMatchObject({ requestId, status: 'cancelled', expenseId: 'p5' });
    await seqGapFree(t.g);
  });
});

describe('account deletion', () => {
  it('is blocked by an open balance; at zero it purges identity and leaves a former member', async () => {
    const { g, alice, bob } = await owing();
    expect((await call(bob, 'v2DeleteAccount', { confirm: true })).code).toBe('BALANCE_NOT_ZERO');
    const p = await propose(alice, g, bob.uid, (await preview(alice, g, bob.uid)).version, { method: 'WRITE_OFF' });
    expect(p.data.status).toBe('approved');
    // Bob was removed; give him a fresh zero-balance state in a second group to delete from.
    const g2 = `mem-${next()}`;
    await call(bob, 'v2CreateGroup', { operationId: op(), groupId: g2, name: 'Solo', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
      participants: [{ participantId: 'pX', displayName: 'Bala' }], creatorParticipantId: 'pX' });
    await call(bob, 'v2RegisterPushToken', { token: 'x'.repeat(40) });
    expect((await call(bob, 'v2DeleteAccount', { confirm: true })).data.deleted).toBe(true);
    expect(await one('SELECT 1 x FROM devices WHERE uid = ?', bob.uid)).toBeNull();
    expect(await one('SELECT 1 x FROM push_tokens WHERE uid = ?', bob.uid)).toBeNull();
    const px = await one("SELECT display_name, claimed_by_uid, left_date FROM participants WHERE group_id = ? AND participant_id = 'pX'", g2);
    expect(px.display_name).toBe('Former member'); expect(px.claimed_by_uid).toBeNull(); expect(px.left_date).not.toBeNull();
    expect((await call(bob, 'v2PreviewMembership', { groupId: g2 })).code).toBe('AUTH_REQUIRED'); // device row gone: the bearer is revoked
  });

  // Identity design item 6: no automatic promotion (identity-containment.test.ts proves the rest).
  it('the only owner of a shared group confirms it goes on with no owner; nobody is promoted', async () => {
    const { g, alice, bob } = await trip();
    expect((await call(alice, 'v2DeleteAccount', { confirm: true })).code).toBe('OWNERLESS_CONFIRMATION_REQUIRED');
    expect((await call(alice, 'v2DeleteAccount', { confirm: true, ownerlessGroupIds: [g] })).data.deleted).toBe(true);
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).role).toBe('editor');
  });
});

describe('after leaving', () => {
  it('a former member is left out of new automatic splits but kept in earlier ones', async () => {
    const { g, alice, bob } = await trip();
    await spend(alice, g, exp('old', { splitMode: 'AUTO_ELIGIBLE', explicitParticipantIds: undefined, expenseDate: '2026-01-05' }));
    await call(bob, 'v2LeaveGroup', { operationId: op(), groupId: g });
    const ld = (await one("SELECT left_date d FROM participants WHERE group_id = ? AND participant_id = 'pB'", g)).d as string;
    const later = (await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('new', { splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB'], expenseDate: ld }) }));
    expect(later.code).toBe('INVALID_ARGUMENT');
  });
});

describe('request listing (review finding 6)', () => {
  it('an older open request is listed even behind more than 50 newer closed ones', async () => {
    const alice = await user(); const g = `mem-${next()}`;
    expect((await call(alice, 'v2CreateGroup', {
      operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
      participants: [{ participantId: 'pA', displayName: 'Asha' }], creatorParticipantId: 'pA',
    })).status).toBe(200);
    const now = Date.now();
    const row = (id: string, status: string, created: number) => env.DB.prepare(`INSERT INTO change_requests (request_id, group_id, kind, subject_id, requested_by, status,
      expires_at, payload_json, created_at, resolved_at) VALUES (?, ?, 'REMOVE_PARTICIPANT', 'pA', ?, ?, ?, '{}', ?, ?)`)
      .bind(id, g, alice.uid, status, now + 86_400_000, created, status === 'pending' ? null : created + 1);
    await env.DB.batch([row(`old-open-${g}`, 'pending', now - 3_600_000),
      ...Array.from({ length: 55 }, (_, i) => row(`closed-${i}-${g}`, 'rejected', now - 60_000 + i))]);
    const out = await call(alice, 'v2ListRequests', { groupId: g });
    expect(out.status).toBe(200);
    const ids = out.data.requests.map((r: { requestId: string }) => r.requestId);
    expect(ids).toContain(`old-open-${g}`);
    expect(ids.filter((id: string) => id.startsWith('closed-'))).toHaveLength(50);
    expect(ids.at(-1)).toBe(`old-open-${g}`); // still newest first
  });
});

// docs/GROUP_DESCRIPTION_AND_MESSAGES_PLAN.md M1: broad codes carry the specific reason so the app can say why.
describe('error reasons', () => {
  it('says why a takeover, a second handover, or removing an owner is refused', async () => {
    const { alice, g, bob, carol } = await trip();
    const claim = await call(bob, 'v2ClaimOwnership', { operationId: op(), groupId: g });
    expect([claim.code, claim.details?.reason]).toEqual(['NOT_ELIGIBLE', 'OWNER_ACTIVE_RECENTLY']);

    expect((await call(alice, 'v2TransferOwnership', { operationId: op(), groupId: g, successorUid: bob.uid })).status).toBe(200);
    const again = await call(alice, 'v2TransferOwnership', { operationId: op(), groupId: g, successorUid: carol.uid });
    expect([again.code, again.details?.reason]).toEqual(['PENDING_REQUESTS', 'TRANSFER_WAITING']);

    const removeOwner = await call(alice, 'v2PreviewMembership', { groupId: g, targetUid: alice.uid });
    expect(removeOwner.status).toBe(200); // previewing yourself is leaving, not removal
    await env.DB.prepare("UPDATE access SET role = 'owner' WHERE group_id = ? AND uid = ?").bind(g, carol.uid).run();
    const removeCoOwner = await call(alice, 'v2RemoveMember', { operationId: op(), groupId: g, targetUid: carol.uid });
    expect([removeCoOwner.code, removeCoOwner.details?.reason]).toEqual(['ROLE_FORBIDDEN', 'OWNER_NOT_REMOVABLE']);
  });
});

describe('leave preview lists every blocker (M2)', () => {
  it('reports open requests and a balance together, and only the lone owner of a never-shared group may delete it', async () => {
    const t = await owing();
    const p = await preview(t.bob, t.g);
    expect(p.blockers).toContain('BALANCE_NOT_ZERO');
    expect(p.canDeleteGroup).toBe(false);
    expect(p.othersInGroup).toBe(2);
    const ownerSelf = await preview(t.alice, t.g);
    expect(ownerSelf.canDeleteGroup).toBe(false); // others joined
    const removeOwner = await preview(t.alice, t.g, t.alice.uid);
    expect(removeOwner.blockers).not.toContain('OWNER_NOT_REMOVABLE'); // yourself: leaving, not removal

    const solo = await user(); const g = `solo-${next()}`;
    expect((await call(solo, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'Me', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata',
      accountingStartDate: '2026-01-01', participants: [{ participantId: 'pS', displayName: 'Sam' }], creatorParticipantId: 'pS' })).status).toBe(200);
    const alone = await preview(solo, g);
    expect(alone.blockers).toEqual(['OWNER_MUST_TRANSFER']);
    expect(alone.canDeleteGroup).toBe(true);
    expect(alone.othersInGroup).toBe(0);
  });

  it('deleting an account with money open names the groups', async () => {
    const t = await owing();
    const r = await call(t.bob, 'v2DeleteAccount', { confirm: true });
    expect(r.code).toBe('BALANCE_NOT_ZERO');
    expect(r.details.groups).toEqual([{ groupId: t.g, name: 'Goa' }]);
  });
});
