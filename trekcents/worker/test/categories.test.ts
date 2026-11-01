// C4: category commands through the real router.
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
const mk = (u: User, g: string, categoryId: string, label: string) => call(u, 'v2CreateCategory', { operationId: op(), groupId: g, categoryId, label });
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((x) => x.toString(16).padStart(2, '0')).join('');

describe('categories', () => {
  it('creates, replays, rejects built-in and duplicate labels, and writes change + audit rows', async () => {
    const { alice, g } = await trip();
    const body = { operationId: op(), groupId: g, categoryId: 'c1', label: 'Souvenirs' };
    const a = await call(alice, 'v2CreateCategory', body); const b = await call(alice, 'v2CreateCategory', body);
    expect(a.data).toMatchObject({ revision: 1, doc: { categoryId: 'c1', label: 'Souvenirs', isBuiltIn: false, createdByUid: alice.uid } });
    expect(b.data).toEqual(a.data);
    expect((await mk(alice, g, 'c2', 'Food & drinks')).code).toBe('CATEGORY_DUPLICATE');
    expect((await mk(alice, g, 'c2', ' souvenirs ')).code).toBe('CATEGORY_DUPLICATE');
    expect((await mk(alice, g, 'c1', 'Other name')).code).toBe('CONFLICT');
    expect((await rows('SELECT entity_type FROM changes WHERE group_id = ? ORDER BY seq DESC LIMIT 1', g))[0].entity_type).toBe('category');
    expect((await rows('SELECT type FROM audit WHERE group_id = ? ORDER BY id DESC LIMIT 1', g))[0].type).toBe('CATEGORY_CREATED');
  });

  it('racing creates of the same label: one wins, the other is a duplicate', async () => {
    const { alice, g } = await trip();
    const rs = await Promise.all([mk(alice, g, 'c1', 'Souvenirs2'), mk(alice, g, 'c2', 'Souvenirs2')]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(rs.find((r) => r.status !== 200)!.code).toBe('CATEGORY_DUPLICATE');
    expect(await rows('SELECT 1 FROM categories WHERE group_id = ?', g)).toHaveLength(1);
  });

  it('renames with a revision lock; viewers cannot write', async () => {
    const { alice, g } = await trip(); await mk(alice, g, 'c1', 'Souvenirs2');
    const upd = (expectedRevision: number, more: object) => call(alice, 'v2UpdateCategory', { operationId: op(), groupId: g, categoryId: 'c1', expectedRevision, ...more });
    expect((await upd(1, { label: 'Keepsakes' })).data).toMatchObject({ revision: 2, doc: { label: 'Keepsakes' } });
    expect((await rows('SELECT label_norm FROM categories WHERE group_id = ?', g))[0].label_norm).toBe('keepsakes');
    const stale = await upd(1, { label: 'Stale' });
    expect(stale.code).toBe('CONFLICT'); expect(stale.details.server.revision).toBe(2);
    expect((await upd(2, { label: 'Food & drinks' })).code).toBe('CATEGORY_DUPLICATE');
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' })).data;
    const viewer = await user(); await call(viewer, 'v2RedeemInvite', { token: inv.token });
    expect((await mk(viewer, g, 'c9', 'Nope')).code).toBe('ROLE_FORBIDDEN');
  });

  it('archive moves its expenses to Other with revision+1, per-expense audit and change rows; stale edits then conflict', async () => {
    const { alice, g } = await trip(); await mk(alice, g, 'c1', 'Souvenirs2');
    for (const id of ['e1', 'e2']) await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp(id, { categoryId: 'c1', categorySource: 'CUSTOM' }) });
    await call(alice, 'v2CreateExpense', { operationId: op(), groupId: g, expense: exp('e3') });
    const seqBefore = (await rows('SELECT next_seq FROM groups WHERE group_id = ?', g))[0].next_seq;
    const archived = await call(alice, 'v2UpdateCategory', { operationId: op(), groupId: g, categoryId: 'c1', expectedRevision: 1, archive: true });
    expect(archived.data.doc.archivedAt).toBeTypeOf('number');
    const ex = await rows('SELECT expense_id, category_id, revision, doc_json FROM expenses WHERE group_id = ? ORDER BY expense_id', g);
    expect(ex.map((r) => [r.expense_id, r.category_id, r.revision])).toEqual([['e1', 'other', 2], ['e2', 'other', 2], ['e3', 'food', 1]]);
    expect(JSON.parse(ex[0].doc_json)).toMatchObject({ categoryId: 'other', categorySource: 'USER', revision: 2, updatedByUid: alice.uid, description: 'Lunch' });
    const ch = await rows('SELECT seq, entity_type, entity_id, revision FROM changes WHERE group_id = ? AND seq >= ? ORDER BY seq', g, seqBefore);
    expect(ch.map((c) => [c.seq - seqBefore, c.entity_type, c.entity_id, c.revision])).toEqual([[0, 'category', 'c1', 2], [1, 'expense', 'e1', 2], [2, 'expense', 'e2', 2]]);
    expect((await rows('SELECT next_seq FROM groups WHERE group_id = ?', g))[0].next_seq).toBe(seqBefore + 3);
    const au = await rows(`SELECT type, subject_id, before_json, after_json FROM audit WHERE group_id = ? AND type IN ('EXPENSE_UPDATED','CATEGORY_ARCHIVED') ORDER BY id`, g);
    expect(au.filter((a) => a.type === 'EXPENSE_UPDATED').map((a) => a.subject_id).sort()).toEqual(['e1', 'e2']);
    expect(JSON.parse(au.find((a) => a.subject_id === 'e1')!.before_json)).toEqual({ categoryId: 'c1', revision: 1 });
    expect(JSON.parse(au.find((a) => a.type === 'CATEGORY_ARCHIVED')!.after_json).expensesReassigned).toBe(2);
    // a pending edit based on revision 1 now conflicts instead of resurrecting the archived category
    const stale = await call(alice, 'v2UpdateExpense', { operationId: op(), groupId: g, expectedRevision: 1, expense: exp('e1', { categoryId: 'c1', categorySource: 'CUSTOM' }) });
    expect(stale.code).toBe('CONFLICT'); expect(stale.details.server.revision).toBe(2);
    expect((await call(alice, 'v2UpdateCategory', { operationId: op(), groupId: g, categoryId: 'c1', expectedRevision: 2, label: 'X' })).code).toBe('CATEGORY_ARCHIVED');
    expect((await create(alice, g, exp('e4', { categoryId: 'c1', categorySource: 'CUSTOM' }))).code).toBe('INVALID_ARGUMENT');
  });
});

describe('reserved category ids', () => {
  it('a custom category cannot take the settlement id, so archiving can never turn repayments into spending', async () => {
    const { alice, g } = await trip();
    expect((await mk(alice, g, 'settlement', 'Payback')).code).toBe('INVALID_ARGUMENT');
    expect((await call(alice, 'v2UpdateCategory', { operationId: op(), groupId: g, categoryId: 'settlement', expectedRevision: 1, archive: true })).code).toBe('INVALID_ARGUMENT');
  });
});

describe('category overrides', () => {
  const ov = (u: User, g: string, more: object, phrase = 'Taxi ') => sha(phrase.trim().toLowerCase())
    .then((overrideId) => call(u, 'v2SetCategoryOverride', { operationId: op(), groupId: g, overrideId, phrase, ...more }));

  it('checks the overrideId hash, then sets, updates with a revision lock, and clears', async () => {
    const { alice, g } = await trip();
    const bad = await call(alice, 'v2SetCategoryOverride', { operationId: op(), groupId: g, overrideId: 'x'.repeat(64), phrase: 'Taxi', expectedRevision: 0, categoryId: 'food' });
    expect(bad.code).toBe('INVALID_ARGUMENT');
    const set = await ov(alice, g, { expectedRevision: 0, categoryId: 'food' });
    expect(set.data).toMatchObject({ revision: 1, doc: { phrase: 'taxi', categoryId: 'food', cleared: false } });
    expect((await ov(alice, g, { expectedRevision: 0, categoryId: 'fun' })).code).toBe('CONFLICT');
    expect((await ov(alice, g, { expectedRevision: 1, categoryId: null })).data.doc.categoryId).toBeNull();
    const cleared = await ov(alice, g, { expectedRevision: 2, clear: true });
    expect(cleared.data).toMatchObject({ revision: 3, doc: { cleared: true, categoryId: null } });
    expect((await rows('SELECT entity_type FROM changes WHERE group_id = ? ORDER BY seq DESC LIMIT 1', g))[0].entity_type).toBe('categoryOverride');
  });

  it('refuses an archived or unknown custom category', async () => {
    const { alice, g } = await trip(); await mk(alice, g, 'c1', 'Souvenirs2');
    expect((await ov(alice, g, { expectedRevision: 0, categoryId: 'c1' })).status).toBe(200);
    await call(alice, 'v2UpdateCategory', { operationId: op(), groupId: g, categoryId: 'c1', expectedRevision: 1, archive: true });
    expect((await ov(alice, g, { expectedRevision: 1, categoryId: 'c1' })).code).toBe('CATEGORY_ARCHIVED');
    expect((await ov(alice, g, { expectedRevision: 0, categoryId: 'nope' }, 'bus')).code).toBe('CATEGORY_ARCHIVED');
  });
});
