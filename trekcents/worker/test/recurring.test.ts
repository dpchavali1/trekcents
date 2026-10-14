// Step G2: recurring-expense templates, stored only while FEATURES_ON names `recurringExpenses`. Occurrences are ordinary expenses.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createRecurring, updateRecurring } from '../src/recurring';
import { createExpense } from '../src/expenses';

let n = Math.floor(Math.random() * 1e7); // storage is shared across test files, so ids start at a random offset
interface User { uid: string; token: string; ip: string }
async function user(): Promise<User> {
  const ip = `10.${(++n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const r = await SELF.fetch('https://api.test/v1/auth/register', { method: 'POST', headers: { 'CF-Connecting-IP': ip }, body: '{}' });
  const d = ((await r.json()) as any).data;
  return { uid: d.uid, token: d.accessToken, ip };
}
async function call(u: User, name: string, body: unknown) {
  const r = await SELF.fetch(`https://api.test/v1/call/${name}`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'CF-Connecting-IP': u.ip }, body: JSON.stringify(body) });
  const json = (await r.json()) as any;
  return { status: r.status, data: json.data, code: json.error?.details?.code as string | undefined };
}
const op = () => `op-${++n}`;
const rows = async (sql: string, ...b: unknown[]) => (await env.DB.prepare(sql).bind(...b).all<any>()).results;
async function trip() {
  const alice = await user(); const g = `rec-${++n}`;
  await call(alice, 'v2CreateGroup', { operationId: op(), groupId: g, name: 'T', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-11-01',
    participants: [{ participantId: 'pA', displayName: 'A' }, { participantId: 'pB', displayName: 'B' }], creatorParticipantId: 'pA' });
  return { alice, g };
}
const RID = '0b8f9a52-6f0e-4c1e-9d47-1c2f3a4b5c6d';
const tpl = (more: object = {}) => ({
  recurringId: RID, description: 'Rent', originalAmountMinor: 2000000, originalCurrencyCode: 'INR', payerParticipantId: 'pA',
  splitMode: 'AUTO_ELIGIBLE', categoryId: 'stay', frequency: 'MONTHLY', interval: 1, startDate: '2026-11-01', endDate: null, doneThrough: null, ...more,
});
const on = { ...env, FEATURES_ON: 'recurringExpenses' };
const errorCode = (p: Promise<unknown>) => p.then(() => 'OK', (e: any) => e?.details?.code ?? e?.code ?? String(e));

describe('recurring templates', () => {
  it('are refused unless FEATURES_ON names recurringExpenses', async () => {
    const { alice, g } = await trip();
    expect((await call(alice, 'v2CreateRecurring', { operationId: op(), groupId: g, recurring: tpl() })).code).toBe('INVALID_ARGUMENT');
    expect(await errorCode(createRecurring({ ...env, FEATURES_ON: 'recurringExpenses', FEATURES_OFF: 'recurringExpenses' }, alice.uid, { operationId: op(), groupId: g, recurring: tpl() }, 1))).toBe('INVALID_ARGUMENT');
  });

  it('creates, replays, feeds and audits; a repeat id is CONFLICT', async () => {
    const { alice, g } = await trip();
    const body = { operationId: op(), groupId: g, recurring: tpl() };
    const a = await createRecurring(on, alice.uid, body, 10);
    expect(a).toMatchObject({ revision: 1, doc: { recurringId: RID, description: 'Rent', createdByUid: alice.uid } });
    expect(await createRecurring(on, alice.uid, body, 11)).toEqual(a);
    expect(await errorCode(createRecurring(on, alice.uid, { operationId: op(), groupId: g, recurring: tpl() }, 12))).toBe('CONFLICT');
    expect((await rows('SELECT entity_type FROM changes WHERE group_id = ? ORDER BY seq DESC LIMIT 1', g))[0].entity_type).toBe('recurring');
    expect((await rows('SELECT type FROM audit WHERE group_id = ? ORDER BY id DESC LIMIT 1', g))[0].type).toBe('RECURRING_CREATED');
    const feed = await SELF.fetch(`https://api.test/v1/groups/${g}/changes?since=0`, { headers: { Authorization: `Bearer ${alice.token}`, 'CF-Connecting-IP': alice.ip } });
    const items = ((await feed.json()) as any).data.items;
    expect(items.find((i: any) => i.entityType === 'recurring')?.doc).toMatchObject({ recurringId: RID, revision: 1 });
  });

  it('rejects bad shapes, unknown people and archived categories', async () => {
    const { alice, g } = await trip();
    const mk = (r: object) => errorCode(createRecurring(on, alice.uid, { operationId: op(), groupId: g, recurring: r }, 1));
    expect(await mk(tpl({ splitMode: 'EXACT' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ interval: 0 }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ endDate: '2026-10-01' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ recurringId: 'x'.repeat(56) }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ payerParticipantId: 'pZ' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pZ'] }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ categoryId: 'nope' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ extra: 1 }))).toBe('INVALID_ARGUMENT');
  });

  it('accepts custom intervals and last-day-of-month, and refuses bad ones (fail closed)', async () => {
    const { alice, g } = await trip();
    const mk = (r: object) => errorCode(createRecurring(on, alice.uid, { operationId: op(), groupId: g, recurring: r }, 1));
    expect(await mk(tpl({ frequency: 'DAILY', interval: 10, recurringId: 'r-daily' }))).toBe('OK');
    expect(await mk(tpl({ frequency: 'MONTHLY_LAST_DAY', interval: 1, startDate: '2026-11-30', recurringId: 'r-eom' }))).toBe('OK');
    expect(await mk(tpl({ frequency: 'MONTHLY_LAST_DAY', startDate: '2026-11-29', recurringId: 'r-eom2' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ frequency: 'DAILY', interval: 366, recurringId: 'r-d2' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ frequency: 'WEEKLY', interval: 53, recurringId: 'r-w' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ frequency: 'MONTHLY', interval: 25, recurringId: 'r-m' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ frequency: 'FORTNIGHTLY', recurringId: 'r-f' }))).toBe('INVALID_ARGUMENT');
    expect(await mk(tpl({ weekday: 3, recurringId: 'r-wd' }))).toBe('INVALID_ARGUMENT');
  });
  it('updates with a revision lock (Skip moves doneThrough), archives, and viewers cannot write', async () => {
    const { alice, g } = await trip();
    await createRecurring(on, alice.uid, { operationId: op(), groupId: g, recurring: tpl() }, 1);
    const upd = (expectedRevision: number, more: object) => updateRecurring(on, alice.uid, { operationId: op(), groupId: g, recurringId: RID, expectedRevision, ...more }, 2);
    expect(await upd(1, { recurring: tpl({ doneThrough: '2026-11-01' }) })).toMatchObject({ revision: 2, doc: { doneThrough: '2026-11-01', createdByUid: alice.uid } });
    expect(await errorCode(upd(1, { recurring: tpl() }))).toBe('CONFLICT');
    expect(await errorCode(upd(2, { recurring: tpl({ recurringId: 'other' }) }))).toBe('INVALID_ARGUMENT');
    expect(await upd(2, { archive: true })).toMatchObject({ revision: 3, doc: { archivedAt: 2 } });
    expect(await errorCode(upd(3, { recurring: tpl() }))).toBe('CONFLICT');
    expect((await rows('SELECT type FROM audit WHERE group_id = ? ORDER BY id DESC LIMIT 1', g))[0].type).toBe('RECURRING_ARCHIVED');
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' })).data;
    const viewer = await user(); await call(viewer, 'v2RedeemInvite', { token: inv.token });
    expect(await errorCode(createRecurring(on, viewer.uid, { operationId: op(), groupId: g, recurring: tpl({ recurringId: 'r2' }) }, 1))).toBe('ROLE_FORBIDDEN');
  });

  it('two members adding the same occurrence make one expense', async () => {
    const { alice, g } = await trip();
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g, role: 'editor' })).data;
    const bob = await user(); await call(bob, 'v2RedeemInvite', { token: inv.token });
    const occ = { expenseId: `${RID}-20261101`, description: 'Rent', expenseDate: '2026-11-01', payerParticipantId: 'pA', splitMode: 'AUTO_ELIGIBLE', originalCurrencyCode: 'INR',
      originalAmountMinor: 2000000, originalCurrencyExponent: 2, rateToGroupCurrency: '1', rateSource: 'SAME_CURRENCY', rateEnteredAt: 1700000000000,
      convertedGroupAmountMinor: 2000000, categoryId: 'stay', categorySource: 'USER' };
    const rs = await Promise.all([alice, bob].map((u) => errorCode(createExpense(env, u.uid, { operationId: op(), groupId: g, expense: occ }, 5))));
    expect(rs.sort()).toEqual(['CONFLICT', 'OK']);
    expect(await rows('SELECT 1 FROM expenses WHERE group_id = ?', g)).toHaveLength(1);
  });
});
