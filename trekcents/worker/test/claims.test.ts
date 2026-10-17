// Claim trust: owner proposals/unlink (v2SetLink), bound invites, and per-group claim approval.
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
let gid = 0;
async function trip() {
  const alice = await user(); const g = `claim-${next()}-${++gid}`;
  const r = await call(alice, 'v2CreateGroup', {
    operationId: op(), groupId: g, name: 'Goa', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }],
    creatorParticipantId: 'pA',
  });
  expect(r.status).toBe(200);
  return { alice, g };
}
async function invite(by: User, g: string, extra: object = {}) {
  const r = await call(by, 'v2CreateInvite', { groupId: g, ...extra });
  expect(r.status).toBe(200);
  return r.data as { inviteId: string; token: string; participantId?: string };
}
async function join(alice: User, g: string) {
  const u = await user();
  expect((await call(u, 'v2RedeemInvite', { token: (await invite(alice, g)).token })).status).toBe(200);
  return u;
}
const row = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).first<any>());
const claimedBy = async (g: string, p: string) => (await row('SELECT claimed_by_uid c FROM participants WHERE group_id = ? AND participant_id = ?', g, p)).c;
const linked = async (g: string, u: User) => (await row('SELECT linked_participant_id l, pending_participant_id p FROM access WHERE group_id = ? AND uid = ?', g, u.uid));

// The owner proposes and the member accepts (identity isolation item 3).
async function assign(alice: User, g: string, u: User, pid: string) {
  await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: u.uid, participantId: pid });
  return call(u, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: pid });
}

describe('v2SetLink (owner proposes / unlinks)', () => {
  it('proposes a person, the member accepts, then the owner unlinks them; each step is audited', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'pB' })).status).toBe(200);
    expect(await claimedBy(g, 'pB')).toBeNull();
    expect(await linked(g, bob)).toEqual({ l: null, p: 'pB' });
    expect((await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' })).status).toBe(200);
    expect(await claimedBy(g, 'pB')).toBe(bob.uid);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: null })).status).toBe(200);
    expect(await claimedBy(g, 'pB')).toBeNull();
    expect((await linked(g, bob)).l).toBeNull();
    const audits = (await env.DB.prepare("SELECT type, actor_uid FROM audit WHERE group_id = ? AND subject_id = ? AND type IN ('LINK_PROPOSED', 'LINK_ACCEPTED', 'ACCESS_LINKED') ORDER BY rowid").bind(g, bob.uid).all<any>()).results;
    expect(audits).toEqual([{ type: 'LINK_PROPOSED', actor_uid: alice.uid }, { type: 'LINK_ACCEPTED', actor_uid: bob.uid }, { type: 'ACCESS_LINKED', actor_uid: alice.uid }]);
  });

  it('refuses a person another live member holds; unlink first, then it works', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g); const carol = await join(alice, g);
    await assign(alice, g, bob, 'pB');
    const r = await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: carol.uid, participantId: 'pB' });
    expect(r.code).toBe('PARTICIPANT_CLAIMED');
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: null });
    expect((await assign(alice, g, carol, 'pB')).status).toBe(200);
    expect(await claimedBy(g, 'pB')).toBe(carol.uid);
  });

  it('moving a member to another person frees the old one', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    await assign(alice, g, bob, 'pB');
    await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'pC' });
    expect(await claimedBy(g, 'pB')).toBe(bob.uid); // only proposed so far
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' });
    expect(await claimedBy(g, 'pB')).toBeNull();
    expect(await claimedBy(g, 'pC')).toBe(bob.uid);
  });

  it('is owner-only, rejects non-members, unknown people and removed members', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g); const carol = await join(alice, g);
    expect((await call(bob, 'v2SetLink', { operationId: op(), groupId: g, targetUid: carol.uid, participantId: 'pC' })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: (await user()).uid, participantId: 'pC' })).status).toBe(404);
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'nobody' })).status).toBe(404);
    await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: carol.uid });
    expect((await call(alice, 'v2SetLink', { operationId: op(), groupId: g, targetUid: carol.uid, participantId: 'pC' })).status).toBe(404);
    expect(await claimedBy(g, 'pC')).toBeNull();
  });

  it('replaying an operationId returns the stored result without a second change', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    const body = { operationId: op(), groupId: g, targetUid: bob.uid, participantId: 'pB' };
    const a = await call(alice, 'v2SetLink', body); const b = await call(alice, 'v2SetLink', body);
    expect(b.data).toEqual(a.data);
    expect((await row("SELECT COUNT(*) c FROM audit WHERE group_id = ? AND type = 'LINK_PROPOSED' AND subject_id = ?", g, bob.uid)).c).toBe(1);
  });
});

describe('bound invites', () => {
  it('links the joiner to the person atomically, forces one use, and previews the name; no approval needed', async () => {
    const { alice, g } = await trip();
    const inv = await invite(alice, g, { participantId: 'pB', maxUses: 5 });
    expect((await row('SELECT max_uses m FROM invites WHERE invite_id = ?', inv.inviteId)).m).toBe(1);
    const bob = await user();
    expect((await call(bob, 'v2PreviewInvite', { token: inv.token })).data.participantName).toBe('Bala');
    const r = await call(bob, 'v2RedeemInvite', { token: inv.token });
    expect(r.data).toEqual({ groupId: g, role: 'editor', alreadyMember: false, linkedParticipantId: 'pB' });
    expect(await linked(g, bob)).toEqual({ l: 'pB', p: null });
    expect(await claimedBy(g, 'pB')).toBe(bob.uid);
    // The change feed carries the new claim.
    const feed = await SELF.fetch(`https://api.test/v1/groups/${g}/changes?since=0`, { headers: { Authorization: `Bearer ${alice.token}`, 'CF-Connecting-IP': alice.ip } });
    const items = ((await feed.json()) as any).data.items as any[];
    expect(items.find((i) => i.entityType === 'participant' && i.doc.participantId === 'pB').doc.claimedByUid).toBe(bob.uid);
    // The single use is gone.
    expect((await call(await user(), 'v2RedeemInvite', { token: inv.token })).code).toBe('INVITE_INVALID');
  });

  it('a newer personal link for the same person revokes the older unused one', async () => {
    const { alice, g } = await trip();
    const oldInv = await invite(alice, g, { participantId: 'pB' });
    const other = await invite(alice, g, { participantId: 'pC' });
    const newInv = await invite(alice, g, { participantId: 'pB' });
    expect((await call(await user(), 'v2RedeemInvite', { token: oldInv.token })).code).toBe('INVITE_INVALID');
    expect((await call(await user(), 'v2RedeemInvite', { token: newInv.token })).status).toBe(200);
    expect((await call(await user(), 'v2RedeemInvite', { token: other.token })).status).toBe(200);
  });

  it('only owners may bind; unknown, inactive or taken people are refused at creation', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    expect((await call(bob, 'v2CreateInvite', { groupId: g, participantId: 'pC' })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(alice, 'v2CreateInvite', { groupId: g, participantId: 'nobody' })).status).toBe(404);
    expect((await call(alice, 'v2CreateInvite', { groupId: g, participantId: 'pA' })).code).toBe('PARTICIPANT_CLAIMED');
  });

  it('a person claimed after the invite was made fails the join and keeps the use', async () => {
    const { alice, g } = await trip();
    const inv = await invite(alice, g, { participantId: 'pB' });
    const carol = await join(alice, g);
    await assign(alice, g, carol, 'pB');
    const bob = await user();
    expect((await call(bob, 'v2RedeemInvite', { token: inv.token })).code).toBe('PARTICIPANT_CLAIMED');
    expect((await row('SELECT uses u FROM invites WHERE invite_id = ?', inv.inviteId)).u).toBe(0);
    expect(await row('SELECT 1 x FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).toBeNull();
    // Once Carol lets go, the same link works.
    await call(carol, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: null });
    expect((await call(bob, 'v2RedeemInvite', { token: inv.token })).status).toBe(200);
  });

  it('is dead when its inviter is removed, like any invite', async () => {
    const { alice, g } = await trip();
    const inv = await invite(alice, g, { participantId: 'pB' });
    await env.DB.prepare('UPDATE access SET revoked_at = 1, revision = revision + 1 WHERE group_id = ? AND uid = ?').bind(g, alice.uid).run();
    expect((await call(await user(), 'v2RedeemInvite', { token: inv.token })).code).toBe('INVITE_INVALID');
    expect(await claimedBy(g, 'pB')).toBeNull();
  });

  it('listing shows who an invite is for; unbound invites are unchanged', async () => {
    const { alice, g } = await trip();
    await invite(alice, g); await invite(alice, g, { participantId: 'pC' });
    const list = (await call(alice, 'v2ListInvites', { groupId: g })).data as any[];
    expect(list.map((i) => i.participantName).sort((a, b) => String(a).localeCompare(String(b)))).toEqual(['Chitra', null]);
    const unbound = await user();
    const t = await invite(alice, g);
    expect((await call(unbound, 'v2RedeemInvite', { token: t.token })).data).toEqual({ groupId: g, role: 'editor', alreadyMember: false });
    expect(await linked(g, unbound)).toEqual({ l: null, p: null });
    expect((await call(unbound, 'v2PreviewInvite', { token: t.token })).data.participantName).toBeUndefined();
  });
});

describe('claim approval', () => {
  it('on: a member claim waits as pending, the owner approves it', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    expect((await call(alice, 'v2SetClaimApproval', { groupId: g, enabled: true })).data).toEqual({ claimApproval: true });
    const r = await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' });
    expect(r.data.doc.pendingParticipantId).toBe('pB');
    expect(await linked(g, bob)).toEqual({ l: null, p: 'pB' });
    expect(await claimedBy(g, 'pB')).toBeNull();
    const members = (await call(alice, 'v2ListMembers', { groupId: g })).data;
    expect(members.claimApproval).toBe(true);
    expect(members.members.find((m: any) => m.uid === bob.uid).pendingParticipantId).toBe('pB');
    expect((await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: bob.uid, approve: true })).status).toBe(200);
    expect(await linked(g, bob)).toEqual({ l: 'pB', p: null });
    expect(await claimedBy(g, 'pB')).toBe(bob.uid);
  });

  it('rejecting clears the request and links nothing; resolving with nothing pending fails', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    await call(alice, 'v2SetClaimApproval', { groupId: g, enabled: true });
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' });
    expect((await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: bob.uid, approve: false })).status).toBe(200);
    expect(await linked(g, bob)).toEqual({ l: null, p: null });
    expect((await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: bob.uid, approve: true })).status).toBe(412);
  });

  it('approval fails if someone else took the person meanwhile; the request stays', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g); const carol = await join(alice, g);
    await call(alice, 'v2SetClaimApproval', { groupId: g, enabled: true });
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' });
    await assign(alice, g, carol, 'pB');
    expect((await call(alice, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: bob.uid, approve: true })).code).toBe('PARTICIPANT_CLAIMED');
    expect((await linked(g, bob)).p).toBe('pB');
  });

  it('a pending claim on a person already held is refused up front; owner claims and unlinking stay immediate', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    await call(alice, 'v2SetClaimApproval', { groupId: g, enabled: true });
    expect((await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pA' })).code).toBe('PARTICIPANT_CLAIMED');
    await call(alice, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pC' });
    expect(await claimedBy(g, 'pC')).toBe(alice.uid);
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' });
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: null });
    expect(await linked(g, bob)).toEqual({ l: null, p: null });
  });

  it('owner-only commands refuse members, and replays do not repeat', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    expect((await call(bob, 'v2SetClaimApproval', { groupId: g, enabled: true })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(bob, 'v2ListMembers', { groupId: g })).data.members.map((m: { uid: string }) => m.uid)).toEqual([bob.uid]);
    expect((await call(bob, 'v2ResolveClaim', { operationId: op(), groupId: g, targetUid: bob.uid, approve: true })).code).toBe('ROLE_FORBIDDEN');
    await call(alice, 'v2SetClaimApproval', { groupId: g, enabled: true });
    await call(bob, 'v2LinkSelf', { operationId: op(), groupId: g, participantId: 'pB' });
    const body = { operationId: op(), groupId: g, targetUid: bob.uid, approve: true };
    const a = await call(alice, 'v2ResolveClaim', body); const b = await call(alice, 'v2ResolveClaim', body);
    expect(b.data).toEqual(a.data);
    expect((await row("SELECT COUNT(*) c FROM audit WHERE group_id = ? AND type = 'CLAIM_APPROVED'", g)).c).toBe(1);
  });
});
