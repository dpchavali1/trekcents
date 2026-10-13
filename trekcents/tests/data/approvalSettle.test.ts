import { createRepo } from '../../src/data/repo';
import { createSyncWorker, type Send } from '../../src/data/sync';
import { expenseInput, GROUP, openTestDb, seedGroup, START, testDeps } from './harness';
import type { ExpenseDoc, ParticipantDoc } from '../../src/domain/schema';
import type { RequestResolvedDoc } from '../../src/domain/apiContract';

const sent = (requestId = 'req1') => ({ kind: 'failed' as const, requestId,
  failure: { kind: 'rejected' as const, code: 'APPROVAL_SENT', message: 'Sent for approval' } });
const outcome = (more: Partial<RequestResolvedDoc> = {}): RequestResolvedDoc => ({ requestId: 'req1', kind: 'EXPENSE_UPDATE',
  expenseId: 'e1', status: 'approved', resolvedAt: 1, revision: 2, requestedBy: 'u1', operationId: 'requested-edit', ...more });

async function setup() {
  const db = await openTestDb(); const deps = testDeps(); const repo = createRepo(db, deps);
  await seedGroup(repo);
  const first = { ...expenseInput('e1', 1000), revision: 1, createdAt: 0, createdByUid: 'u1', updatedAt: 0,
    updatedByUid: 'u1', schemaVersion: 2, clientOperationId: 'old' } as ExpenseDoc;
  await repo.upsertServerExpense(first);
  const approved = { ...first, ...expenseInput('e1', 2000), revision: 2, clientOperationId: 'cr-req1' };
  const park = async (send: Send = async () => sent()) => {
    await repo.updateExpense('u1', expenseInput('e1', 2000), 'requested-edit');
    await createSyncWorker(db, { uid: 'u1', send, now: deps.now, random: () => 0 }).trigger();
  };
  return { db, deps, repo, first, approved, park };
}

it('settles the exact approved edit and sends a later queued edit against its approved revision', async () => {
  const { db, deps, repo, approved, park } = await setup();
  await park();
  await repo.updateExpense('u1', expenseInput('e1', 3000), 'later-edit');
  await repo.upsertServerExpense(approved);
  expect((await repo.listOperations('u1'))[0].approval_request_id).toBe('req1');
  await repo.applyRequestResolved(GROUP, outcome());
  const later = (await repo.listOperations('u1'))[0];
  expect(later).toMatchObject({ client_operation_id: 'later-edit', expected_revision: 2 });
  const send = jest.fn(async () => ({ kind: 'ok' as const, revision: 3, doc: { ...approved, ...expenseInput('e1', 3000), revision: 3 } }));
  const pass = await createSyncWorker(db, { uid: 'u1', send, now: deps.now, random: () => 0 }).trigger();
  expect(pass.synced).toBe(1); expect(send).toHaveBeenCalledTimes(1);
  expect((await repo.listExpenses('u1', GROUP))[0].status).toBe('SYNCED');
  db.kill();
});

it('an unrelated edit or an outcome for another request cannot discard the local draft', async () => {
  const { db, repo, first, park } = await setup(); await park();
  await repo.upsertServerExpense({ ...first, revision: 2, description: 'Someone else changed this' });
  await repo.applyRequestResolved(GROUP, outcome({ requestId: 'other', operationId: 'other-op' }));
  expect((await repo.listOperations('u1'))[0].approval_request_id).toBe('req1');
  expect((await repo.listExpenses('u1', GROUP))[0].expense.convertedGroupAmountMinor).toBe(2000);
  db.kill();
});

it('approved outcome before entity data waits until the corresponding entity arrives', async () => {
  const { db, repo, approved, park } = await setup(); await park();
  await repo.applyRequestResolved(GROUP, outcome());
  expect(await repo.listOperations('u1')).toHaveLength(1);
  await repo.upsertServerExpense(approved);
  expect(await repo.listOperations('u1')).toHaveLength(0);
  db.kill();
});

it('polling the completed request before the send response still settles the operation', async () => {
  const { db, repo, approved, park } = await setup();
  let release!: () => void; let started!: () => void;
  const ready = new Promise<void>(r => { started = r; });
  const work = park(async () => { started(); await new Promise<void>(r => { release = r; }); return sent(); });
  await ready;
  await repo.upsertServerExpense(approved);
  await repo.applyRequestResolved(GROUP, outcome());
  release(); await work;
  expect(await repo.listOperations('u1')).toHaveLength(0);
  db.kill();
});

it('outcome correlation survives a database restart', async () => {
  const { db, repo, approved, park } = await setup(); await park(); const path = db.path;
  await repo.applyRequestResolved(GROUP, outcome()); db.kill();
  const reopened = await openTestDb(path); const next = createRepo(reopened, testDeps());
  await next.upsertServerExpense(approved);
  expect(await next.listOperations('u1')).toHaveLength(0); reopened.kill();
});

it('an approved deletion settles only after the matching outcome and tombstone', async () => {
  const { db, deps, repo, first } = await setup();
  await repo.deleteExpense('u1', GROUP, 'e1', 'del');
  await createSyncWorker(db, { uid: 'u1', send: async () => sent(), now: deps.now, random: () => 0 }).trigger();
  await repo.upsertServerExpense({ ...first, revision: 2, deletedAt: 5 });
  expect(await repo.listOperations('u1')).toHaveLength(1);
  await repo.applyRequestResolved(GROUP, outcome({ kind: 'EXPENSE_DELETE', operationId: 'del' }));
  expect(await repo.listOperations('u1')).toHaveLength(0); db.kill();
});

it.each(['rejected', 'cancelled', 'expired', 'stale'])('%s leaves a reviewable edit draft and a retry creates a fresh proposal', async status => {
  const { db, repo, park } = await setup(); await park();
  await repo.applyRequestResolved(GROUP, outcome({ status, revision: null }));
  const [op] = await repo.listOperations('u1');
  expect(op.last_error_code).toBe('APPROVAL_CLOSED');
  expect((await repo.listExpenses('u1', GROUP))[0].expense.convertedGroupAmountMinor).toBe(2000);
  await repo.retryOperation('u1', op.client_operation_id);
  const [retry] = await repo.listOperations('u1');
  expect(retry.client_operation_id).not.toBe(op.client_operation_id);
  expect(retry).toMatchObject({ state: 'PENDING_UPLOAD', approval_request_id: null, expected_revision: 1 });
  // Repeated pages cannot close the new proposal.
  await repo.applyRequestResolved(GROUP, outcome({ status, revision: null }));
  expect((await repo.listOperations('u1'))[0].state).toBe('PENDING_UPLOAD'); db.kill();
});

it.each(['create', 'update'] as const)('participant %s approval clears its overlay, chains later changes, and unblocks expenses', async kind => {
  const { db, deps, repo } = await setup(); const id = kind === 'create' ? 'd' : 'a';
  const person = { participantId: id, displayName: 'Dev', joiningPolicy: 'RETROACTIVE' as const, effectiveFromDate: START };
  if (kind === 'create') await repo.addParticipant('u1', GROUP, person, 'person-op');
  else await repo.updateParticipant('u1', GROUP, person, 'person-op');
  const send = jest.fn(async () => sent('person-req'));
  const worker = createSyncWorker(db, { uid: 'u1', send, now: deps.now, random: () => 0 });
  await worker.trigger();
  await repo.updateParticipant('u1', GROUP, { participantId: id, displayName: 'Devika' }, 'rename');
  await repo.addExpense('u1', expenseInput('tea', 100), 'tea-op');
  const revision = kind === 'create' ? 1 : 2;
  await repo.upsertServerParticipant(GROUP, { ...person, isActive: true, addedAt: 1, addedByUid: 'u1', updatedAt: 1, updatedByUid: 'u1', revision });
  await repo.applyRequestResolved(GROUP, outcome({ requestId: 'person-req', kind: 'PARTICIPANT_CHANGE', expenseId: id, revision, operationId: 'person-op' }));
  expect((await repo.listOperations('u1')).find(o => o.client_operation_id === 'rename')?.expected_revision).toBe(revision);
  const applied: Send = async op => ({ kind: 'ok', revision: op.entityType === 'participant' ? revision + 1 : 1,
    doc: op.entityType === 'participant' ? { ...person, displayName: 'Devika', revision: revision + 1 } as ParticipantDoc : { ...op.payload as object, revision: 1 } });
  const pass = await createSyncWorker(db, { uid: 'u1', send: applied, now: deps.now, random: () => 0 }).trigger();
  expect(pass.synced).toBe(2); expect(await db.getAllAsync('SELECT * FROM participant_local', [])).toHaveLength(0); db.kill();
});

it('upgraded legacy edits settle using the original operation ID, not a guessed revision', async () => {
  const { db, repo, approved, park } = await setup(); await park(async () => ({ ...sent(), requestId: undefined }));
  await repo.upsertServerExpense(approved);
  expect(await repo.listOperations('u1')).toHaveLength(1);
  await repo.applyRequestResolved(GROUP, outcome());
  expect(await repo.listOperations('u1')).toHaveLength(0); db.kill();
});
