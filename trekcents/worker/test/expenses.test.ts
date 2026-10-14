// C3: expenses through the real router, plus the app's outbox transport fed the Worker's responses.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { createOutboxSend } from '../../src/data/expenseTransport';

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
const update = (u: User, g: string, e: any, expectedRevision: number) => call(u, 'v2UpdateExpense', { operationId: op(), groupId: g, expectedRevision, expense: e });
const del = (u: User, g: string, expenseId: string, expectedRevision: number) => call(u, 'v2DeleteExpense', { operationId: op(), groupId: g, expenseId, expectedRevision });

describe('createExpense', () => {
  it('stores the full doc, bumps the change feed and replays on retry', async () => {
    const { alice, g } = await trip();
    const body = { operationId: op(), groupId: g, expense: exp('e1') };
    const a = await call(alice, 'v2CreateExpense', body); const b = await call(alice, 'v2CreateExpense', body);
    expect(a.data).toMatchObject({ revision: 1, doc: { expenseId: 'e1', groupId: g, schemaVersion: 2, deletedAt: null, createdByUid: alice.uid, clientOperationId: body.operationId } });
    expect(b.data).toEqual(a.data);
    expect(await rows('SELECT 1 FROM expenses WHERE group_id = ?', g)).toHaveLength(1);
    expect((await rows('SELECT entity_type, entity_id FROM changes WHERE group_id = ? ORDER BY seq DESC LIMIT 1', g))[0]).toEqual({ entity_type: 'expense', entity_id: 'e1' });
    expect((await rows('SELECT type FROM audit WHERE group_id = ? ORDER BY id DESC LIMIT 1', g))[0].type).toBe('EXPENSE_CREATED');
  });

  it('validates against the group: unknown payer, wrong converted amount, payer before join, custom category, receipt owner', async () => {
    const { alice, g } = await trip();
    expect((await create(alice, g, exp('a', { payerParticipantId: 'nobody' }))).code).toBe('INVALID_ARGUMENT');
    expect((await create(alice, g, exp('b', { convertedGroupAmountMinor: 1 }))).code).toBe('INVALID_ARGUMENT');
    await call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pD', displayName: 'D', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) });
    const early = await create(alice, g, exp('c', { payerParticipantId: 'pD', expenseDate: day(2) }));
    expect(early.status).toBe(412); expect(early.code).toBe('PAYER_BEFORE_JOIN'); expect(early.details.date).toBe(day(4));
    expect((await create(alice, g, exp('d', { categoryId: 'custom1', categorySource: 'CUSTOM' }))).code).toBe('INVALID_ARGUMENT');
    await env.DB.prepare(`INSERT INTO categories (group_id, category_id, label, label_norm, doc_json, revision, updated_at, updated_by) VALUES (?, 'custom1', 'X', 'x', '{}', 1, 1, 'u')`).bind(g).run();
    expect((await create(alice, g, exp('d', { categoryId: 'custom1', categorySource: 'CUSTOM' }))).status).toBe(200);
    await env.DB.prepare(`INSERT INTO receipts (group_id, receipt_id, expense_id, r2_key, status, doc_json, revision, created_at, updated_at) VALUES (?, 'r1', 'other', 'k', 'PENDING', '{}', 1, 1, 1)`).bind(g).run();
    expect((await create(alice, g, exp('f', { receiptId: 'r1' }))).code).toBe('INVALID_ARGUMENT');
    expect((await create(alice, g, exp('f2', { receiptId: 'not-yet-uploaded' }))).status).toBe(200);
  });

  it('an existing expense id is CONFLICT with the server version; viewers cannot write', async () => {
    const { alice, g } = await trip();
    await create(alice, g, exp('e1'));
    const dup = await create(alice, g, exp('e1', { description: 'Other' }));
    expect(dup.status).toBe(409); expect(dup.code).toBe('CONFLICT'); expect(dup.details.server.revision).toBe(1);
    const inv = (await call(alice, 'v2CreateInvite', { groupId: g, role: 'viewer' })).data;
    const viewer = await user(); await call(viewer, 'v2RedeemInvite', { token: inv.token });
    expect((await create(viewer, g, exp('e2'))).code).toBe('ROLE_FORBIDDEN');
  });

  it('racing duplicate sends of one operation return the same result and write once', async () => {
    const { alice, g } = await trip(); const body = { operationId: op(), groupId: g, expense: exp('e1') };
    const rs = await Promise.all([1, 2, 3].map(() => call(alice, 'v2CreateExpense', body)));
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(rs[1].data).toEqual(rs[0].data); expect(rs[2].data).toEqual(rs[0].data);
    expect(await rows('SELECT 1 FROM expenses WHERE group_id = ?', g)).toHaveLength(1);
  });
});

describe('updateExpense / deleteExpense', () => {
  it('update bumps the revision and refreshes the promoted columns', async () => {
    const { alice, g } = await trip(); await create(alice, g, exp('e1'));
    const r = await update(alice, g, exp('e1', { expenseDate: day(3), description: 'Dinner', payerParticipantId: 'pB' }), 1);
    expect(r.data).toMatchObject({ revision: 2, doc: { description: 'Dinner', createdByUid: alice.uid } });
    expect((await rows('SELECT payer_participant_id p, expense_date d, revision r FROM expenses WHERE group_id = ?', g))[0]).toEqual({ p: 'pB', d: day(3), r: 2 });
    expect((await update(alice, g, exp('nope'), 1)).code).toBe('INVALID_ARGUMENT');
  });

  it('two concurrent updates with the same expectedRevision: exactly one wins, the other gets CONFLICT with server', async () => {
    const { alice, g } = await trip(); await create(alice, g, exp('e1'));
    const rs = await Promise.all([update(alice, g, exp('e1', { description: 'one' }), 1), update(alice, g, exp('e1', { description: 'two' }), 1)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409]);
    const loser = rs.find((r) => r.status === 409)!; const winner = rs.find((r) => r.status === 200)!;
    expect(loser.code).toBe('CONFLICT'); expect(loser.details.server.revision).toBe(2);
    expect(loser.details.server.doc.description).toBe(winner.data.doc.description);
  });

  it('delete beats a stale edit; update after delete is EXPENSE_DELETED; deleting twice succeeds', async () => {
    const { alice, g } = await trip(); await create(alice, g, exp('e1'));
    await update(alice, g, exp('e1', { description: 'v2' }), 1);
    const d = await del(alice, g, 'e1', 1); // stale expectedRevision does not block
    expect(d.data).toMatchObject({ revision: 3, doc: { deletedAt: expect.any(Number) } });
    const after = await update(alice, g, exp('e1'), 3);
    expect(after.status).toBe(412); expect(after.code).toBe('EXPENSE_DELETED'); expect(after.details.server.revision).toBe(3);
    const again = await del(alice, g, 'e1', 3);
    expect(again.status).toBe(200); expect(again.data.revision).toBe(3);
    expect((await rows('SELECT deleted_at FROM expenses WHERE group_id = ?', g))[0].deleted_at).toBeTypeOf('number');
    expect((await del(alice, g, 'ghost', 1)).code).toBe('INVALID_ARGUMENT');
  });

  it('a deleted expense stops blocking a join-date move; a live one blocks it', async () => {
    const { alice, g } = await trip();
    await call(alice, 'v2AddParticipant', { operationId: op(), groupId: g, participantId: 'pD', displayName: 'D', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(2) });
    await create(alice, g, exp('e1', { payerParticipantId: 'pD', expenseDate: day(3) }));
    const move = (rev: number) => call(alice, 'v2UpdateParticipant', { operationId: op(), groupId: g, participantId: 'pD', expectedRevision: rev, effectiveFromDate: day(5) });
    expect((await move(1)).code).toBe('PAYER_BEFORE_JOIN');
    await del(alice, g, 'e1', 1);
    expect((await move(1)).status).toBe(200);
  });
});

describe('outbox transport against the Worker', () => {
  it('createOutboxSend gets kind ok for create/update/delete and a typed failure for a stale update', async () => {
    const { alice, g } = await trip();
    const send = createOutboxSend(async (name, data) => {
      const r = await raw(alice, name, data);
      if (r.status !== 200) throw Object.assign(new Error(r.json.error.message), { code: `functions/${r.json.error.status}`, details: r.json.error.details });
      return r.json.data;
    });
    const mk = (opType: 'create' | 'update' | 'delete', expectedRevision: number, payload: object = exp('o1')) => ({
      clientOperationId: op(), groupId: g, entityType: 'expense', entityId: 'o1', opType, expectedRevision, payload,
    }) as any;
    expect(await send(mk('create', 0))).toMatchObject({ kind: 'ok', revision: 1 });
    expect(await send(mk('update', 1, exp('o1', { description: 'x' })))).toMatchObject({ kind: 'ok', revision: 2 });
    const stale = await send(mk('update', 1, exp('o1', { description: 'y' }))) as any;
    expect(stale).toMatchObject({ kind: 'failed', failure: { kind: 'conflict' }, server: { revision: 2 } });
    expect(await send(mk('delete', 2))).toMatchObject({ kind: 'ok', revision: 3 });
  });
});

describe('repayments', () => {
  const repay = (id: string, more: object = {}) => exp(id, {
    description: 'Repayment', payerParticipantId: 'pB', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA'],
    categoryId: 'settlement', categorySource: 'USER', ...more,
  });

  it('stores a repayment like any expense: history, delete and restore all work', async () => {
    const { alice, g } = await trip();
    const made = await create(alice, g, repay('r1'));
    expect(made.status).toBe(200);
    expect(made.data.doc).toMatchObject({ categoryId: 'settlement', payerParticipantId: 'pB', explicitParticipantIds: ['pA'] });
    expect((await rows('SELECT type FROM audit WHERE group_id = ? ORDER BY id DESC LIMIT 1', g))[0].type).toBe('EXPENSE_CREATED');
    const gone = await del(alice, g, 'r1', made.data.revision);
    expect(gone.status).toBe(200);
    const back = await call(alice, 'v2RestoreExpense', { operationId: op(), groupId: g, expenseId: 'r1', expectedRevision: gone.data.revision });
    expect(back.status).toBe(200);
    expect(back.data.doc.deletedAt).toBeNull();
  });

  it('refuses malformed repayments: to oneself, to several people, a non-equal split, another currency', async () => {
    const { alice, g } = await trip();
    expect((await create(alice, g, repay('a', { explicitParticipantIds: ['pB'] }))).code).toBe('INVALID_ARGUMENT');
    expect((await create(alice, g, repay('b', { explicitParticipantIds: ['pA', 'pB'] }))).code).toBe('INVALID_ARGUMENT');
    expect((await create(alice, g, repay('c', { splitMode: 'AUTO_ELIGIBLE', explicitParticipantIds: undefined }))).code).toBe('INVALID_ARGUMENT');
    expect((await create(alice, g, repay('d', { originalCurrencyCode: 'USD', rateSource: 'MANUAL', rateToGroupCurrency: '83', originalAmountMinor: 100, convertedGroupAmountMinor: 8300 }))).code).toBe('INVALID_ARGUMENT');
  });

  it('cannot turn an ordinary expense into a malformed repayment by editing', async () => {
    const { alice, g } = await trip();
    const made = await create(alice, g, exp('e1'));
    const bad = await update(alice, g, repay('e1', { explicitParticipantIds: ['pB'] }), made.data.revision);
    expect(bad.code).toBe('INVALID_ARGUMENT');
  });
});

describe('Splitwise-style sw_ expense ids', () => {
  const swId = 'sw_' + 'a1b2c3d4e5f60718';
  it('are accepted, replay on the same operation, and a re-import under a new operation is a CONFLICT with one stored row', async () => {
    const { alice, g } = await trip();
    const body = { operationId: op(), groupId: g, expense: exp(swId, { description: 'Dinner' }) };
    const a = await call(alice, 'v2CreateExpense', body);
    expect(a.status).toBe(200);
    expect(a.data.doc.expenseId).toBe(swId);
    expect((await call(alice, 'v2CreateExpense', body)).data).toEqual(a.data); // retry of the same import click
    const again = await call(alice, 'v2CreateExpense', { ...body, operationId: op() }); // importing the same CSV again
    expect(again.code).toBe('CONFLICT');
    expect(await rows('SELECT 1 FROM expenses WHERE group_id = ?', g)).toHaveLength(1);
  });
});
