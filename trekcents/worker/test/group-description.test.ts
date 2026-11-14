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
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const j = (await r.json()) as any;
  return { status: r.status, data: j.data, code: j.error?.details?.code };
}
const one = async (sql: string, ...b: unknown[]) => await env.DB.prepare(sql).bind(...b).first<any>();

// docs/GROUP_DESCRIPTION_AND_MESSAGES_PLAN.md D1: what the group is for. Owner-only, no-op when unchanged, audited, no push.
async function fixture(description?: string) {
  const alice = await user(); const bob = await user(); const eve = await user();
  const g = `desc-${next()}`;
  const created = await call(alice, 'v2CreateGroup', { operationId: `op-${next()}`, groupId: g, name: 'Goa trip', ...(description !== undefined && { description }),
    groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01', participants: [{ participantId: 'pA', displayName: 'A' }], creatorParticipantId: 'pA' });
  const inv = await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' });
  expect((await call(bob, 'v2RedeemInvite', { token: inv.data.token })).status).toBe(200);
  return { alice, bob, eve, g, created };
}
const row = (g: string) => one('SELECT description, revision, next_seq FROM groups WHERE group_id = ?', g);

describe('group description', () => {
  it('is set at create time, cleaned up, and comes back in the group doc', async () => {
    const f = await fixture('  Goa trip, Dec 12–16 \r\n\r\n\r\n  Flights + villa\u0007 ');
    expect(f.created.status).toBe(200);
    expect((await row(f.g)).description).toBe('Goa trip, Dec 12–16\n\nFlights + villa');
    const blank = await fixture('   \n  ');
    expect((await row(blank.g)).description).toBeNull();
  });

  it('rejects more than 3 lines or 200 characters, at create and on edit', async () => {
    const f = await fixture();
    expect((await call(f.alice, 'v2SetGroupDescription', { groupId: f.g, description: 'a\nb\nc\nd' })).code).toBe('INVALID_ARGUMENT');
    expect((await call(f.alice, 'v2SetGroupDescription', { groupId: f.g, description: 'x'.repeat(201) })).code).toBe('INVALID_ARGUMENT');
    expect((await call(f.alice, 'v2SetGroupDescription', { groupId: f.g })).code).toBe('INVALID_ARGUMENT');
    expect((await call(f.alice, 'v2SetGroupDescription', { groupId: f.g, description: 'ok', extra: 1 })).code).toBe('INVALID_ARGUMENT');
    const made = await call(f.alice, 'v2CreateGroup', { operationId: `op-${next()}`, groupId: `desc-${next()}`, name: 'Four', description: 'a\nb\nc\nd',
      groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01', participants: [{ participantId: 'pA', displayName: 'A' }], creatorParticipantId: 'pA' });
    expect(made.code).toBe('INVALID_ARGUMENT');
  });

  it('the owner edits it: revision, feed entry and audit; same text is a no-op; null clears it', async () => {
    const f = await fixture();
    const before = await row(f.g);
    const r = await call(f.alice, 'v2SetGroupDescription', { groupId: f.g, description: 'Flat expenses for 2026' });
    expect(r).toMatchObject({ status: 200, data: { description: 'Flat expenses for 2026' } });
    const after = await row(f.g);
    expect(after).toMatchObject({ description: 'Flat expenses for 2026', revision: before.revision + 1 });
    expect(await one("SELECT 1 x FROM changes WHERE group_id = ? AND entity_type = 'group' AND entity_id = ? AND seq = ?", f.g, f.g, before.next_seq)).not.toBeNull();
    const audit = await one("SELECT before_json, after_json FROM audit WHERE group_id = ? AND type = 'GROUP_DESCRIPTION_CHANGED'", f.g);
    expect([JSON.parse(audit.before_json), JSON.parse(audit.after_json)]).toEqual([{ description: null }, { description: 'Flat expenses for 2026' }]);

    expect((await call(f.alice, 'v2SetGroupDescription', { groupId: f.g, description: ' Flat expenses for 2026 ' })).status).toBe(200);
    expect((await row(f.g)).revision).toBe(after.revision); // unchanged after clean-up: nothing written

    expect((await call(f.alice, 'v2SetGroupDescription', { groupId: f.g, description: null })).status).toBe(200);
    expect((await row(f.g)).description).toBeNull();
  });

  it('an invite preview shows it to the person about to join, and leaves it out when there is none', async () => {
    const f = await fixture('Flat expenses for 2026');
    const inv = await call(f.alice, 'v2CreateInvite', { groupId: f.g, role: 'editor' });
    expect((await call(f.eve, 'v2PreviewInvite', { token: inv.data.token })).data.description).toBe('Flat expenses for 2026');
    const plain = await fixture();
    const inv2 = await call(plain.alice, 'v2CreateInvite', { groupId: plain.g, role: 'editor' });
    expect('description' in (await call(plain.eve, 'v2PreviewInvite', { token: inv2.data.token })).data).toBe(false);
  });

  it('only an owner can edit it; members and strangers are refused', async () => {
    const f = await fixture();
    expect((await call(f.bob, 'v2SetGroupDescription', { groupId: f.g, description: 'mine' })).code).toBe('ROLE_FORBIDDEN');
    expect((await call(f.eve, 'v2SetGroupDescription', { groupId: f.g, description: 'mine' })).code).toBe('ACCESS_DENIED');
    expect((await row(f.g)).description).toBeNull();
  });

  it('history shows the change only to apps that ask for every group event', async () => {
    const f = await fixture();
    await call(f.alice, 'v2SetGroupDescription', { groupId: f.g, description: 'Flat' });
    const old = await call(f.bob, 'v2GetHistory', { groupId: f.g, groupEvents: true });
    expect(old.data.entries.map((e: any) => e.type)).not.toContain('GROUP_DESCRIPTION_CHANGED');
    const current = await call(f.bob, 'v2GetHistory', { groupId: f.g, groupEvents: 2 });
    expect(current.data.entries.find((e: any) => e.type === 'GROUP_DESCRIPTION_CHANGED')).toMatchObject({ after: { description: 'Flat' } });
  });
});
