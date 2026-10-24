// v2RenameGroup: owner-only, idempotent, audited, and the one push that names the group (old and new title).
import { env, SELF } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renameGroup } from '../src/membership';
import { serviceAccount } from './fcm';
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
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
}
const tok = (s: string) => `${s}-`.padEnd(40, 'x');
const one = async (sql: string, ...b: unknown[]) => await env.DB.prepare(sql).bind(...b).first<any>();

// Alice owns "Goa trip"; Bob is an editor, Vic a viewer, Gone was removed; Eve is a stranger.
async function fixture() {
  const alice = await user(); const bob = await user(); const vic = await user(); const gone = await user(); const eve = await user();
  const g = `rn-${next()}`;
  expect((await call(alice, 'v2CreateGroup', { operationId: `op-${next()}`, groupId: g, name: 'Goa trip', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: '2026-11-01', participants: [{ participantId: 'pA', displayName: 'A' }], creatorParticipantId: 'pA' })).status).toBe(200);
  for (const [u, role] of [[bob, 'editor'], [vic, 'viewer'], [gone, 'editor']] as const) {
    const inv = await call(alice, 'v2CreateInvite', { groupId: g, role });
    expect((await call(u, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
  }
  await env.DB.prepare('UPDATE access SET revoked_at = 1 WHERE group_id = ? AND uid = ?').bind(g, gone.uid).run();
  return { alice, bob, vic, gone, eve, g };
}
const groupRow = (g: string) => one('SELECT name, revision, next_seq FROM groups WHERE group_id = ?', g);

afterEach(() => vi.restoreAllMocks());

describe('v2RenameGroup', () => {
  it('the owner renames: name, revision, change feed entry and audit row (old and new name)', async () => {
    const f = await fixture();
    const before = await groupRow(f.g);
    const r = await call(f.alice, 'v2RenameGroup', { groupId: f.g, name: '  Goa 2026  ' });
    expect(r.status).toBe(200);
    expect(r.data).toEqual({ name: 'Goa 2026' });
    const after = await groupRow(f.g);
    expect(after).toMatchObject({ name: 'Goa 2026', revision: before.revision + 1 });
    expect(after.next_seq).toBe(before.next_seq + 1);
    expect(await one("SELECT 1 x FROM changes WHERE group_id = ? AND entity_type = 'group' AND entity_id = ? AND seq = ?", f.g, f.g, before.next_seq)).not.toBeNull();
    const audit = await one("SELECT actor_uid, before_json, after_json FROM audit WHERE group_id = ? AND type = 'GROUP_RENAMED'", f.g);
    expect(audit.actor_uid).toBe(f.alice.uid);
    expect(JSON.parse(audit.before_json)).toEqual({ name: 'Goa trip' });
    expect(JSON.parse(audit.after_json)).toEqual({ name: 'Goa 2026' });
  });

  it('only the owner: editor, viewer, removed member and stranger are refused and nothing changes', async () => {
    const f = await fixture();
    const before = await groupRow(f.g);
    for (const u of [f.bob, f.vic, f.gone, f.eve]) {
      const r = await call(u, 'v2RenameGroup', { groupId: f.g, name: 'Hijacked' });
      expect([r.status, ['ROLE_FORBIDDEN', 'ACCESS_DENIED', 'ACCESS_REVOKED']].flat().includes(r.code)).toBe(true);
      expect(r.status).toBe(403);
    }
    expect(await groupRow(f.g)).toEqual(before);
  });

  it('rejects empty, whitespace-only, too long and unknown-field requests', async () => {
    const f = await fixture();
    const before = await groupRow(f.g);
    for (const body of [{ name: '' }, { name: '   ' }, { name: 'x'.repeat(61) }, { name: 5 }, {}, { name: 'ok', extra: 1 }]) {
      expect((await call(f.alice, 'v2RenameGroup', { groupId: f.g, ...body })).status).toBe(400);
    }
    expect((await call(f.alice, 'v2RenameGroup', { groupId: f.g, name: 'y'.repeat(60) })).status).toBe(200);
    expect(await groupRow(f.g)).not.toEqual(before);
  });

  it('the same name (after trimming) is a successful no-op: no revision, audit row or push', async () => {
    const f = await fixture();
    await call(f.bob, 'v2RegisterPushToken', { token: tok(`same${next()}`) });
    const before = await groupRow(f.g);
    const spy = vi.spyOn(globalThis, 'fetch');
    const e = { ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() };
    expect(await renameGroup(e, f.alice.uid, { groupId: f.g, name: ' Goa trip ' }, Date.now())).toEqual({ name: 'Goa trip' });
    expect(await groupRow(f.g)).toEqual(before);
    expect((await one("SELECT COUNT(*) c FROM audit WHERE group_id = ? AND type = 'GROUP_RENAMED'", f.g)).c).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('pushes old and new names to every other live member, not the sender or a removed member', async () => {
    const f = await fixture();
    const [tb, tv, ta, tg] = [tok(`b${next()}`), tok(`v${next()}`), tok(`a${next()}`), tok(`g${next()}`)];
    await call(f.bob, 'v2RegisterPushToken', { token: tb });
    await call(f.vic, 'v2RegisterPushToken', { token: tv });
    await call(f.alice, 'v2RegisterPushToken', { token: ta });
    await call(f.gone, 'v2RegisterPushToken', { token: tg });
    const sent: any[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
      sent.push(JSON.parse(String(init?.body)).message);
      return Response.json({ name: 'ok' });
    });
    const e = { ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() };
    const tasks: Promise<unknown>[] = [];
    await renameGroup(e, f.alice.uid, { groupId: f.g, name: 'Goa 2026' }, Date.now(), '', '', (p) => tasks.push(p));
    expect(sent).toHaveLength(0); // deferred, never delays the response
    await Promise.all(tasks);
    expect(sent.map((m) => m.token).sort()).toEqual([tb, tv].sort());
    for (const m of sent) {
      expect(m.notification.body).toBe('"Goa trip" is now "Goa 2026"');
      expect(m.data).toEqual({ kind: 'renamed', ref: expect.any(String) });
    }
    expect(JSON.stringify(sent)).not.toContain(f.g);
  });

  it('long names are truncated in the push body and a push failure never fails the rename', async () => {
    const f = await fixture();
    await call(f.bob, 'v2RegisterPushToken', { token: tok(`long${next()}`) });
    const sent: any[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes('oauth2')) return Response.json({ access_token: 'at', expires_in: 3600 });
      sent.push(JSON.parse(String(init?.body)).message);
      return Response.json({ name: 'ok' });
    });
    const e = { ...env, FCM_SERVICE_ACCOUNT: await serviceAccount() };
    await renameGroup(e, f.alice.uid, { groupId: f.g, name: 'N'.repeat(60) }, Date.now());
    expect(sent[0].notification.body).toBe(`"Goa trip" is now "${'N'.repeat(39)}…"`);
    vi.restoreAllMocks();
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    await expect(renameGroup(e, f.alice.uid, { groupId: f.g, name: 'After outage' }, Date.now())).resolves.toEqual({ name: 'After outage' });
    expect((await groupRow(f.g)).name).toBe('After outage');
  });

  it('group activity lists the rename only for clients that ask for group events', async () => {
    const f = await fixture();
    await call(f.alice, 'v2RenameGroup', { groupId: f.g, name: 'Goa 2026' });
    const plain = await call(f.bob, 'v2GetHistory', { groupId: f.g });
    expect(plain.data.entries).toEqual([]);
    const withGroup = await call(f.bob, 'v2GetHistory', { groupId: f.g, groupEvents: true });
    expect(withGroup.data.entries).toMatchObject([{ type: 'GROUP_RENAMED', actorUid: f.alice.uid, before: { name: 'Goa trip' }, after: { name: 'Goa 2026' } }]);
  });

  it('a concurrent change between the read and the write is retried, not lost', async () => {
    const f = await fixture();
    const racing = raceBeforeWrite(env, () => env.DB.prepare('UPDATE groups SET next_seq = next_seq + 1, revision = revision + 1 WHERE group_id = ?').bind(f.g).run());
    await expect(renameGroup(racing, f.alice.uid, { groupId: f.g, name: 'Raced' }, Date.now())).resolves.toEqual({ name: 'Raced' });
    expect(await groupRow(f.g)).toMatchObject({ name: 'Raced', revision: 3 });
  });
});
