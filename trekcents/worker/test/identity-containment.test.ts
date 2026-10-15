// Identity isolation phase 1 (docs/IDENTITY_ISOLATION_DESIGN.md, "Phase 1 checklist"): each describe proves one item.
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
    const dan = await join(alice, g);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: dan.uid, participantId: 'pB' })).status).toBe(200);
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
