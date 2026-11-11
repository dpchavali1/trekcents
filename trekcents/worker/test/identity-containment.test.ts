// Identity isolation phase 1 (docs/IDENTITY_ISOLATION_DESIGN.md, "Phase 1 checklist"): each describe proves one item.
import { createExecutionContext, env, SELF } from 'cloudflare:test';
import { createRecoveryCode, recoverAccount } from '../src/webauth/recovery';
import { createWebLinkCode, redeemWebLink } from '../src/webauth/link';
import { CODE_REDEEM_BUDGET } from '../src/webauth/fresh';
import { mockAuthEnabled } from '../src/webauth/mock';
import { outbox } from '../src/webauth/email';
import worker from '../src/index';
import { environmentName, tokenKeys } from '../src/env';
import { signToken } from '../src/jwt';
import { b64url, fromB64url } from '../src/crypto';
import { redeemInvite } from '../src/invites';
import { raceBeforeWrite } from './race';
import { captureFcm, serviceAccount } from './fcm';
import { describe, expect, it, vi } from 'vitest';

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
const claimedBy = async (g: string, p: string) => (await one('SELECT claimed_by_uid c FROM participants WHERE group_id = ? AND participant_id = ?', g, p)).c;

// Alice (owner, pA) and Bob (pB) are signed in; pC and pD are placeholders nobody holds.
async function trip() {
  const alice = await user(); const g = `iso-${next()}`;
  const r = await call(alice, 'v2CreateGroup', {
    operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }, { participantId: 'pD', displayName: 'Dev' }],
    creatorParticipantId: 'pA',
  });
  expect(r.status).toBe(200);
  const bob = await join(alice, g);
  expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'pB' })).status).toBe(200);
  expect((await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).status).toBe(200);
  return { alice, g, bob };
}
async function join(alice: User, g: string, u?: User, role: 'editor' | 'viewer' = 'editor') {
  u ??= await user();
  const inv = await call(alice, 'v2CreateInvite', { groupId: g, role });
  expect((await call(u, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
  return u;
}
const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Lunch', expenseDate: '2026-02-01', payerParticipantId: 'pA', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pB'],
  originalCurrencyCode: 'INR', originalAmountMinor: 30000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY',
  rateEnteredAt: 1700000000000, convertedGroupAmountMinor: 30000, categoryId: 'food', categorySource: 'AUTO', ...more,
});

describe('1. previously bound participants are never claimable by someone else', () => {
  it('a member leaves; nobody else can take their participant by self-claim, owner assignment or bound invite', async () => {
    const { alice, g, bob } = await trip();
    expect((await call(bob, 'v2LeaveGroup', { operationId: op(), groupId: g })).status).toBe(200);
    expect(await claimedBy(g, 'pB')).toBeNull();
    const dan = await join(alice, g);
    expect((await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).code).toBe('PARTICIPANT_CLAIMED');
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pB' })).code).toBe('PARTICIPANT_CLAIMED');
    expect((await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor', participantId: 'pB' })).code).toBe('PARTICIPANT_CLAIMED');
    expect(await claimedBy(g, 'pB')).toBeNull();
  });

  it('a removed member stays attached to their participant', async () => {
    const { alice, g, bob } = await trip();
    expect((await call(alice, 'v2RemoveMember', { operationId: op(), groupId: g, targetUid: bob.uid })).status).toBe(200);
    const dan = await join(alice, g);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pB' })).code).toBe('PARTICIPANT_CLAIMED');
  });

  it('the same account may come back to its own participant', async () => {
    const { alice, g, bob } = await trip();
    expect((await call(bob, 'v2LeaveGroup', { operationId: op(), groupId: g })).status).toBe(200);
    await join(alice, g, bob);
    expect((await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).code).not.toBe('PARTICIPANT_CLAIMED');
  });

  it('unlinking a participant with ledger history (at zero balance) does not free it', async () => {
    const { alice, g, bob } = await trip();
    // Bob paid for himself only: zero balance, but pB has history.
    expect((await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1', { payerParticipantId: 'pB', explicitParticipantIds: ['pB'] }) })).status).toBe(200);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: null })).status).toBe(200);
    const dan = await join(alice, g);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pB' })).code).toBe('PARTICIPANT_CLAIMED');
    expect((await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).status).toBe(200);
  });

  it('a mistaken link with no history can still be corrected', async () => {
    const { alice, g, bob } = await trip();
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'pC' })).status).toBe(200);
    expect((await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' })).status).toBe(200);
    const dan = await join(alice, g);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pB' })).status).toBe(200);
    expect((await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).status).toBe(200);
    expect(await claimedBy(g, 'pB')).toBe(dan.uid);
  });
});

const linked = async (g: string, u: User) => (await one('SELECT linked_participant_id l, pending_participant_id p FROM access WHERE group_id = ? AND uid = ?', g, u.uid));

describe('2. every generic claim needs owner approval; viewers never self-claim; owners self-bind only unused placeholders', () => {
  it('a generic invite recipient picking someone else\'s placeholder only files a pending claim', async () => {
    const { alice, g } = await trip();
    const dan = await join(alice, g);
    const r = await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' });
    expect(r.status).toBe(200);
    expect(await linked(g, dan)).toEqual({ l: null, p: 'pC' });
    expect(await claimedBy(g, 'pC')).toBeNull();
    expect((await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: dan.uid, approve: true })).status).toBe(200);
    expect(await claimedBy(g, 'pC')).toBe(dan.uid);
  });

  it('claim approval cannot be switched off, and groups that had it off still require it', async () => {
    const { alice, g } = await trip();
    expect((await call(alice, 'v2SetClaimApproval', { groupId: g, enabled: false })).code).toBe('CLAIM_APPROVAL_REQUIRED');
    await env.DB.prepare('UPDATE groups SET claim_approval = 0 WHERE group_id = ?').bind(g).run();
    const dan = await join(alice, g);
    await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' });
    expect(await linked(g, dan)).toEqual({ l: null, p: 'pC' });
    expect((await call(alice, 'v2ListMembers', { groupId: g })).data.claimApproval).toBe(true);
  });

  it('a viewer cannot claim a person, but can still unlink', async () => {
    const { alice, g } = await trip();
    const vic = await join(alice, g, undefined, 'viewer');
    expect((await call(vic, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' })).code).toBe('ROLE_FORBIDDEN');
    expect(await linked(g, vic)).toEqual({ l: null, p: null });
    expect((await call(vic, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: null })).status).toBe(200);
  });

  it('the owner may self-bind an unused placeholder at once, but not one with history', async () => {
    const { alice, g } = await trip();
    expect((await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1', { payerParticipantId: 'pC', explicitParticipantIds: ['pC'] }) })).status).toBe(200);
    expect((await call(alice, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' })).code).toBe('PARTICIPANT_HAS_HISTORY');
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: alice.uid, participantId: 'pC' })).code).toBe('INVALID_ARGUMENT');
    expect(await claimedBy(g, 'pC')).toBeNull();
    expect((await call(alice, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pD' })).status).toBe(200);
    expect(await claimedBy(g, 'pD')).toBe(alice.uid);
  });

  it('a member reads only their own claim state; the owner sees every pending claim', async () => {
    const { alice, g, bob } = await trip();
    const dan = await join(alice, g);
    await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' });
    const mine = await call(dan, 'v2ListMembers', { groupId: g });
    expect(mine.status).toBe(200);
    expect(mine.data.members).toEqual([expect.objectContaining({ uid: dan.uid, linkedParticipantId: null, pendingParticipantId: 'pC' })]);
    const all = (await call(alice, 'v2ListMembers', { groupId: g })).data.members.map((m: any) => m.uid);
    expect(all).toEqual(expect.arrayContaining([alice.uid, bob.uid, dan.uid]));
    // After a rejection the member sees the claim gone, not still waiting.
    expect((await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: dan.uid, approve: false })).status).toBe(200);
    expect((await call(dan, 'v2ListMembers', { groupId: g })).data.members[0].pendingParticipantId).toBeNull();
  });
});

const proposed = async (g: string, u: User) => (await one('SELECT pending_proposed_by b FROM access WHERE group_id = ? AND uid = ?', g, u.uid)).b;

describe('3. owner assignment is a proposal the recipient accepts', () => {
  it('the owner targets the wrong account: nothing is linked, and the wrong account can decline', async () => {
    const { alice, g } = await trip();
    const dan = await join(alice, g); const eve = await join(alice, g);
    // Alice meant Eve but picked Dan.
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pC' })).status).toBe(200);
    expect(await linked(g, dan)).toEqual({ l: null, p: 'pC' });
    expect(await proposed(g, dan)).toBe(alice.uid);
    expect(await claimedBy(g, 'pC')).toBeNull();
    // The owner can't approve her own proposal for him.
    expect((await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: dan.uid, approve: true })).code).toBe('NOT_ELIGIBLE');
    // Dan declines by keeping his current link (none).
    expect((await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: null })).status).toBe(200);
    expect(await linked(g, dan)).toEqual({ l: null, p: null });
    expect(await claimedBy(g, 'pC')).toBeNull();
    // Eve, the intended account, accepts her own proposal.
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: eve.uid, participantId: 'pC' })).status).toBe(200);
    expect((await call(eve, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' })).status).toBe(200);
    expect(await claimedBy(g, 'pC')).toBe(eve.uid);
    expect(await linked(g, eve)).toEqual({ l: 'pC', p: null });
  });

  it('the owner can withdraw a proposal; a viewer may accept one', async () => {
    const { alice, g } = await trip();
    const vic = await join(alice, g, undefined, 'viewer');
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: vic.uid, participantId: 'pC' });
    expect((await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: vic.uid, approve: false })).status).toBe(200);
    expect(await linked(g, vic)).toEqual({ l: null, p: null });
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: vic.uid, participantId: 'pC' });
    expect((await call(vic, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' })).status).toBe(200);
    expect(await claimedBy(g, 'pC')).toBe(vic.uid);
  });

  it('assigning the person a member already asked for approves their claim at once', async () => {
    const { alice, g } = await trip();
    const dan = await join(alice, g);
    await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' });
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pC' })).status).toBe(200);
    expect(await claimedBy(g, 'pC')).toBe(dan.uid);
  });

  it('a member\'s own different claim replaces the owner\'s proposal and waits for approval', async () => {
    const { alice, g } = await trip();
    const dan = await join(alice, g);
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pC' });
    expect((await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pD' })).status).toBe(200);
    expect(await linked(g, dan)).toEqual({ l: null, p: 'pD' });
    expect(await proposed(g, dan)).toBeNull();
    expect(await claimedBy(g, 'pD')).toBeNull();
  });

  it('a proposal from someone who is no longer an owner cannot be accepted', async () => {
    const { alice, g, bob } = await trip();
    const dan = await join(alice, g);
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pC' });
    await env.DB.prepare("UPDATE access SET role = 'editor' WHERE group_id = ? AND uid = ?").bind(g, alice.uid).run();
    await env.DB.prepare("UPDATE access SET role = 'owner' WHERE group_id = ? AND uid = ?").bind(g, bob.uid).run();
    expect((await call(dan, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' })).code).toBe('REQUEST_CLOSED');
    expect(await claimedBy(g, 'pC')).toBeNull();
  });

  it('members see a proposal as one, in their own row', async () => {
    const { alice, g } = await trip();
    const dan = await join(alice, g);
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pC' });
    expect((await call(dan, 'v2ListMembers', { groupId: g })).data.members).toEqual([
      expect.objectContaining({ uid: dan.uid, pendingParticipantId: 'pC', pendingProposedBy: alice.uid }),
    ]);
  });
});

describe('4. participant-bound invites are pinned to one recipient and accepted only by POST', () => {
  const bound = async (alice: User, g: string, extra: object = {}) =>
    (await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor', participantId: 'pC', ...extra })).data as { inviteId: string; token: string };
  const pending = async (g: string, u: User) =>
    (await one('SELECT linked_participant_id l, pending_participant_id p, pending_proposed_by b FROM access WHERE group_id = ? AND uid = ?', g, u.uid));

  it('a bound invite links whoever opens it first, at once; nobody else can use it and the owner is told', async () => {
    const { alice, g } = await trip();
    const inv = await bound(alice, g);
    const mallory = await user(); // the link was forwarded
    expect((await call(mallory, 'v2RedeemInvite', { token: inv.token })).data).toEqual({ groupId: g, role: 'editor', alreadyMember: false, linkedParticipantId: 'pC' });
    expect(await claimedBy(g, 'pC')).toBe(mallory.uid);
    expect(await pending(g, mallory)).toEqual({ l: 'pC', p: null, b: null });
    expect((await one("SELECT COUNT(*) n FROM audit WHERE group_id = ? AND type = 'INVITE_LINKED'", g)).n).toBe(1);
    // Pinned to Mallory now: the real Chitra can't use it either.
    expect((await call(await user(), 'v2RedeemInvite', { token: inv.token })).code).toBe('INVITE_INVALID');
    // The owner sees who joined as whom, and can still fix it (the person has no balance).
    expect((await call(alice, 'v2ListMembers', { groupId: g })).data.members).toContainEqual(expect.objectContaining({ uid: mallory.uid, linkedParticipantId: 'pC' }));
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: mallory.uid, participantId: null })).status).toBe(200);
    expect(await claimedBy(g, 'pC')).toBeNull();
  });

  it('records who joined as whom in the audit trail', async () => {
    const { alice, g } = await trip();
    const chitra = await user();
    await call(chitra, 'v2RedeemInvite', { token: (await bound(alice, g)).token });
    expect(await claimedBy(g, 'pC')).toBe(chitra.uid);
    const audits = (await env.DB.prepare("SELECT type, actor_uid a FROM audit WHERE group_id = ? AND subject_id = ? AND type IN ('ACCESS_GRANTED', 'INVITE_LINKED', 'CLAIM_REQUESTED') ORDER BY rowid").bind(g, chitra.uid).all<any>()).results;
    expect(audits).toEqual([{ type: 'ACCESS_GRANTED', a: chitra.uid }, { type: 'INVITE_LINKED', a: chitra.uid }]);
  });

  it('a viewer invited for a person is linked too', async () => {
    const { alice, g } = await trip();
    const vic = await user();
    await call(vic, 'v2RedeemInvite', { token: (await bound(alice, g, { role: 'viewer' })).token });
    expect(await pending(g, vic)).toEqual({ l: 'pC', p: null, b: null });
    expect(await claimedBy(g, 'pC')).toBe(vic.uid);
  });

  it('an email scanner fetching the link, or a GET to the command, consumes nothing', async () => {
    const { alice, g } = await trip();
    const inv = await bound(alice, g);
    const page = await SELF.fetch(`https://api.test/join/${inv.token}`);
    expect(page.status).toBe(200);
    await page.text();
    const get = await SELF.fetch(`https://api.test/v1/call/v2RedeemInvite?token=${inv.token}`);
    expect(get.status).toBeGreaterThanOrEqual(400);
    await get.text();
    expect((await call(await user(), 'v2PreviewInvite', { token: inv.token })).data.participantName).toBe('Chitra');
    expect((await one('SELECT uses u FROM invites WHERE invite_id = ?', inv.inviteId)).u).toBe(0);
    expect((await one('SELECT COUNT(*) c FROM access WHERE group_id = ?', g)).c).toBe(2);
  });

  it('lasts 24 hours by default and at most 72', async () => {
    const { alice, g } = await trip();
    expect((await call(alice, 'v2CreateInvite', { groupId: g, participantId: 'pC', ttlHours: 73 })).code).toBe('INVALID_ARGUMENT');
    expect((await call(alice, 'v2CreateInvite', { groupId: g, participantId: 'pC', ttlHours: 72 })).status).toBe(200);
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, participantId: 'pC' });
    expect(inv.data.expiresAt - Date.now()).toBeLessThanOrEqual(24 * 3600_000);
  });

  it('dies when its inviter is no longer an owner', async () => {
    const { alice, g, bob } = await trip();
    await env.DB.prepare("UPDATE access SET role = 'owner', revision = revision + 1 WHERE group_id = ? AND uid = ?").bind(g, bob.uid).run();
    const inv = (await call(bob, 'v2CreateInvite', { groupId: g, participantId: 'pC' })).data;
    await env.DB.prepare("UPDATE access SET role = 'editor', revision = revision + 1 WHERE group_id = ? AND uid = ?").bind(g, bob.uid).run();
    const u = await user();
    expect((await call(u, 'v2RedeemInvite', { token: inv.token })).code).toBe('INVITE_INVALID');
    expect(await one('SELECT 1 x FROM access WHERE group_id = ? AND uid = ?', g, u.uid)).toBeNull();
  });
});

describe('5. nobody consents for an unlinked participant, the owner included', () => {
  const add = (u: User, g: string, e: object) => call(u, 'v2CreateExpense', { operationId: op(), groupId: g, expense: e });
  const pay = (id: string, from: string, to: string) => exp(id, { payerParticipantId: from, explicitParticipantIds: [to], categoryId: 'settlement', categorySource: 'USER', description: 'Paid' });
  const approvalOn = (alice: User, g: string) => call(alice, 'v2SetApprovalRequired', { groupId: g, enabled: true });
  const unlinked = (r: Res) => { expect(r.code).toBe('UNLINKED_CONSENT_REQUIRED'); expect(r.status).toBe(412); };

  it('changing an expense shared with a placeholder is refused, not filed with the owner voting for them', async () => {
    const { alice, g, bob } = await trip();
    await approvalOn(alice, g);
    const e = (await add(alice, g, exp('u1', { explicitParticipantIds: ['pA', 'pC'] }))).data;
    unlinked(await call(bob, 'v2UpdateExpense', { operationId: op(), groupId: g, expectedRevision: e.revision, expense: { ...exp('u1', { explicitParticipantIds: ['pA', 'pC'] }), originalAmountMinor: 10, convertedGroupAmountMinor: 10 } }));
    unlinked(await call(bob, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'u1', expectedRevision: e.revision, kind: 'delete' }));
    // Not even the owner, who used to stand in for placeholders, may change it alone.
    const b = (await add(bob, g, exp('u2', { payerParticipantId: 'pB', explicitParticipantIds: ['pB', 'pD'] }))).data;
    unlinked(await call(alice, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'u2', expectedRevision: b.revision }));
    expect((await one("SELECT COUNT(*) n FROM change_requests WHERE group_id = ?", g)).n).toBe(0);
    // Expenses among signed-in people still go through the ordinary approval.
    const ok = (await add(alice, g, exp('u3'))).data;
    expect((await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'u3', expectedRevision: ok.revision })).code).toBe('APPROVAL_REQUIRED');
  });

  it('a repayment to someone who has not joined is confirmed by an owner in their place', async () => {
    const { alice, g, bob } = await trip();
    // An editor's payment to a placeholder waits for the owner, never for nobody.
    const filed = await add(bob, g, pay('r1', 'pB', 'pC'));
    expect(filed.code).toBe('APPROVAL_REQUIRED');
    const req = await one("SELECT request_id FROM change_requests WHERE group_id = ? AND subject_id = 'r1' AND status = 'pending'", g);
    const votes = await env.DB.prepare('SELECT uid, vote FROM change_request_votes WHERE request_id = ? ORDER BY uid').bind(req.request_id).all<{ uid: string; vote: string | null }>();
    expect(votes.results).toEqual(expect.arrayContaining([{ uid: alice.uid, vote: null }, { uid: bob.uid, vote: 'approve' }]));
    expect(await one("SELECT 1 x FROM expenses WHERE group_id = ? AND expense_id = 'r1'", g)).toBeNull();
    // The owner recording one is the owner's own confirmation.
    expect((await add(alice, g, pay('r2', 'pB', 'pC'))).status).toBe(200);
    // Money a signed-in receiver got needs nobody.
    expect((await add(alice, g, pay('r3', 'pC', 'pA'))).status).toBe(200);
  });

  it("an editor's request to remove a payment to someone who has not joined goes to the owner", async () => {
    const { alice, g, bob } = await trip();
    const r = (await add(alice, g, pay('r1', 'pB', 'pC'))).data;
    const del = { groupId: g, operationId: op(), expenseId: 'r1', expectedRevision: r.revision, kind: 'delete' };
    expect((await call(bob, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId: 'r1', expectedRevision: r.revision })).code).toBe('APPROVAL_REQUIRED');
    const filed = await call(bob, 'v2RequestExpenseChange', del);
    expect(filed.status).toBe(200);
    const req = await one("SELECT request_id FROM change_requests WHERE group_id = ? AND subject_id = 'r1' AND status = 'pending'", g);
    const votes = await env.DB.prepare('SELECT uid FROM change_request_votes WHERE request_id = ? AND vote IS NULL').bind(req.request_id).all<{ uid: string }>();
    expect(votes.results.map((v) => v.uid)).toEqual([alice.uid]);
    expect((await call(alice, 'v2RespondToRequest', { operationId: op(), requestId: req.request_id, approve: true })).data.status).toBe('approved');
    expect((await one("SELECT deleted_at FROM expenses WHERE group_id = ? AND expense_id = 'r1'", g)).deleted_at).not.toBeNull();
    // With group approvals on, the same: the owner stands in, nobody is asked for the placeholder.
    await approvalOn(alice, g);
    const r2 = (await add(alice, g, pay('r2', 'pB', 'pC'))).data;
    expect((await call(bob, 'v2RequestExpenseChange', { ...del, operationId: op(), expenseId: 'r2', expectedRevision: r2.revision })).status).toBe(200);
  });

  it('the owner stands in only for the version where the placeholder receives the payment', async () => {
    const { alice, g, bob } = await trip();
    const r = (await add(alice, g, pay('r1', 'pB', 'pC'))).data;
    const req = (expense: object) => call(bob, 'v2RequestExpenseChange', { groupId: g, operationId: op(), expenseId: 'r1', expectedRevision: r.revision, kind: 'update', expense });
    // Turned into an ordinary expense shared with C: C would owe money, and nobody may agree to that for them.
    unlinked(await req(exp('r1', { payerParticipantId: 'pB', explicitParticipantIds: ['pB', 'pC'] })));
    // C becoming the payer is not C receiving a payment either.
    unlinked(await req(pay('r1', 'pC', 'pB')));
    expect((await one("SELECT COUNT(*) n FROM change_requests WHERE group_id = ?", g)).n).toBe(0);
  });

  it('a repayment to a placeholder in a group with no owner is still refused', async () => {
    const { g, bob } = await trip();
    await env.DB.prepare("UPDATE access SET role = 'editor', revision = revision + 1 WHERE group_id = ?").bind(g).run();
    unlinked(await add(bob, g, pay('r1', 'pB', 'pC')));
    expect((await one("SELECT COUNT(*) n FROM change_requests WHERE group_id = ?", g)).n).toBe(0);
  });

  it('a departing member cannot hand their balance to a placeholder', async () => {
    const { alice, g, bob } = await trip();
    expect((await add(alice, g, exp('l1'))).status).toBe(200); // Bob owes Asha 150
    const v = (await call(bob, 'v2PreviewMembership', { groupId: g })).data.version;
    unlinked(await call(bob, 'v2ProposeResolution', { operationId: op(), groupId: g, targetUid: bob.uid, method: 'TRANSFER', recipientParticipantIds: ['pC'], version: v }));
  });

  it('a hand-over approved after its recipient unlinked goes stale instead of applying', async () => {
    const { alice, g, bob } = await trip();
    const carol = await join(alice, g);
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: carol.uid, participantId: 'pC' });
    await call(carol, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' });
    expect((await add(alice, g, exp('l2'))).status).toBe(200);
    const v = (await call(bob, 'v2PreviewMembership', { groupId: g })).data.version;
    const p = await call(bob, 'v2ProposeResolution', { operationId: op(), groupId: g, targetUid: bob.uid, method: 'TRANSFER', recipientParticipantIds: ['pC'], version: v });
    expect(p.status).toBe(200);
    expect((await call(carol, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: null })).status).toBe(200);
    await call(alice, 'v2RespondToRequest', { operationId: op(), requestId: p.data.requestId, approve: true });
    expect((await call(carol, 'v2RespondToRequest', { operationId: op(), requestId: p.data.requestId, approve: true })).data.status).toBe('stale');
    expect((await one('SELECT revoked_at FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).revoked_at).toBeNull();
  });

  it('adding a person who would share earlier costs is refused when that needs their own agreement', async () => {
    const { alice, g } = await trip();
    expect((await add(alice, g, { ...exp('n1'), splitMode: 'AUTO_ELIGIBLE', explicitParticipantIds: undefined })).status).toBe(200);
    await approvalOn(alice, g);
    unlinked(await call(alice, 'v2RequestParticipantChange', { operationId: op(), groupId: g, kind: 'add',
      participant: { participantId: 'pE', displayName: 'Esha', joiningPolicy: 'RETROACTIVE', effectiveFromDate: '2026-01-01' } }));
  });
});

describe('6. no automatic owner promotion; the last owner hands over or confirms an ownerless group', () => {
  const del = (u: User, more: object = {}) => call(u, 'v2DeleteAccount', { confirm: true, ...more });
  const roles = async (g: string) => (await env.DB.prepare('SELECT uid, role FROM access WHERE group_id = ? AND revoked_at IS NULL ORDER BY joined_at').bind(g).all<any>()).results;

  it('the sole owner deleting their account must confirm each group they would leave ownerless; nobody is promoted', async () => {
    const { alice, g, bob } = await trip();
    const r = await del(alice);
    expect(r.status).toBe(412);
    expect(r.code).toBe('OWNERLESS_CONFIRMATION_REQUIRED');
    expect(r.details.groups).toEqual([{ groupId: g, name: 'Goa' }]);
    expect(await one('SELECT 1 x FROM devices WHERE uid = ?', alice.uid)).not.toBeNull(); // nothing was deleted
    // Confirming some other group does not count.
    expect((await del(alice, { ownerlessGroupIds: ['other'] })).code).toBe('OWNERLESS_CONFIRMATION_REQUIRED');
    expect((await del(alice, { ownerlessGroupIds: [g] })).data.deleted).toBe(true);
    expect(await roles(g)).toEqual([{ uid: bob.uid, role: 'editor' }]);
    expect((await one("SELECT type FROM audit WHERE group_id = ? AND type = 'OWNER_TRANSFERRED'", g))).toBeNull();
  });

  it('an ownerless group freezes owner-only actions but still allows viewing and repayments', async () => {
    const { alice, g, bob } = await trip();
    const carol = await join(alice, g);
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: carol.uid, participantId: 'pC' });
    await call(carol, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' });
    expect((await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('o1', { payerParticipantId: 'pB', explicitParticipantIds: ['pB', 'pC'] }) })).status).toBe(200);
    expect((await del(alice, { ownerlessGroupIds: [g] })).data.deleted).toBe(true);
    expect((await call(bob, 'v2SetApprovalRequired', { groupId: g, enabled: true })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(carol, 'v2GetHistory', { groupId: g })).status).toBe(200);
    const paid = exp('o2', { payerParticipantId: 'pC', explicitParticipantIds: ['pB'], categoryId: 'settlement', categorySource: 'USER', description: 'Paid' });
    expect((await call(bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: paid })).status).toBe(200); // Bala records what Chitra paid him
  });

  it('nobody can take over an ownerless group, however long it has been', async () => {
    const { alice, g, bob } = await trip();
    expect((await del(alice, { ownerlessGroupIds: [g] })).data.deleted).toBe(true);
    await env.DB.prepare('UPDATE groups SET created_at = ? WHERE group_id = ?').bind(Date.now() - 400 * 864e5, g).run();
    expect((await call(bob, 'v2ClaimOwnership', { groupId: g, operationId: op() })).code).toBe('GROUP_OWNERLESS');
  });

  it('a takeover filed while an owner existed goes stale if the group becomes ownerless', async () => {
    const { alice, g, bob } = await trip();
    const carol = await join(alice, g);
    await env.DB.prepare('UPDATE devices SET last_seen_at = ? WHERE uid = ?').bind(Date.now() - 15 * 864e5, alice.uid).run();
    await env.DB.prepare('UPDATE groups SET created_at = ? WHERE group_id = ?').bind(Date.now() - 40 * 864e5, g).run();
    const claimed = await call(bob, 'v2ClaimOwnership', { groupId: g, operationId: op() });
    expect(claimed.status).toBe(200);
    expect((await del(alice, { ownerlessGroupIds: [g] })).data.deleted).toBe(true);
    const done = await call(carol, 'v2RespondToRequest', { operationId: op(), requestId: claimed.data.requestId, approve: true });
    expect(done.data.status).toBe('stale');
    expect((await one('SELECT role FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).role).toBe('editor');
  });

  it('after an accepted handover the former owner deletes without any confirmation', async () => {
    const { alice, g, bob } = await trip();
    const t = await call(alice, 'v2TransferOwnership', { operationId: op(), groupId: g, successorUid: bob.uid });
    expect((await call(bob, 'v2RespondToRequest', { operationId: op(), requestId: t.data.requestId, approve: true })).data.status).toBe('approved');
    expect((await del(alice)).data.deleted).toBe(true);
    expect(await roles(g)).toEqual([{ uid: bob.uid, role: 'owner' }]);
  });

  it('a group with no other members needs no confirmation', async () => {
    const solo = await user(); const g = `iso-${next()}`;
    await call(solo, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'Solo', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
      participants: [{ participantId: 'pA', displayName: 'Asha' }], creatorParticipantId: 'pA' });
    expect((await del(solo)).data.deleted).toBe(true);
  });
});

describe('7. recovery and web linking never merge an identity that has memberships or history', () => {
  const devGen = async (uid: string) => (await one('SELECT auth_gen g FROM devices WHERE uid = ?', uid))?.g;
  const recoveryUsed = async (uid: string) => (await one('SELECT used_at u FROM recovery_codes WHERE uid = ?', uid)).u;
  const groupsOf = async (uid: string) => (await env.DB.prepare('SELECT group_id FROM access WHERE uid = ?').bind(uid).all<{ group_id: string }>()).results.map((r) => r.group_id);

  it('recovery on a phone holding another person\'s identity is refused and changes nothing', async () => {
    const { g, bob } = await trip();
    const account = await user();
    const genBefore = await devGen(account.uid);
    const code = await createRecoveryCode(env, account.uid, Date.now());
    await expect(recoverAccount(env, bob.uid, { code: code.code }, Date.now(), bob.ip)).rejects.toMatchObject({ code: 'IDENTITY_IN_USE' });
    expect(await claimedBy(g, 'pB')).toBe(bob.uid);
    expect(await groupsOf(bob.uid)).toEqual([g]);
    expect(await groupsOf(account.uid)).toEqual([]);
    expect(await devGen(account.uid)).toBe(genBefore);
    expect(await devGen(bob.uid)).toBeDefined();
    expect(await recoveryUsed(account.uid)).toBe(0);
  });

  it('a caller who left every group still carries history and is refused', async () => {
    const { g, bob } = await trip();
    expect((await call(bob, 'v2LeaveGroup', { operationId: op(), groupId: g })).status).toBe(200);
    const account = await user();
    const code = await createRecoveryCode(env, account.uid, Date.now());
    await expect(recoverAccount(env, bob.uid, { code: code.code }, Date.now(), bob.ip)).rejects.toMatchObject({ code: 'IDENTITY_IN_USE' });
  });

  it('a caller with its own web login is refused', async () => {
    const caller = await user(); const account = await user();
    await env.DB.prepare("INSERT INTO web_identities (identity_id, provider, provider_subject, uid, created_at, last_login_at) VALUES (?1, 'google', ?1, ?2, 1, 1)").bind(`sub-${next()}`, caller.uid).run();
    const code = await createRecoveryCode(env, account.uid, Date.now());
    await expect(recoverAccount(env, caller.uid, { code: code.code }, Date.now(), caller.ip)).rejects.toMatchObject({ code: 'IDENTITY_IN_USE' });
  });

  it('a caller that joins a group after the check aborts the batch and is refused', async () => {
    const { alice, g } = await trip();
    const caller = await user(); const account = await user();
    const code = await createRecoveryCode(env, account.uid, Date.now());
    const racing = raceBeforeWrite(env, () => join(alice, g, caller));
    await expect(recoverAccount(racing, caller.uid, { code: code.code }, Date.now(), caller.ip)).rejects.toMatchObject({ code: 'IDENTITY_IN_USE' });
    expect(await groupsOf(caller.uid)).toEqual([g]);
    expect(await groupsOf(account.uid)).toEqual([]);
    expect(await recoveryUsed(account.uid)).toBe(0);
  });

  it('a fresh caller recovers the account; only credentials change', async () => {
    const { g, bob } = await trip();
    const caller = await user();
    const genBefore = await devGen(bob.uid);
    const code = await createRecoveryCode(env, bob.uid, Date.now());
    const r = await recoverAccount(env, caller.uid, { code: code.code }, Date.now(), caller.ip);
    expect(r.uid).toBe(bob.uid);
    expect(await devGen(bob.uid)).toBe(genBefore + 1);
    expect(await devGen(caller.uid)).toBeUndefined();
    expect(await claimedBy(g, 'pB')).toBe(bob.uid);
    expect(await groupsOf(bob.uid)).toEqual([g]);
  });

  it('a web uid with its own groups cannot take over a phone\'s account', async () => {
    const { g, bob } = await trip();
    const phone = await user();
    const code = await createWebLinkCode(env, phone.uid, {}, Date.now());
    // bob stands in for a web-first account: it has a group and a claim.
    await expect(redeemWebLink(env, bob.uid, { code: code.code }, bob.ip, Date.now())).rejects.toMatchObject({ code: 'IDENTITY_IN_USE' });
    expect(await groupsOf(bob.uid)).toEqual([g]);
    expect(await groupsOf(phone.uid)).toEqual([]);
    expect((await one('SELECT used_at u FROM link_codes WHERE uid = ?', phone.uid)).u).toBe(0);
  });

  it('a web uid that is itself a phone\'s account is refused', async () => {
    const phone = await user(); const other = await user();
    const code = await createWebLinkCode(env, phone.uid, {}, Date.now());
    await expect(redeemWebLink(env, other.uid, { code: code.code }, other.ip, Date.now())).rejects.toMatchObject({ code: 'IDENTITY_IN_USE' });
  });

  it('a fresh web login links to the phone\'s account without touching memberships', async () => {
    const { g, bob } = await trip();
    const webUid = `web-${next()}`;
    await env.DB.prepare("INSERT INTO web_identities (identity_id, provider, provider_subject, uid, created_at, last_login_at) VALUES (?1, 'google', ?1, ?2, 1, 1)").bind(`sub-${next()}`, webUid).run();
    const code = await createWebLinkCode(env, bob.uid, {}, Date.now());
    expect(await redeemWebLink(env, webUid, { code: code.code }, bob.ip, Date.now())).toEqual({ uid: bob.uid });
    expect(await one('SELECT 1 x FROM web_identities WHERE uid = ?', bob.uid)).not.toBeNull();
    expect(await groupsOf(bob.uid)).toEqual([g]);
    expect(await claimedBy(g, 'pB')).toBe(bob.uid);
  });
});

describe('9. tokens name their environment and only that environment accepts them', () => {
  const claimsOf = (token: string) => JSON.parse(new TextDecoder().decode(fromB64url(token.split('.')[1])));
  const me = async (token: string) => {
    const r = await SELF.fetch('https://api.test/v1/me', { headers: { Authorization: `Bearer ${token}` } });
    return { status: r.status, code: ((await r.json()) as any).error?.details?.code as string | undefined };
  };

  it('a staging build\'s token is refused by another deployment even when both share a signing secret', async () => {
    const u = await user();
    expect(claimsOf(u.token).env).toBe(environmentName(env));
    expect((await me(u.token)).status).toBe(200);
    // Same uid, same secret, same auth generation: only the environment differs.
    const staging = await signToken(u.uid, { ...tokenKeys(env), environment: 'staging' }, Date.now());
    expect(await me(staging.token)).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
  });

  it('a token from before the claim existed is refused (the client refreshes once and gets one that works)', async () => {
    const u = await user();
    const claims = claimsOf(u.token);
    delete claims.env;
    const [h] = u.token.split('.');
    const body = `${h}.${b64url(new TextEncoder().encode(JSON.stringify(claims)))}`;
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.JWT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const legacy = `${body}.${b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)))}`;
    expect(await me(legacy)).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
  });
});

describe('10. push payloads are account-neutral and a reset phone can release its binding', () => {
  const tok = (s: string) => `${s}-${next()}`.padEnd(40, 'x');
  const release = async (body: unknown) => (await SELF.fetch('https://api.test/v1/push/release', { method: 'POST', body: JSON.stringify(body) })).status;
  const holder = async (t: string) => (await one('SELECT uid FROM push_tokens WHERE token = ?', t))?.uid ?? null;

  it('identity reset offline, then another account signs in: the queued push names nothing and its reference opens nothing', async () => {
    const { alice, g, bob } = await trip();
    const phone = tok('phone');
    await call(alice, 'v2RegisterPushToken', { token: phone });
    const sent = captureFcm();
    const carol = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g });
    await redeemInvite({ ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() }, carol.uid, { token: inv.data.token }, Date.now(), carol.ip);
    vi.restoreAllMocks();
    const msg = sent.find((m) => m.token === phone);
    expect(msg.notification).toEqual({ title: 'MoniSplit', body: 'Someone joined your group.' });
    expect(Object.keys(msg.data).sort()).toEqual(['kind', 'ref']);
    expect(msg.android.ttl).toBe('86400s');
    const text = JSON.stringify(msg);
    for (const secret of [g, alice.uid, bob.uid, carol.uid]) expect(text).not.toContain(secret);
    // The ref is random base64, so a short name can appear in it by chance; scan names without it.
    const readable = JSON.stringify({ ...msg, data: { ...msg.data, ref: '' } });
    for (const name of ['Goa', 'Asha']) expect(readable).not.toContain(name);

    // The phone is reset while offline (Alice's binding stays on the server), then Dave signs in on it.
    const dave = await user();
    await call(dave, 'v2RegisterPushToken', { token: phone });
    expect(await holder(phone)).toBe(dave.uid);
    expect((await call(dave, 'v2OpenPushRef', { ref: msg.data.ref })).data).toEqual({ groupId: null });
    expect((await call(alice, 'v2OpenPushRef', { ref: msg.data.ref })).data).toEqual({ groupId: g });
    // A reference is a routing hint only: live access is checked each time.
    const bobRef = sent.find((m) => m.token !== phone)?.data.ref;
    if (bobRef) {
      await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid });
      expect((await call(bob, 'v2OpenPushRef', { ref: bobRef })).data).toEqual({ groupId: null });
    }
    expect((await call(dave, 'v2OpenPushRef', { ref: 'not-a-ref' })).data).toEqual({ groupId: null });
    expect((await call(dave, 'v2OpenPushRef', {})).status).toBe(400);
  });

  it('a reference sealed for one environment opens nothing in another', async () => {
    const { alice, g } = await trip();
    const phone = tok('env');
    await call(alice, 'v2RegisterPushToken', { token: phone });
    const sent = captureFcm();
    const carol = await user();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g });
    await redeemInvite({ ...env, ENVIRONMENT: 'staging', FCM_SERVICE_ACCOUNT: await serviceAccount() }, carol.uid, { token: inv.data.token }, Date.now(), carol.ip);
    vi.restoreAllMocks();
    const ref = sent.find((m) => m.token === phone).data.ref;
    expect(environmentName(env)).not.toBe('staging');
    expect((await call(alice, 'v2OpenPushRef', { ref })).data).toEqual({ groupId: null });
  });

  it('a reset phone releases its old binding without a credential, but never a newer account\'s', async () => {
    const alice = await user(); const dave = await user();
    const t1 = tok('rel'); const t2 = tok('rel');
    await call(alice, 'v2RegisterPushToken', { token: t1 });
    await call(alice, 'v2RegisterPushToken', { token: t2 });
    expect(await release({ token: t1, uid: dave.uid })).toBe(200);
    expect(await holder(t1)).toBe(alice.uid);
    expect(await release({ token: t1, uid: alice.uid })).toBe(200);
    expect(await holder(t1)).toBeNull();
    // Dave took the token before the old account's release arrived: the late release changes nothing.
    await call(dave, 'v2RegisterPushToken', { token: t2 });
    expect(await release({ token: t2, uid: alice.uid })).toBe(200);
    expect(await holder(t2)).toBe(dave.uid);
    expect(await release({ token: 'short', uid: alice.uid })).toBe(400);
    expect(await release({ token: t2 })).toBe(400);
  });
});

describe('11. receipts are read only with the requester’s own session and live group access', () => {
  const jpeg = new Uint8Array(512).fill(7); jpeg.set([0xff, 0xd8, 0xff, 0xe0]);
  const fetchAs = (url: string, u?: User) =>
    SELF.fetch(url.replace(/^https?:\/\/[^/]+/, 'https://api.test'), { headers: u ? { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip } : {} });
  async function withReceipt() {
    const t = await trip();
    expect((await call(t.alice, 'v2CreateExpense', { operationId: op(), groupId: t.g, expense: exp('e1', { receiptId: 'r1' }) })).status).toBe(200);
    const sha256 = [...new Uint8Array(await crypto.subtle.digest('SHA-256', jpeg))].map((x) => x.toString(16).padStart(2, '0')).join('');
    const up = await call(t.alice, 'v2IssueReceiptUpload', { groupId: t.g, expenseId: 'e1', receiptId: 'r1', sha256, byteSize: jpeg.length });
    const put = await SELF.fetch(up.data.target.url.replace(/^https?:\/\/[^/]+/, 'https://api.test'), { method: 'PUT', headers: { 'Content-Type': 'image/jpeg' }, body: jpeg });
    expect(put.status).toBe(200);
    return t;
  }

  it('the read URL is not a bearer capability: without the requester’s session it is refused while the issuer still has access', async () => {
    const { alice, g, bob } = await withReceipt();
    const { url } = (await call(alice, 'v2GetReceiptUrl', { groupId: g, receiptId: 'r1' })).data;
    expect((await fetchAs(url)).status).toBe(401);
    const stranger = await user();
    expect((await fetchAs(url, stranger)).status).toBe(403);
    const own = await fetchAs(url, alice);
    expect(own.status).toBe(200);
    expect(own.headers.get('Cache-Control')).toBe('private, no-store');
    expect(new Uint8Array(await own.arrayBuffer())).toEqual(jpeg);
    // Another member reads the issuer's URL with their own session; it names the receipt, not who asked for it.
    expect((await fetchAs(url, bob)).status).toBe(200);
  });

  it('the web reads through its own cookie session on /api; a member’s URL never works for another browser', async () => {
    const { outbox } = await import('../src/webauth/email');
    const ORIGIN = 'https://app.test';
    const web = async () => {
      const ip = `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`; const email = `rcpt${n}@example.test`;
      const post = (path: string, body: unknown) => SELF.fetch(`${ORIGIN}/api${path}`, { method: 'POST', headers: { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      await post('/v1/auth/email/start', { email });
      const res = await post('/v1/auth/email/verify', { email, code: outbox.filter((m) => m.to === email).at(-1)!.code });
      const d = ((await res.json()) as any).data;
      return { uid: d.uid as string, csrf: d.csrfToken as string, ip, cookie: res.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!.split(';')[0] };
    };
    const { alice, g } = await withReceipt();
    const member = await web(); const outsider = await web();
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' });
    const redeem = await SELF.fetch(`${ORIGIN}/api/v1/call/v2RedeemInvite`, { method: 'POST', headers: { 'CF-Connecting-IP': member.ip, Cookie: member.cookie, Origin: ORIGIN, 'Content-Type': 'application/json', 'X-TrekCents-CSRF': member.csrf, 'X-Expected-Account': member.uid }, body: JSON.stringify({ token: inv.data.token }) });
    expect(redeem.status).toBe(200);
    const path = `/api/v1/groups/${g}/receipts/r1`;
    const read = (w?: { cookie: string; ip: string; uid: string }) => SELF.fetch(`${ORIGIN}${path}`, { headers: w ? { Cookie: w.cookie, 'CF-Connecting-IP': w.ip, 'X-Expected-Account': w.uid } : {} });
    expect((await read(member)).status).toBe(200);
    expect((await read(outsider)).status).toBe(403);
    expect((await read()).status).toBe(401);
  });

  it('a removed member is refused at once with their own session', async () => {
    const { alice, g } = await withReceipt();
    const viewer = await join(alice, g, undefined, 'viewer');
    const { url } = (await call(viewer, 'v2GetReceiptUrl', { groupId: g, receiptId: 'r1' })).data;
    expect((await fetchAs(url, viewer)).status).toBe(200);
    expect((await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: viewer.uid })).status).toBe(200);
    expect((await fetchAs(url, viewer)).status).toBe(403);
  });

  it('a receipt is reachable only through its own group', async () => {
    const one = await withReceipt(); const other = await withReceipt();
    const { url } = (await call(one.alice, 'v2GetReceiptUrl', { groupId: one.g, receiptId: 'r1' })).data;
    expect((await fetchAs(url, other.alice)).status).toBe(403);
    expect((await fetchAs(url.replace(one.g, other.g), one.alice)).status).toBe(403);
  });

  it('the old signed read links are gone', async () => {
    const { alice, g } = await withReceipt();
    const { url } = (await call(alice, 'v2GetReceiptUrl', { groupId: g, receiptId: 'r1' })).data;
    expect(url).not.toContain('/receipts/read/');
    expect((await fetchAs('https://api.test/v1/receipts/read/eyJrIjoiciJ9.c2ln')).status).toBe(404);
  });
});

describe('12. legacy 8-digit codes have an endpoint-wide guess budget', () => {
  const wrong = (code: string) => String((Number(code) + 1) % 1e8).padStart(8, '0');
  // Test files share one database: start from an unspent budget and leave it unspent for the rest.
  const fresh = async (key: string, run: () => Promise<void>) => {
    await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
    try { await run(); } finally { await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run(); }
  };

  it('recovery guesses from many accounts and IPs exhaust one budget, which then refuses even the right code', () => fresh('recoverRedeemAll', async () => {
    const now = Date.now();
    const account = await user();
    const code = await createRecoveryCode(env, account.uid, now);
    for (let i = 0; i < CODE_REDEEM_BUDGET.limit; i++) {
      // Each guess comes from its own uid and IP, so the per-caller and per-IP limits never trip.
      await expect(recoverAccount(env, `guesser-${next()}`, { code: wrong(code.code) }, now, `192.0.${i >> 8}.${i & 255}`)).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
    }
    const owner = await user();
    await expect(recoverAccount(env, owner.uid, { code: code.code }, now, owner.ip)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect((await one('SELECT used_at u FROM recovery_codes WHERE uid = ?', account.uid)).u).toBe(0);
    const later = now + CODE_REDEEM_BUDGET.windowMs;
    const again = await createRecoveryCode(env, account.uid, later);
    expect((await recoverAccount(env, owner.uid, { code: again.code }, later, owner.ip)).uid).toBe(account.uid);
  }));

  it('web link guesses from many accounts and IPs exhaust one budget, which then refuses even the right code', () => fresh('linkRedeemAll', async () => {
    const now = Date.now();
    const phone = await user();
    const code = await createWebLinkCode(env, phone.uid, {}, now);
    for (let i = 0; i < CODE_REDEEM_BUDGET.limit; i++) {
      await expect(redeemWebLink(env, `web-${next()}`, { code: wrong(code.code) }, `198.51.${i >> 8}.${i & 255}`, now)).rejects.toMatchObject({ code: 'LINK_CODE_INVALID' });
    }
    await expect(redeemWebLink(env, `web-${next()}`, { code: code.code }, '203.0.113.1', now)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect((await one('SELECT used_at u FROM link_codes WHERE uid = ?', phone.uid)).u).toBe(0);
    const later = now + CODE_REDEEM_BUDGET.windowMs;
    const again = await createWebLinkCode(env, phone.uid, {}, later);
    expect(await redeemWebLink(env, `web-${next()}`, { code: again.code }, '203.0.113.1', later)).toEqual({ uid: phone.uid });
  }));

  it('the two endpoints keep separate budgets', () => fresh('recoverRedeemAll', () => fresh('linkRedeemAll', async () => {
    const now = Date.now();
    for (let i = 0; i < CODE_REDEEM_BUDGET.limit; i++) {
      await expect(recoverAccount(env, `guesser-${next()}`, { code: '00000000' }, now, `192.0.${i >> 8}.${i & 255}`)).rejects.toMatchObject({ code: 'RECOVERY_CODE_INVALID' });
    }
    const phone = await user();
    const code = await createWebLinkCode(env, phone.uid, {}, now);
    expect(await redeemWebLink(env, `web-${next()}`, { code: code.code }, '203.0.113.2', now)).toEqual({ uid: phone.uid });
  })));
});

describe('13. mock sign-in works only in an allowlisted test deployment', () => {
  const emailStart = (e: object, ip: string, host = 'monisplit.com') => worker.fetch(new Request(`https://${host}/api/v1/auth/email/start`, {
    method: 'POST', headers: { Origin: `https://${host}`, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip }, body: JSON.stringify({ email: `x${next()}@example.test` }),
  }), { ...env, APP_ORIGIN: 'https://monisplit.com', ...e } as any, createExecutionContext());
  const hosts = ['monisplit.com', 'www.monisplit.com', 'trekcents-api.trekcents-contact.workers.dev', 'localhost', 'staging.monisplit.com'];

  for (const [label, e] of [
    ['production', { ENVIRONMENT: 'production' }],
    ['staging', { ENVIRONMENT: 'staging' }],
    ['an unset environment', { ENVIRONMENT: undefined }],
    ['an unknown environment', { ENVIRONMENT: 'prod-eu' }],
    ['a test environment holding a live email key', { ENVIRONMENT: 'test', RESEND_API_KEY: 're_live' }],
  ] as const) {
    it(`${label} with WEB_AUTH_MODE=mock issues no test session under any host`, async () => {
      const mockOn = { WEB_AUTH_MODE: 'mock', ...e };
      const before = outbox.length;
      const realFetch = globalThis.fetch; // a live email key would call Resend
      globalThis.fetch = (async () => new Response('{}', { status: 200 })) as any;
      try { for (const host of hosts) await emailStart(mockOn, `100.64.${next() & 255}.${n & 255}`, host); } finally { globalThis.fetch = realFetch; }
      expect(outbox.length).toBe(before);
      expect(mockAuthEnabled({ ...env, ...mockOn } as any)).toBe(false);
    });
  }

  it('an allowlisted test deployment with no live keys still gets mock sign-in', async () => {
    const before = outbox.length;
    const r = await emailStart({ WEB_AUTH_MODE: 'mock', ENVIRONMENT: 'test' }, `100.65.${next() & 255}.${n & 255}`, 'localhost');
    expect(r.status).toBe(200);
    expect(outbox.length).toBe(before + 1);
  });

  it('the suite itself does not run as production, and /v1/config names the deployment for tooling', async () => {
    expect(environmentName(env)).toBe('test');
    const r = await SELF.fetch('https://api.test/v1/config');
    expect(((await r.json()) as any).data.environment).toBe('test');
  });
});

describe('14. every request can name the account it expects; a stale web tab fails after the cookie switched accounts', () => {
  const ORIGIN = 'https://app.test';
  interface Web { uid: string; csrf: string; ip: string; cookie: string }
  const web = async (): Promise<Web> => {
    const ip = `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`; const email = `tab${n}@example.test`;
    const post = (path: string, body: unknown) => SELF.fetch(`${ORIGIN}/api${path}`, { method: 'POST', headers: { 'CF-Connecting-IP': ip, Origin: ORIGIN, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    await post('/v1/auth/email/start', { email });
    const res = await post('/v1/auth/email/verify', { email, code: outbox.filter((m) => m.to === email).at(-1)!.code });
    const d = ((await res.json()) as any).data;
    return { uid: d.uid, csrf: d.csrfToken, ip, cookie: res.headers.getSetCookie().find((c) => c.startsWith('__Host-trekcents_session='))!.split(';')[0] };
  };
  // `tab` is what the page believes (its account and CSRF token); `jar` is whichever session cookie the browser holds now.
  const webCall = async (tab: Web, jar: Web, name: string, body: unknown, expected: string | null = tab.uid): Promise<Res> => {
    const headers: Record<string, string> = { 'CF-Connecting-IP': tab.ip, Cookie: jar.cookie, Origin: ORIGIN, 'Content-Type': 'application/json', 'X-TrekCents-CSRF': tab.csrf };
    if (expected !== null) headers['X-Expected-Account'] = expected;
    const r = await SELF.fetch(`${ORIGIN}/api/v1/call/${name}`, { method: 'POST', headers, body: JSON.stringify(body) });
    const j = (await r.json()) as any;
    return { status: r.status, data: j.data, code: j.error?.details?.code };
  };
  const webGet = async (jar: Web, path: string, expected: string | null): Promise<Res> => {
    const headers: Record<string, string> = { 'CF-Connecting-IP': jar.ip, Cookie: jar.cookie };
    if (expected !== null) headers['X-Expected-Account'] = expected;
    const r = await SELF.fetch(`${ORIGIN}/api${path}`, { headers });
    const j = (await r.json()) as any;
    return { status: r.status, data: j.data, code: j.error?.details?.code };
  };
  // Alice and Bob are both web members of one group, so only the precondition tells their requests apart.
  async function shared() {
    const alice = await web(); const bob = await web(); const g = `tab-${next()}`;
    expect((await webCall(alice, alice, 'v2CreateGroup', {
      operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-01-01',
      participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }], creatorParticipantId: 'pA',
    })).status).toBe(200);
    const inv = await webCall(alice, alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
    expect((await webCall(bob, bob, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
    return { alice, bob, g };
  }
  const expenses = async (g: string) => (await one('SELECT COUNT(*) c FROM expenses WHERE group_id = ?', g)).c;

  it('Alice’s stale tab cannot write once the cookie is Bob’s, even though Bob is in the group', async () => {
    const { alice, bob, g } = await shared();
    const r = await webCall(alice, bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1') });
    expect(r).toMatchObject({ status: 412, code: 'ACCOUNT_CHANGED' });
    expect(await expenses(g)).toBe(0);
    // Bob's own tab, with the same cookie, writes normally.
    expect((await webCall(bob, bob, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e2') })).status).toBe(200);
  });

  it('a stale tab’s reads fail too, so Bob’s data never reaches Alice’s page', async () => {
    const { alice, bob, g } = await shared();
    expect(await webGet(bob, `/v1/groups/${g}/changes`, alice.uid)).toMatchObject({ status: 412, code: 'ACCOUNT_CHANGED' });
    expect(await webGet(bob, '/v1/me/groups', alice.uid)).toMatchObject({ status: 412, code: 'ACCOUNT_CHANGED' });
    expect((await webGet(bob, `/v1/groups/${g}/changes`, bob.uid)).status).toBe(200);
  });

  it('the web must name its account; a request without it is refused before anything runs', async () => {
    const { alice, g } = await shared();
    expect(await webCall(alice, alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1') }, null)).toMatchObject({ status: 412, code: 'ACCOUNT_CHANGED' });
    expect(await webGet(alice, '/v1/me', null)).toMatchObject({ status: 412, code: 'ACCOUNT_CHANGED' });
    expect(await expenses(g)).toBe(0);
  });

  it('web account actions outside groups check it as well', async () => {
    const { alice, bob } = await shared();
    for (const path of ['/v1/auth/recovery-code', '/v1/auth/link']) {
      const r = await SELF.fetch(`${ORIGIN}/api${path}`, { method: 'POST', headers: { 'CF-Connecting-IP': alice.ip, Cookie: bob.cookie, Origin: ORIGIN, 'Content-Type': 'application/json', 'X-TrekCents-CSRF': bob.csrf, 'X-Expected-Account': alice.uid }, body: JSON.stringify({ code: '12345678' }) });
      expect(r.status).toBe(412);
    }
    expect(await one('SELECT COUNT(*) c FROM recovery_codes WHERE uid = ?', bob.uid)).toMatchObject({ c: 0 });
  });

  it('a phone’s queued write names the account that made it; a mismatch is refused and nothing is written', async () => {
    const { alice, g, bob } = await trip();
    const send = (expected?: string) => SELF.fetch(`https://api.test/v1/call/v2CreateExpense`, {
      method: 'POST', headers: { Authorization: `Bearer ${bob.token}`, 'CF-Connecting-IP': bob.ip, ...(expected ? { 'X-Expected-Account': expected } : {}) },
      body: JSON.stringify({ operationId: op(), groupId: g, expense: exp(`e-${next()}`) }),
    });
    const r = await send(alice.uid);
    expect(r.status).toBe(412);
    expect(((await r.json()) as any).error.details.code).toBe('ACCOUNT_CHANGED');
    expect(await expenses(g)).toBe(0);
    expect((await send(bob.uid)).status).toBe(200);
    // Phones from before this change send nothing; their bearer token is still the only authority.
    expect((await send()).status).toBe(200);
  });
});
