// C2: groups, participants, invites, access (ports of tests/emulator/groups.test.ts: TC-GRP-001..003,
// AT-006/007/008/025/043). Every call goes through the real router with a real device token.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { addParticipant } from '../src/groups';
import { redeemInvite } from '../src/invites';
import { raceBeforeWrite } from './race';

let n = Math.floor(Math.random() * 1e7); // storage is shared across test files, so ids start at a random offset
const next = () => ++n;
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(next() >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
interface Res { status: number; data?: any; code?: string; details?: any }
async function call(u: User | null, name: string, body: unknown): Promise<Res> {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, {
    method: 'POST',
    headers: { ...(u ? { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip } : {}) },
    body: JSON.stringify(body),
  });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code, details: j.error?.details };
}
const op = () => `op-${next()}`;
let gid = 0;
const START = '2026-11-01';
const baseGroup = (id: string) => ({
  operationId: op(), groupId: id, name: '  Goa Weekend ', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata',
  accountingStartDate: START,
  participants: [{ participantId: 'pA', displayName: 'Asha' }, { participantId: 'pB', displayName: 'Bala' }, { participantId: 'pC', displayName: 'Chitra' }],
  creatorParticipantId: 'pA',
});
async function trip() {
  const alice = await user(); const g = `trip-${++gid}`;
  const r = await call(alice, 'v2CreateGroup', baseGroup(g));
  expect(r.status).toBe(200);
  return { alice, g };
}
const rows = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;
const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}`;
async function invite(by: User, g: string, extra: object = {}) {
  const r = await call(by, 'v2CreateInvite', { groupId: g, ...extra });
  expect(r.status).toBe(200);
  return r.data as { inviteId: string; token: string; role: string; expiresAt: number };
}
async function join(alice: User, g: string, role: 'editor' | 'viewer' = 'editor') {
  const bob = await user();
  const inv = await invite(alice, g, { role });
  expect((await call(bob, 'v2RedeemInvite', { token: inv.token })).data).toEqual({ groupId: g, role, alreadyMember: false });
  return bob;
}

describe('createGroup (TC-GRP-001)', () => {
  it('creator is owner linked to their participant; names trimmed; ISO exponent stored', async () => {
    const { alice, g } = await trip();
    const [grp] = await rows('SELECT * FROM groups WHERE group_id = ?', g);
    expect(grp).toMatchObject({ name: 'Goa Weekend', currency_exponent: 2, created_by: alice.uid, revision: 1, next_seq: 5 });
    const [acc] = await rows('SELECT * FROM access WHERE group_id = ? AND uid = ?', g, alice.uid);
    expect(acc).toMatchObject({ role: 'owner', linked_participant_id: 'pA' });
    const ps = await rows('SELECT * FROM participants WHERE group_id = ? ORDER BY participant_id', g);
    expect(ps.map((p) => p.claimed_by_uid)).toEqual([alice.uid, null, null]);
    expect(ps.every((p) => p.joining_policy === 'PROSPECTIVE' && p.effective_from === START)).toBe(true);
    expect((await rows('SELECT seq, entity_type FROM changes WHERE group_id = ? ORDER BY seq', g)).map((c) => c.seq)).toEqual([1, 2, 3, 4]);
    expect((await rows('SELECT type FROM audit WHERE group_id = ?', g)).map((a) => a.type)).toEqual(['GROUP_CREATED']);
  });

  it('replay returns the identical result and writes once; a different body is OPERATION_REUSED', async () => {
    const alice = await user(); const body = baseGroup('replay-1');
    const first = await call(alice, 'v2CreateGroup', body);
    const again = await call(alice, 'v2CreateGroup', body);
    expect(again.data).toEqual(first.data);
    expect(await rows('SELECT 1 FROM audit WHERE group_id = ?', 'replay-1')).toHaveLength(1);
    const other = await call(alice, 'v2CreateGroup', { ...body, name: 'Different' });
    expect(other.status).toBe(409); expect(other.code).toBe('OPERATION_REUSED');
  });

  it('a taken group id looks like any inaccessible group', async () => {
    const { g } = await trip(); const mallory = await user();
    const r = await call(mallory, 'v2CreateGroup', baseGroup(g));
    expect(r.status).toBe(403); expect(r.code).toBe('ACCESS_DENIED');
  });

  it('invalid bodies are INVALID_ARGUMENT; creating is rate limited at 20 a day', async () => {
    const alice = await user();
    expect((await call(alice, 'v2CreateGroup', { ...baseGroup('x1'), groupCurrencyCode: 'ZZZ' })).code).toBe('INVALID_ARGUMENT');
    expect((await call(alice, 'v2CreateGroup', { ...baseGroup('x2'), extra: 1 })).code).toBe('INVALID_ARGUMENT');
    for (let i = 0; i < 20; i++) await call(alice, 'v2CreateGroup', baseGroup(`rl-${next()}`));
    expect((await call(alice, 'v2CreateGroup', baseGroup(`rl-${next()}`))).code).toBe('RATE_LIMITED');
  });
});

describe('participants (TC-GRP-002, AT-006/007/008)', () => {
  it('bob joins as editor and adds D on Day 4; the join is stamped, audited and in the change feed', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    const r = await call(bob, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pD', displayName: 'Dev', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) });
    expect(r.data).toMatchObject({ revision: 1, doc: { participantId: 'pD', effectiveFromDate: day(4), joiningPolicy: 'PROSPECTIVE', isActive: true, addedByUid: bob.uid } });
    const seqs = await rows('SELECT seq, entity_id FROM changes WHERE group_id = ? ORDER BY seq', g);
    expect(seqs.at(-1)).toMatchObject({ seq: 5, entity_id: 'pD' });
    expect((await rows('SELECT next_seq FROM groups WHERE group_id = ?', g))[0].next_seq).toBe(6);
  });

  it('a retried addParticipant writes once and returns the same result', async () => {
    const { alice, g } = await trip();
    const body = { operationId: op(), groupId: g, participantId: 'pD', displayName: 'Dev', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) };
    const a = await call(alice, 'v2AddParticipant', body); const b = await call(alice, 'v2AddParticipant', body);
    expect(b.data).toEqual(a.data);
    expect(await rows('SELECT 1 FROM participants WHERE group_id = ?', g)).toHaveLength(4);
    const dup = await call(alice, 'v2AddParticipant', { ...body, operationId: op() });
    expect(dup.code).toBe('INVALID_ARGUMENT');
  });

  it('AT-007: join dates before the trip starts are refused; retroactive joins start at the trip start', async () => {
    const { alice, g } = await trip();
    const add = (extra: object) => call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: `p${next()}`, displayName: 'X', ...extra });
    expect((await add({ joiningPolicy: 'PROSPECTIVE', effectiveFromDate: '2026-10-30' })).code).toBe('INVALID_ARGUMENT');
    expect((await add({ joiningPolicy: 'RETROACTIVE', effectiveFromDate: day(5) })).data.doc.effectiveFromDate).toBe(START);
  });

  it('AT-006/008: share-earlier-costs moves the join date earlier; rename is audited; stale revision is CONFLICT with the server doc', async () => {
    const { alice, g } = await trip();
    await call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pD', displayName: 'Dev', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) });
    const up = await call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pD', expectedRevision: 1, joiningPolicy: 'RETROACTIVE', displayName: 'Devi' });
    expect(up.data).toMatchObject({ revision: 2, doc: { displayName: 'Devi', joiningPolicy: 'RETROACTIVE', effectiveFromDate: START } });
    const stale = await call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pD', expectedRevision: 1, displayName: 'Z' });
    expect(stale.status).toBe(409); expect(stale.code).toBe('CONFLICT');
    expect(stale.details.server).toMatchObject({ revision: 2, doc: { displayName: 'Devi' } });
    const types = (await rows('SELECT type FROM audit WHERE group_id = ? ORDER BY id', g)).map((a) => a.type);
    expect(types).toEqual(['GROUP_CREATED', 'PARTICIPANT_ADDED', 'PARTICIPANT_RENAMED', 'PARTICIPANT_JOIN_CHANGED']);
  });

  it('AT-007: moving a join date after an expense the person paid is PAYER_BEFORE_JOIN with that date', async () => {
    const { alice, g } = await trip();
    await call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pD', displayName: 'Dev', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(2) });
    const exp = (id: string, date: string, deleted: number | null) => env.DB.prepare(
      `INSERT INTO expenses (group_id, expense_id, payer_participant_id, expense_date, deleted_at, doc_json, revision, created_at, created_by, updated_at, updated_by)
       VALUES (?, ?, 'pD', ?, ?, '{}', 1, 1, 'u', 1, 'u')`).bind(g, id, date, deleted).run();
    await exp('e1', day(2), 5); // deleted: does not block
    await exp('e2', day(3), null);
    const r = await call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pD', expectedRevision: 1, effectiveFromDate: day(5) });
    expect(r.status).toBe(412); expect(r.code).toBe('PAYER_BEFORE_JOIN'); expect(r.details.date).toBe(day(3));
    const ok = await call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pD', expectedRevision: 1, effectiveFromDate: day(3) });
    expect(ok.status).toBe(200);
  });

  it('viewer cannot add people; inviting does not create a participant; the participant quota holds', async () => {
    const { alice, g } = await trip(); const viewer = await join(alice, g, 'viewer');
    const r = await call(viewer, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pZ', displayName: 'Z', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) });
    expect(r.code).toBe('ROLE_FORBIDDEN');
    expect(await rows('SELECT 1 FROM participants WHERE group_id = ?', g)).toHaveLength(3);
    for (let i = 4; i <= 50; i++) {
      await env.DB.prepare(`INSERT INTO participants (group_id, participant_id, display_name, effective_from, joining_policy, is_active, added_at, added_by, revision, updated_at, updated_by)
        VALUES (?, ?, 'x', ?, 'PROSPECTIVE', 1, 1, 'u', 1, 1, 'u')`).bind(g, `q${i}`, START).run();
    }
    const full = await call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pLast', displayName: 'L', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) });
    expect(full.status).toBe(429); expect(full.code).toBe('LIMIT_REACHED');
  });

  it('two concurrent adds of different people both land, with distinct change seqs', async () => {
    const { alice, g } = await trip();
    const add = (id: string) => call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: id, displayName: id, joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) });
    const rs = await Promise.all([add('pX'), add('pY'), add('pW')]);
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    const seqs = (await rows('SELECT seq FROM changes WHERE group_id = ? ORDER BY seq', g)).map((c) => c.seq);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect((await rows('SELECT next_seq FROM groups WHERE group_id = ?', g))[0].next_seq).toBe(8);
  });
});

describe('invites (spec 3.4, AT-023)', () => {
  it('token is 128-bit base64url and only its hash is stored', async () => {
    const { alice, g } = await trip(); const inv = await invite(alice, g);
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const [row] = await rows('SELECT * FROM invites WHERE invite_id = ?', inv.inviteId);
    expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(inv.token);
  });

  it('guessed, expired, revoked and used-up tokens all give INVITE_INVALID and no access', async () => {
    const { alice, g } = await trip();
    const eve = await user();
    const bad = await call(eve, 'v2RedeemInvite', { token: 'A'.repeat(22) });
    expect(bad.status).toBe(404); expect(bad.code).toBe('INVITE_INVALID');
    const expired = await invite(alice, g);
    await env.DB.prepare('UPDATE invites SET expires_at = 1 WHERE invite_id = ?').bind(expired.inviteId).run();
    const revoked = await invite(alice, g);
    await call(alice, 'v2RevokeInvite', { groupId: g, inviteId: revoked.inviteId });
    const once = await invite(alice, g, { maxUses: 1 });
    await call(await user(), 'v2RedeemInvite', { token: once.token });
    for (const t of [expired.token, revoked.token, once.token]) {
      expect((await call(eve, 'v2RedeemInvite', { token: t })).code).toBe('INVITE_INVALID');
    }
    expect(await rows('SELECT 1 FROM access WHERE group_id = ? AND uid = ?', g, eve.uid)).toHaveLength(0);
  });

  it('unauthenticated and malformed redeems are refused', async () => {
    expect((await call(null, 'v2RedeemInvite', { token: 'A'.repeat(22) })).code).toBe('AUTH_REQUIRED');
    expect((await call(await user(), 'v2RedeemInvite', { token: 'short' })).code).toBe('INVALID_ARGUMENT');
  });

  it('redeeming twice is idempotent and uses one slot', async () => {
    const { alice, g } = await trip(); const bob = await user(); const inv = await invite(alice, g);
    await call(bob, 'v2RedeemInvite', { token: inv.token });
    expect((await call(bob, 'v2RedeemInvite', { token: inv.token })).data).toEqual({ groupId: g, role: 'editor', alreadyMember: true });
    expect((await rows('SELECT uses FROM invites WHERE invite_id = ?', inv.inviteId))[0].uses).toBe(1);
  });

  it('a last slot raced by two people goes to exactly one', async () => {
    const { alice, g } = await trip(); const inv = await invite(alice, g, { maxUses: 1 });
    const rs = await Promise.all([call(await user(), 'v2RedeemInvite', { token: inv.token }), call(await user(), 'v2RedeemInvite', { token: inv.token })]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 404]);
  });

  it('a revoke that commits between the redeem checks and its write still wins', async () => {
    const { alice, g } = await trip(); const bob = await user(); const inv = await invite(alice, g);
    const raced = raceBeforeWrite(env, () => call(alice, 'v2RevokeInvite', { groupId: g, inviteId: inv.inviteId }));
    await expect(redeemInvite(raced, bob.uid, { token: inv.token }, Date.now())).rejects.toMatchObject({ code: 'INVITE_INVALID' });
    expect(await rows('SELECT 1 FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).toHaveLength(0);
  });

  it('editors invite within limits, never as owner; viewers cannot invite', async () => {
    const { alice, g } = await trip(); const ed = await join(alice, g); const viewer = await join(alice, g, 'viewer');
    expect((await call(ed, 'v2CreateInvite', { groupId: g, maxUses: 11 })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(ed, 'v2CreateInvite', { groupId: g, ttlHours: 24 * 8 })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(ed, 'v2CreateInvite', { groupId: g, role: 'owner' })).code).toBe('INVALID_ARGUMENT');
    expect((await call(viewer, 'v2CreateInvite', { groupId: g })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(ed, 'v2CreateInvite', { groupId: g, maxUses: 10, ttlHours: 24 * 7 })).status).toBe(200);
  });

  it("editors revoke only their own invites; a removed editor's invites stop working", async () => {
    const { alice, g } = await trip(); const ed = await join(alice, g);
    const mine = await invite(ed, g); const owners = await invite(alice, g);
    expect((await call(ed, 'v2RevokeInvite', { groupId: g, inviteId: owners.inviteId })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(ed, 'v2RevokeInvite', { groupId: g, inviteId: 'nope' })).code).toBe('INVALID_ARGUMENT');
    const again = await invite(ed, g);
    expect((await call(alice, 'v2RevokeInvite', { groupId: g, inviteId: mine.inviteId })).status).toBe(200);
    expect((await call(alice, 'v2RevokeInvite', { groupId: g, inviteId: mine.inviteId })).status).toBe(200);
    await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: ed.uid });
    expect((await call(await user(), 'v2RedeemInvite', { token: again.token })).code).toBe('INVITE_INVALID');
  });

  it('lists invites: owners see all, editors only theirs, viewers none, never a token', async () => {
    const { alice, g } = await trip(); const ed = await join(alice, g); const viewer = await join(alice, g, 'viewer');
    const mine = await invite(ed, g); const owners = await invite(alice, g);
    await call(alice, 'v2RevokeInvite', { groupId: g, inviteId: owners.inviteId });
    const all = await call(alice, 'v2ListInvites', { groupId: g });
    expect(all.data.map((i: any) => i.inviteId)).toEqual(expect.arrayContaining([mine.inviteId, owners.inviteId]));
    expect(all.data.find((i: any) => i.inviteId === owners.inviteId)).toMatchObject({ mine: true, revokedAt: expect.any(Number) });
    expect(JSON.stringify(all.data)).not.toMatch(/token/i);
    const own = await call(ed, 'v2ListInvites', { groupId: g });
    expect(own.data.map((i: any) => i.inviteId)).toContain(mine.inviteId);
    expect(own.data.map((i: any) => i.inviteId)).not.toContain(owners.inviteId);
    expect(own.data.every((i: any) => i.mine)).toBe(true);
    expect((await call(viewer, 'v2ListInvites', { groupId: g })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(await user(), 'v2ListInvites', { groupId: g })).status).not.toBe(200);
  });

  it('an invite id from another group cannot be revoked through this one', async () => {
    const a = await trip(); const b = await trip();
    const inv = await invite(b.alice, b.g);
    expect((await call(a.alice, 'v2RevokeInvite', { groupId: a.g, inviteId: inv.inviteId })).code).toBe('INVALID_ARGUMENT');
  });

  it('AT-025: a removed member rejoins only on a newer owner invite, never an old or editor invite', async () => {
    const { alice, g } = await trip(); const ed = await join(alice, g);
    const old = await invite(alice, g);
    const edInvite = await invite(ed, g);
    await new Promise((r) => setTimeout(r, 5));
    const bob = await user(); await call(bob, 'v2RedeemInvite', { token: old.token });
    await new Promise((r) => setTimeout(r, 5));
    const rev = await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid });
    expect(rev.data.doc.revokedAt).toBeTypeOf('number');
    expect((await call(bob, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pQ', displayName: 'Q', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) })).code).toBe('ACCESS_REVOKED');
    expect((await call(bob, 'v2RedeemInvite', { token: old.token })).code).toBe('ACCESS_REVOKED');
    expect((await call(bob, 'v2RedeemInvite', { token: edInvite.token })).code).toBe('ACCESS_REVOKED');
    await new Promise((r) => setTimeout(r, 5));
    const fresh = await invite(alice, g, { role: 'viewer' });
    expect((await call(bob, 'v2RedeemInvite', { token: fresh.token })).data).toEqual({ groupId: g, role: 'viewer', alreadyMember: false });
    const [acc] = await rows('SELECT * FROM access WHERE group_id = ? AND uid = ?', g, bob.uid);
    expect(acc).toMatchObject({ role: 'viewer', revoked_at: null, revision: 3 });
  });

  it('owner cannot be revoked; editors cannot revoke; revoking twice is a no-op success; strangers are not members', async () => {
    const { alice, g } = await trip(); const ed = await join(alice, g); const bob = await join(alice, g);
    expect((await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: alice.uid })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(ed, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: 'stranger' })).code).toBe('INVALID_ARGUMENT');
    const first = await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid });
    const second = await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid });
    expect(second.data.revision).toBe(first.data.revision);
    expect((await rows('SELECT 1 FROM audit WHERE group_id = ? AND type = ?', g, 'MEMBER_REMOVED'))).toHaveLength(1);
  });

  it('the 11th join in an hour is RATE_LIMITED, and per-IP joins are limited too', async () => {
    const { alice, g } = await trip(); const bob = await user();
    const inv = await invite(alice, g, { maxUses: 50 });
    for (let i = 0; i < 10; i++) await call(bob, 'v2RedeemInvite', { token: 'B'.repeat(22) });
    const r = await call(bob, 'v2RedeemInvite', { token: inv.token });
    expect(r.status).toBe(429); expect(r.code).toBe('RATE_LIMITED');
    const shared = '7.7.7.7';
    let last = '';
    for (let i = 0; i < 31; i++) {
      const u = { ...(await user()), ip: shared };
      last = (await call(u, 'v2RedeemInvite', { token: 'C'.repeat(22) })).code!;
    }
    expect(last).toBe('RATE_LIMITED');
  });
});

describe('invite preview', () => {
  it('names the group, its people and the inviter without joining or using a slot', async () => {
    const { alice, g } = await trip(); const bob = await user(); const inv = await invite(alice, g, { maxUses: 1 });
    const r = await call(bob, 'v2PreviewInvite', { token: inv.token });
    expect(r.data).toEqual({ groupName: 'Goa Weekend', peopleCount: 3, invitedBy: 'Asha', role: 'editor', expiresAt: inv.expiresAt, alreadyMember: false });
    expect(await rows('SELECT 1 FROM access WHERE group_id = ? AND uid = ?', g, bob.uid)).toHaveLength(0);
    expect((await rows('SELECT uses FROM invites WHERE invite_id = ?', inv.inviteId))[0].uses).toBe(0);
    expect((await call(bob, 'v2RedeemInvite', { token: inv.token })).status).toBe(200);
  });

  it('an inviter with no linked person shows as unknown; a member sees alreadyMember', async () => {
    const { alice, g } = await trip(); const ed = await join(alice, g);
    const inv = await invite(ed, g);
    expect((await call(await user(), 'v2PreviewInvite', { token: inv.token })).data).toMatchObject({ invitedBy: null, alreadyMember: false });
    expect((await call(alice, 'v2PreviewInvite', { token: inv.token })).data).toMatchObject({ role: 'owner', alreadyMember: true });
  });

  it('fails with INVITE_INVALID wherever redeeming would', async () => {
    const { alice, g } = await trip(); const eve = await user();
    const expired = await invite(alice, g);
    await env.DB.prepare('UPDATE invites SET expires_at = 1 WHERE invite_id = ?').bind(expired.inviteId).run();
    const revoked = await invite(alice, g);
    await call(alice, 'v2RevokeInvite', { groupId: g, inviteId: revoked.inviteId });
    const once = await invite(alice, g, { maxUses: 1 });
    await call(await user(), 'v2RedeemInvite', { token: once.token });
    for (const t of ['D'.repeat(22), expired.token, revoked.token, once.token]) {
      expect((await call(eve, 'v2PreviewInvite', { token: t })).code).toBe('INVITE_INVALID');
    }
    expect((await call(null, 'v2PreviewInvite', { token: 'D'.repeat(22) })).code).toBe('AUTH_REQUIRED');
    expect((await call(eve, 'v2PreviewInvite', { token: 'short' })).code).toBe('INVALID_ARGUMENT');
  });

  it('is rate limited on its own budget, leaving joins untouched', async () => {
    const { alice, g } = await trip(); const bob = await user(); const inv = await invite(alice, g);
    for (let i = 0; i < 30; i++) await call(bob, 'v2PreviewInvite', { token: 'E'.repeat(22) });
    expect((await call(bob, 'v2PreviewInvite', { token: inv.token })).code).toBe('RATE_LIMITED');
    expect((await call(bob, 'v2RedeemInvite', { token: inv.token })).status).toBe(200);
  });
});

describe('AT-043: one legacy code, two claimants', () => {
  it('both get editor, nobody gets owner, both claims are audited', async () => {
    const { g } = await trip();
    await env.DB.prepare('INSERT INTO legacy_map (code, group_id) VALUES (?, ?)').bind('ABCD2345', g).run();
    const [u1, u2] = [await user(), await user()];
    for (const u of [u1, u2]) expect((await call(u, 'v2RedeemLegacyCode', { code: ' abcd2345 ', confirmed: true })).data).toEqual({ groupId: g, role: 'editor', alreadyMember: false });
    expect((await call(u1, 'v2RedeemLegacyCode', { code: 'ABCD2345', confirmed: true })).data.alreadyMember).toBe(true);
    expect((await rows('SELECT role FROM access WHERE group_id = ? AND role = ?', g, 'owner'))).toHaveLength(1);
    expect(await rows('SELECT 1 FROM audit WHERE group_id = ? AND type = ?', g, 'LEGACY_REDEEMED')).toHaveLength(2);
  });

  it('needs explicit confirmation; unknown or retired codes say nothing about the group', async () => {
    const { g } = await trip(); const u = await user();
    await env.DB.prepare('INSERT INTO legacy_map (code, group_id, revoked_at) VALUES (?, ?, 5)').bind('RETIRED1', g).run();
    expect((await call(u, 'v2RedeemLegacyCode', { code: 'RETIRED1' })).code).toBe('INVALID_ARGUMENT');
    expect((await call(u, 'v2RedeemLegacyCode', { code: 'RETIRED1', confirmed: true })).code).toBe('INVITE_INVALID');
    expect((await call(u, 'v2RedeemLegacyCode', { code: 'NOSUCH12', confirmed: true })).code).toBe('INVITE_INVALID');
  });

  it('a legacy code cannot undo an owner revocation', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    await env.DB.prepare('INSERT INTO legacy_map (code, group_id) VALUES (?, ?)').bind('LEGACY99', g).run();
    await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid });
    expect((await call(bob, 'v2RedeemLegacyCode', { code: 'LEGACY99', confirmed: true })).code).toBe('ACCESS_REVOKED');
  });
});

describe('access (AT-023/024)', () => {
  it('a removal that commits between a write\'s access check and its batch stops the write', async () => {
    const { alice, g } = await trip(); const bob = await join(alice, g);
    const raced = raceBeforeWrite(env, () => call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid }));
    const body = { operationId: op(), groupId: g, participantId: 'pD', displayName: 'Dev', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) };
    await expect(addParticipant(raced, bob.uid, body, Date.now())).rejects.toMatchObject({ code: 'ACCESS_REVOKED' });
    expect(await rows('SELECT 1 FROM participants WHERE group_id = ? AND participant_id = ?', g, 'pD')).toHaveLength(0);
  });

  it("an inviter's removal mid-redeem stops the join", async () => {
    const { alice, g } = await trip(); const ed = await join(alice, g); const inv = await invite(ed, g); const carl = await user();
    const raced = raceBeforeWrite(env, () => call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: ed.uid }));
    await expect(redeemInvite(raced, carl.uid, { token: inv.token }, Date.now())).rejects.toMatchObject({ code: 'INVITE_INVALID' });
    expect(await rows('SELECT 1 FROM access WHERE group_id = ? AND uid = ?', g, carl.uid)).toHaveLength(0);
  });

  it('strangers and unknown groups are denied alike; a viewer cannot write', async () => {
    const { alice, g } = await trip(); const viewer = await join(alice, g, 'viewer'); const eve = await user();
    const add = (u: User, group: string) => call(u, 'v2AddParticipant', { operationId: op(), groupId: group, participantId: 'pZ', displayName: 'Z', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) });
    expect((await add(eve, g)).code).toBe('ACCESS_DENIED');
    expect((await add(eve, 'no-such-group')).code).toBe('ACCESS_DENIED');
    expect((await add(viewer, g)).code).toBe('ROLE_FORBIDDEN');
  });
});
