// Outbox → callable mapping (T07). The emulator suite runs the same
// transport against the real handlers; this pins the error mapping.
import { createExpenseSend, expenseRequest, failureOf } from '../../src/data/expenseTransport';
import type { OutboundOp } from '../../src/data/sync';
import { expenseInput, GROUP } from './harness';

const op = (more: Partial<OutboundOp> = {}): OutboundOp => ({
  clientOperationId: 'op1',
  uid: 'u1',
  groupId: GROUP,
  entityType: 'expense',
  entityId: 'e1',
  opType: 'create',
  payload: expenseInput('e1', 1000),
  contentHash: 'h',
  expectedRevision: 0,
  ...more,
});

const callableError = (code: string, extra: Record<string, unknown> = {}) =>
  Object.assign(new Error(code), { code: 'functions/x', details: { code, ...extra } });

test('requests carry only contract fields; delete and update carry the expected revision', () => {
  const rehydrated = { ...expenseInput('e1', 1000), revision: 4, createdAt: 1, explicitParticipantIds: ['a'] };
  const create = expenseRequest(op({ payload: rehydrated })) as { name: string; data: { expense: object } };
  expect(create.name).toBe('v2CreateExpense');
  expect(create.data).not.toHaveProperty('expectedRevision');
  expect(create.data.expense).not.toHaveProperty('revision');
  expect(create.data.expense).not.toHaveProperty('groupId');
  expect(create.data.expense).not.toHaveProperty('explicitParticipantIds'); // AUTO split
  expect(expenseRequest(op({ opType: 'update', expectedRevision: 3 })).data).toMatchObject({ expectedRevision: 3 });
  expect(expenseRequest(op({ opType: 'delete', expectedRevision: 3 }))).toEqual({
    name: 'v2DeleteExpense',
    data: { operationId: 'op1', groupId: GROUP, expenseId: 'e1', expectedRevision: 3 },
  });
});

test('typed errors map to distinct sync failures (spec 6.4)', () => {
  const server = { revision: 2, doc: { x: 1 } };
  expect(failureOf(callableError('CONFLICT', { server }))).toEqual({
    failure: { kind: 'conflict', message: 'This expense changed on another phone' },
    server,
  });
  expect(failureOf(callableError('EXPENSE_DELETED', { server }))).toEqual({
    failure: { kind: 'rejected', code: 'EXPENSE_DELETED', message: 'This expense was deleted' },
    server,
  });
  expect(failureOf(callableError('ACCESS_REVOKED')).failure).toMatchObject({ kind: 'permission-denied' });
  expect(failureOf(callableError('RATE_LIMITED')).failure).toEqual({ kind: 'rate-limited', retryAfterMs: 60_000 });
  expect(failureOf(callableError('PAYER_BEFORE_JOIN')).failure).toMatchObject({ kind: 'rejected', code: 'PAYER_BEFORE_JOIN' });
  expect(failureOf(Object.assign(new Error('x'), { code: 'functions/unavailable' })).failure).toEqual({ kind: 'offline' });
  expect(failureOf(new Error('boom')).failure).toEqual({ kind: 'transient', message: 'boom' });
});

test('send returns the server version on success and never throws', async () => {
  const ok = createExpenseSend(async () => ({ revision: 1, doc: { a: 1 } }));
  expect(await ok(op())).toEqual({ kind: 'ok', revision: 1, doc: { a: 1 } });
  const down = createExpenseSend(async () => {
    throw new Error('socket hang up');
  });
  expect(await down(op())).toMatchObject({ kind: 'failed', failure: { kind: 'transient' } });
});
