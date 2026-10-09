// C5: change feed and /me/groups through the real router.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

let n = Math.floor(Math.random() * 1e7); // storage is shared across test files, so ids start at a random offset
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(++n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function raw(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  return { status: r.status, json: (await r.json()) as any };
}
const call = async (u: User, name: string, body: unknown) => { const r = await raw(u, name, body); return { status: r.status, data: r.json.data, code: r.json.error?.details?.code as string | undefined, details: r.json.error?.details }; };
const op = () => `op-${++n}`;
const START = '2026-11-01';
const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}`;
const rows = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;

async function trip() {
  const alice = await user(); const g = `exp-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: START,
    participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA' });
  return { alice, g };
}
const exp = (id: string, more: object = {}) => ({
  expenseId: id, description: 'Lunch', expenseDate: day(2), payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'INR',
  originalAmountMinor: 12000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1700000000000,
  convertedGroupAmountMinor: 12000, categoryId: 'food', categorySource: 'AUTO', ...more,
});
const create = (u: User, g: string, e: object, operationId = op()) => call(u, 'v2CreateExpense', { operationId, groupId: g, expense: e });
const get = async (u: User, path: string) => { const r = await SELF.fetch(`https://api.test${path}`, { headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip } }); const j = (await r.json()) as any; return { status: r.status, data: j.data, code: j.error?.details?.code as string | undefined }; };
const feed = (u: User, g: string, since = 0, limit?: number) => get(u, `/v1/groups/${g}/changes?since=${since}${limit ? `&limit=${limit}` : ''}`);
const update = (u: User, g: string, e: any, expectedRevision: number) => call(u, 'v2UpdateExpense', { operationId: op(), groupId: g, expectedRevision, expense: e });
const addExp = (u: User, g: string, id: string) => call(u, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp(id) });

describe('GET /v1/groups/:id/changes', () => {
  it('writes a gap-free seq per group across all mutation kinds', async () => {
    const { alice, g } = await trip();
    await addExp(alice, g, 'e1');
    await call(alice, 'v2CreateCategory', { operationId: op(), groupId: g, categoryId: 'c1', label: 'Souvenirs2' });
    await addExp(alice, g, 'e2');
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e3', { categoryId: 'c1', categorySource: 'CUSTOM' }) });
    await call(alice, 'v2UpdateCategory', { operationId: op(), groupId: g, categoryId: 'c1', expectedRevision: 1, archive: true });
    await call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pC', displayName: 'C', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) });
    const seqs = (await rows('SELECT seq FROM changes WHERE group_id = ? ORDER BY seq', g)).map((r) => r.seq);
    expect(seqs).toEqual(seqs.map((_, i) => seqs[0] + i));
    expect((await rows('SELECT next_seq FROM groups WHERE group_id = ?', g))[0].next_seq).toBe(seqs[seqs.length - 1] + 1);
  });

  it('since=0 is a snapshot starting with the group; entities are deduped to their current row', async () => {
    const { alice, g } = await trip();
    await addExp(alice, g, 'e1');
    await update(alice, g, exp('e1', { description: 'Dinner' }), 1);
    await addExp(alice, g, 'e2');
    const f = (await feed(alice, g)).data;
    expect(f.items[0]).toMatchObject({ seq: 0, entityType: 'group', doc: { name: 'T' } });
    const e = f.items.filter((i: any) => i.entityType === 'expense');
    expect(e.map((i: any) => [i.doc.expenseId, i.doc.revision, i.doc.description])).toEqual([['e1', 2, 'Dinner'], ['e2', 1, 'Lunch']]);
    expect(f.items.filter((i: any) => i.entityType === 'participant').map((i: any) => i.doc.participantId).sort()).toEqual(['pA', 'pB']);
    expect(f.hasMore).toBe(false);
    expect((await feed(alice, g, f.nextSeq)).data).toEqual({ items: [], nextSeq: f.nextSeq, hasMore: false });
  });

  it('pages with limit and resumes from nextSeq without losing or repeating changes', async () => {
    const { alice, g } = await trip();
    for (let i = 0; i < 5; i++) await addExp(alice, g, `e${i}`);
    const seen: string[] = []; let since = 0;
    for (let guard = 0; guard < 20; guard++) {
      const f = (await feed(alice, g, since, 3)).data;
      for (const i of f.items) if (i.entityType === 'expense') seen.push(i.doc.expenseId);
      since = f.nextSeq;
      if (!f.hasMore) break;
    }
    expect(seen.sort()).toEqual(['e0', 'e1', 'e2', 'e3', 'e4']);
  });

  it('shows category archive effects: category plus every reassigned expense', async () => {
    const { alice, g } = await trip();
    await call(alice, 'v2CreateCategory', { operationId: op(), groupId: g, categoryId: 'c1', label: 'Souvenirs2' });
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e1', { categoryId: 'c1', categorySource: 'CUSTOM' }) });
    const since = (await feed(alice, g)).data.nextSeq;
    await call(alice, 'v2UpdateCategory', { operationId: op(), groupId: g, categoryId: 'c1', expectedRevision: 1, archive: true });
    const f = (await feed(alice, g, since)).data;
    expect(f.items.map((i: any) => i.entityType)).toEqual(['category', 'expense']);
    expect(f.items[1].doc).toMatchObject({ expenseId: 'e1', categoryId: 'other', revision: 2 });
  });

  it('is role- and membership-gated; a revoked member gets ACCESS_REVOKED but still sees the row in /me/groups', async () => {
    const { alice, g } = await trip();
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' })).data;
    const bob = await user(); await call(bob, 'v2RedeemInvite', { token: inv.token });
    expect((await feed(bob, g)).status).toBe(200);
    const stranger = await user();
    expect((await feed(stranger, g)).code).toBe('ACCESS_DENIED');
    expect((await feed(stranger, 'no-such-group')).code).toBe('ACCESS_DENIED');
    expect((await get(alice, `/v1/groups/${g}/changes?since=-1`)).code).toBe('INVALID_ARGUMENT');
    expect((await get(bob, '/v1/me/groups')).data).toEqual([{ groupId: g, role: 'viewer', revoked: false, members: 2 }]);
    await call(alice, 'v2RevokeAccess', { operationId: op(), groupId: g, targetUid: bob.uid });
    expect((await feed(bob, g)).code).toBe('ACCESS_REVOKED');
    expect((await get(bob, '/v1/me/groups')).data).toEqual([{ groupId: g, role: 'viewer', revoked: true, members: 1 }]);
    expect((await get(stranger, '/v1/me/groups')).data).toEqual([]);
  });

  it('requires a token', async () => {
    const r = await SELF.fetch('https://api.test/v1/me/groups');
    expect(r.status).toBe(401);
  });
});
