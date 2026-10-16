// Outbox → callable mapping (T07). The emulator suite runs the same
// transport against the real handlers; this pins the error mapping.
import { createOutboxSend, expenseRequest, failureOf } from '../../src/data/expenseTransport';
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

test('splitShares go out only with a share mode', () => {
  const shares = [{ participantId: 'a', value: 1000 }];
  const send = (more: object) => (expenseRequest(op({ payload: { ...expenseInput('e1', 1000), ...more } })) as { data: { expense: object } }).data.expense;
  expect(send({ splitMode: 'EXACT', splitShares: shares })).toMatchObject({ splitMode: 'EXACT', splitShares: shares });
  expect(send({ splitShares: shares })).not.toHaveProperty('splitShares'); // AUTO split
});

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
  const ok = createOutboxSend(async () => ({ revision: 1, doc: { a: 1 } }));
  expect(await ok(op())).toEqual({ kind: 'ok', revision: 1, doc: { a: 1 } });
  const down = createOutboxSend(async () => {
    throw new Error('socket hang up');
  });
  expect(await down(op())).toMatchObject({ kind: 'failed', failure: { kind: 'transient' } });
});

test('APPROVAL_REQUIRED on an edit or delete is resent as a change request and stops (terminal, not retried)', async () => {
  const calls: { name: string; data: any }[] = [];
  const call = async (name: string, data: unknown) => {
    calls.push({ name, data });
    if (name === 'v2UpdateExpense' || name === 'v2DeleteExpense') throw callableError('APPROVAL_REQUIRED');
    return { requestId: 'req1' };
  };
  const send = createOutboxSend(call);
  const upd = await send(op({ opType: 'update', expectedRevision: 3 }));
  expect(upd).toMatchObject({ kind: 'failed', failure: { kind: 'rejected', code: 'APPROVAL_SENT' } });
  expect(calls[1]).toMatchObject({ name: 'v2RequestExpenseChange', data: { operationId: 'op1', groupId: GROUP, kind: 'update', expenseId: 'e1', expectedRevision: 3 } });
  expect(calls[1].data.expense).toBeDefined();
  const del = await send(op({ opType: 'delete', expectedRevision: 3 }));
  expect(del).toMatchObject({ kind: 'failed', failure: { kind: 'rejected', code: 'APPROVAL_SENT' } });
  expect(calls[3].data).toEqual({ operationId: 'op1', groupId: GROUP, kind: 'delete', expenseId: 'e1', expectedRevision: 3 });
});

test('APPROVAL_REQUIRED with the request call offline stays retryable', async () => {
  const call = async (name: string) => {
    if (name === 'v2RequestExpenseChange') throw Object.assign(new Error('x'), { code: 'network-error' });
    throw callableError('APPROVAL_REQUIRED');
  };
  const res = await createOutboxSend(call)(op({ opType: 'delete', expectedRevision: 3 }));
  expect(res).toMatchObject({ kind: 'failed', failure: { kind: 'offline' } });
});

test('a repayment claimed by a non-receiver is a request the server already filed: terminal, no second call, no retry', async () => {
  const calls: string[] = [];
  const call = async (name: string) => {
    calls.push(name);
    throw callableError('APPROVAL_REQUIRED', { requestId: 'req1' });
  };
  const res = await createOutboxSend(call)(op());
  expect(res).toMatchObject({ kind: 'failed', failure: { kind: 'rejected', code: 'APPROVAL_SENT' } });
  expect(calls).toEqual(['v2CreateExpense']);
  // Even without an id a refused create is never retried or re-filed as an edit request.
  const bare = await createOutboxSend(async () => { throw callableError('APPROVAL_REQUIRED'); })(op());
  expect(bare).toMatchObject({ kind: 'failed', failure: { kind: 'rejected', code: 'APPROVAL_SENT' } });
});

test('a repayment edit without a request id goes out as v2RequestExpenseChange', async () => {
  const calls: string[] = [];
  const call = async (name: string) => {
    calls.push(name);
    if (name === 'v2UpdateExpense') throw callableError('APPROVAL_REQUIRED');
    return { requestId: 'req1' };
  };
  const res = await createOutboxSend(call)(op({ opType: 'update', expectedRevision: 2 }));
  expect(res).toMatchObject({ failure: { code: 'APPROVAL_SENT' } });
  expect(calls).toEqual(['v2UpdateExpense', 'v2RequestExpenseChange']);
});

describe('14. queued writes name the account that made them', () => {
  test('every call for an outbox row, including the approval request it turns into, names the row\'s account', async () => {
    const seen: (string | undefined)[] = [];
    const send = createOutboxSend(async (name, _data, expected) => {
      seen.push(expected);
      if (name === 'v2UpdateExpense') throw callableError('APPROVAL_REQUIRED');
      return { requestId: 'r1' };
    });
    await send(op({ uid: 'alice', opType: 'update', expectedRevision: 1 }));
    expect(seen).toEqual(['alice', 'alice']);
  });

  test('ACCOUNT_CHANGED stops the pass and keeps the change queued for its own account; it is never rejected or rewritten', () => {
    expect(failureOf(callableError('ACCOUNT_CHANGED'))).toEqual({ failure: { kind: 'offline' } });
  });
});
