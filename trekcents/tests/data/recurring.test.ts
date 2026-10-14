import { createRepo } from '../../src/data/repo';
import { createOutboxSend } from '../../src/data/expenseTransport';
import { syncPass } from '../../src/data/sync';
import { wipeAllData } from '../../src/data/wipe';
import { occurrenceExpenseId } from '../../src/domain/recurrence';
import type { RecurringFields } from '../../src/domain/recurringCommands';
import type { RecurringDoc } from '../../src/domain/schema';
import { expenseInput, openTestDb, seedGroup, testDeps } from './harness';

const rent = (more: Partial<RecurringFields> = {}): RecurringFields => ({
  recurringId: 'rent', description: 'Rent', originalAmountMinor: 50000, originalCurrencyCode: 'INR', payerParticipantId: 'a',
  splitMode: 'AUTO_ELIGIBLE', categoryId: 'other', frequency: 'WEEKLY', interval: 1, startDate: '2026-10-01', endDate: null, doneThrough: null,
  ...more,
});
const serverDoc = (more: Partial<RecurringDoc> = {}): RecurringDoc => ({ ...rent(), createdByUid: 'u1', revision: 1, updatedAt: 1, updatedByUid: 'u1', ...more });

async function setup() {
  const db = await openTestDb(); const deps = testDeps({ t: Date.parse('2026-10-20T06:00:00Z') }); const repo = createRepo(db, deps);
  await seedGroup(repo); return { db, deps, repo };
}
const ok = (now: () => number) => ({ uid: 'u1', now, random: () => 0 });

test('an offline template survives relaunch, lists its due weeks and syncs with the Worker body', async () => {
  const { db, deps, repo } = await setup();
  await repo.addRecurring('u1', 'g1', rent(), 'r-op');
  const [view] = await repo.listRecurring('u1', 'g1');
  expect(view).toMatchObject({ status: 'WAITING', due: ['2026-10-01', '2026-10-08', '2026-10-15'] });
  expect(await repo.listRecurring('someone-else', 'g1')).toEqual([]);
  const path = db.path; db.kill();
  const reopened = await openTestDb(path); const again = createRepo(reopened, deps);
  const calls: { name: string; data: Record<string, unknown> }[] = [];
  const send = createOutboxSend(async (name, data) => {
    calls.push({ name, data: data as Record<string, unknown> });
    return { revision: 1, doc: serverDoc() };
  });
  expect(await syncPass(reopened, { ...ok(deps.now), send })).toMatchObject({ synced: 1, failed: 0 });
  expect(calls).toEqual([{ name: 'v2CreateRecurring', data: { operationId: 'r-op', groupId: 'g1', recurring: rent() } }]);
  expect(await reopened.getAllAsync('SELECT * FROM recurring_local', [])).toEqual([]);
  expect((await again.listRecurring('u1', 'g1'))[0]).toMatchObject({ status: 'SYNCED', doc: { revision: 1 } });
});

test('adding an occurrence or skipping removes it from due; edits chain on the server revision', async () => {
  const { db, deps, repo } = await setup();
  await repo.upsertServerRecurring('g1', serverDoc());
  await repo.addExpense('u1', expenseInput(occurrenceExpenseId('rent', '2026-10-08'), 50000, { expenseDate: '2026-10-08' }), 'occ');
  expect((await repo.listRecurring('u1', 'g1'))[0].due).toEqual(['2026-10-01', '2026-10-15']);
  await repo.updateRecurring('u1', 'g1', { recurring: rent({ doneThrough: '2026-10-01' }) }, 'skip');
  await repo.updateRecurring('u1', 'g1', { recurring: rent({ doneThrough: '2026-10-01', endDate: '2026-10-31' }) }, 'stop');
  expect((await repo.listRecurring('u1', 'g1'))[0]).toMatchObject({ due: ['2026-10-15'], doc: { endDate: '2026-10-31' } });
  const sent: { type: string; expected: number | null }[] = [];
  await syncPass(db, { ...ok(deps.now), send: async (op) => {
    sent.push({ type: op.entityType, expected: op.expectedRevision });
    const revision = (op.expectedRevision ?? 0) + 1;
    return { kind: 'ok', revision, doc: op.entityType === 'recurring' ? serverDoc({ ...(op.payload as { recurring: RecurringFields }).recurring, revision }) : { ...(op.payload as object), revision } };
  } });
  expect(sent).toEqual([{ type: 'expense', expected: 0 }, { type: 'recurring', expected: 1 }, { type: 'recurring', expected: 2 }]);
  expect((await repo.listRecurring('u1', 'g1'))[0]).toMatchObject({ status: 'SYNCED', doc: { revision: 3, doneThrough: '2026-10-01', endDate: '2026-10-31' } });
});

test('Remove hides the template; a refusal shows it again until discarded, and the group is not held up', async () => {
  const { db, deps, repo } = await setup();
  await repo.upsertServerRecurring('g1', serverDoc());
  await repo.updateRecurring('u1', 'g1', { recurringId: 'rent', archive: true }, 'rm');
  await repo.addExpense('u1', expenseInput('e1', 100), 'e1');
  expect(await repo.listRecurring('u1', 'g1')).toEqual([]);
  const sent: string[] = [];
  await syncPass(db, { ...ok(deps.now), send: async (op) => {
    sent.push(op.entityType);
    return op.entityType === 'recurring'
      ? { kind: 'failed', failure: { kind: 'rejected', code: 'CONFLICT', message: 'changed' }, server: { revision: 2, doc: serverDoc({ revision: 2, description: 'Rent (new)' }) } }
      : { kind: 'ok', revision: 1, doc: { ...(op.payload as object), revision: 1 } };
  } });
  expect(sent).toEqual(['recurring', 'expense']);
  const [view] = await repo.listRecurring('u1', 'g1');
  expect(view).toMatchObject({ status: 'NEEDS_ATTENTION', attentionOperationId: 'rm', due: [] });
  await repo.useLatest('u1', 'rm');
  expect((await repo.listRecurring('u1', 'g1'))[0]).toMatchObject({ status: 'SYNCED', doc: { description: 'Rent (new)', revision: 2 } });
});

test('local checks match the Worker: people, active category, archived and duplicate templates', async () => {
  const { repo } = await setup();
  await expect(repo.addRecurring('u1', 'g1', rent({ payerParticipantId: 'zed' }), 'x1')).rejects.toThrow('people');
  await expect(repo.addRecurring('u1', 'g1', rent({ categoryId: 'nope' }), 'x2')).rejects.toThrow('category');
  await expect(repo.addRecurring('u1', 'g1', rent({ splitMode: 'EXACT' as never }), 'x3')).rejects.toThrow();
  await repo.addRecurring('u1', 'g1', rent(), 'r');
  await expect(repo.addRecurring('u1', 'g1', rent(), 'r2')).rejects.toThrow('already exists');
  await repo.updateRecurring('u1', 'g1', { recurringId: 'rent', archive: true }, 'rm');
  await expect(repo.updateRecurring('u1', 'g1', { recurring: rent() }, 'edit')).rejects.toThrow('unavailable');
  expect(await repo.pendingOperationCount('u1')).toBe(2);
});

test('server copies never regress; wiping the phone clears templates', async () => {
  const { db, repo } = await setup();
  await repo.upsertServerRecurring('g1', serverDoc({ revision: 2, description: 'New' }));
  await repo.upsertServerRecurring('g1', serverDoc());
  expect((await repo.listRecurring('u1', 'g1'))[0].doc.description).toBe('New');
  await repo.addRecurring('u1', 'g1', rent({ recurringId: 'gym', description: 'Gym' }), 'gym');
  await wipeAllData(db);
  expect(await db.getAllAsync('SELECT group_id FROM recurring UNION ALL SELECT group_id FROM recurring_local', [])).toEqual([]);
});
