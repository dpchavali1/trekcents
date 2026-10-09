import { createRepo } from '../../src/data/repo';
import { classify } from '../../src/domain/categories';
import { createOutboxSend } from '../../src/data/expenseTransport';
import { syncPass } from '../../src/data/sync';
import { expenseInput, openTestDb, seedGroup, testDeps } from './harness';

async function setup() {
  const db = await openTestDb(); const deps = testDeps(); const repo = createRepo(db, deps);
  await seedGroup(repo); return { db, deps, repo };
}
test('offline create and remembered choices survive relaunch and stay account scoped', async () => {
  const { db, deps, repo } = await setup();
  await repo.addCategory('u1', 'g1', { categoryId: 'passport', label: 'Passport photos' }, 'cat-op');
  await repo.setCategoryOverride('u1', 'g1', 'PASSPORT photos!', { categoryId: 'passport' }, 'override-op');
  await repo.addExpense('u1', expenseInput('e1', 12345, { categoryId: 'passport', categorySource: 'CUSTOM' }), 'expense-op');
  expect(classify('Passport photos', await repo.categoryContext('u1', 'g1')).categoryId).toBe('passport');
  expect(classify('Passport photos', await repo.categoryContext('another', 'g1')).categoryId).toBe('other');
  const path = db.path; db.kill();
  const reopened = await openTestDb(path); const again = createRepo(reopened, deps);
  expect((await again.listCategorySettings('u1', 'g1')).map((v) => v.status)).toEqual(['WAITING', 'WAITING']);
  const calls: string[] = [];
  const send = createOutboxSend(async (name, req) => {
    calls.push(name); const r = req as Record<string, unknown>;
    const doc = name === 'v2CreateCategory' ? { categoryId: r.categoryId, label: r.label, isBuiltIn: false, revision: 1 }
      : name === 'v2SetCategoryOverride' ? { overrideId: r.overrideId, phrase: r.phrase, categoryId: r.categoryId, cleared: false, revision: 1 }
      : { ...(r.expense as object), groupId: 'g1', revision: 1 };
    return { revision: 1, doc };
  });
  expect(await syncPass(reopened, { uid: 'u1', send, now: deps.now, random: () => 0 })).toMatchObject({ synced: 3, failed: 0 });
  expect(calls).toEqual(['v2CreateCategory', 'v2SetCategoryOverride', 'v2CreateExpense']);
  expect(await reopened.getAllAsync('SELECT * FROM category_local', [])).toEqual([]);
  expect((await again.listCategorySettings('u1', 'g1')).every((v) => v.status === 'SYNCED')).toBe(true);
});

test('a refused category blocks its later override and expense, discard preserves the expense for review', async () => {
  const { db, deps, repo } = await setup();
  await repo.addCategory('u1', 'g1', { categoryId: 'cat', label: 'Passport photos' }, 'c');
  await repo.setCategoryOverride('u1', 'g1', 'passport photos', { categoryId: 'cat' }, 'o');
  await repo.addExpense('u1', expenseInput('e', 100, { categoryId: 'cat' }), 'e');
  const sent: string[] = [];
  await syncPass(db, { uid: 'u1', now: deps.now, random: () => 0, send: async (op) => {
    sent.push(op.entityType); return { kind: 'failed', failure: { kind: 'rejected', code: 'CATEGORY_DUPLICATE', message: 'Duplicate category name' } };
  } });
  expect(sent).toEqual(['category']);
  expect((await repo.listCategorySettings('u1', 'g1'))[0]).toMatchObject({ status: 'NEEDS_ATTENTION', attentionOperationId: 'c' });
  await repo.useLatest('u1', 'c');
  expect((await repo.categoryContext('u1', 'g1')).categories.some((c) => c.categoryId === 'cat')).toBe(false);
  expect((await repo.listExpenses('u1', 'g1'))[0].expense.convertedGroupAmountMinor).toBe(100);
});

test('archive preview changes only category; refusal and discard restore it; server revisions do not regress', async () => {
  const { db, deps, repo } = await setup();
  const category = { categoryId: 'cat', label: 'Passport photos', isBuiltIn: false, createdByUid: 'u1', revision: 1, updatedAt: 1, updatedByUid: 'u1' };
  await repo.upsertServerCategory('g1', category);
  await repo.addExpense('u1', expenseInput('e', 999, { categoryId: 'cat' }), 'e');
  const before = (await repo.groupDashboard('u1', 'g1')).summary;
  await repo.updateCategory('u1', 'g1', { categoryId: 'cat', archive: true }, 'archive');
  expect((await repo.listExpenses('u1', 'g1'))[0].expense).toMatchObject({ categoryId: 'other', convertedGroupAmountMinor: 999 });
  expect((await repo.groupDashboard('u1', 'g1')).summary.people).toEqual(before.people);
  await syncPass(db, { uid: 'u1', now: deps.now, random: () => 0, send: async (op) => op.entityType === 'expense' ? { kind: 'ok', revision: 1, doc: { ...(op.payload as object), revision: 1 } } : { kind: 'failed', failure: { kind: 'permission-denied', message: 'Removed' } } });
  await repo.useLatest('u1', 'archive');
  expect((await repo.listExpenses('u1', 'g1'))[0].expense.categoryId).toBe('cat');
  await repo.upsertServerCategory('g1', { ...category, label: 'New label', revision: 2 });
  await repo.upsertServerCategory('g1', category);
  expect((await repo.categoryContext('u1', 'g1')).categories.find((c) => c.categoryId === 'cat')?.label).toBe('New label');
});

test('duplicates, built-ins and category cap are checked before committing a local row', async () => {
  const { repo } = await setup();
  await expect(repo.addCategory('u1', 'g1', { categoryId: 'cat', label: 'FOOD & DRINKS' }, 'dup')).rejects.toThrow('already exists');
  for (let i = 0; i < 30; i++) await repo.addCategory('u1', 'g1', { categoryId: `c${i}`, label: `Custom ${i}` }, `o${i}`);
  await expect(repo.addCategory('u1', 'g1', { categoryId: 'extra', label: 'Extra' }, 'extra')).rejects.toThrow('at most 30');
  expect(await repo.pendingOperationCount('u1')).toBe(30);
  await expect(repo.updateCategory('u1', 'g1', { categoryId: 'other', archive: true }, 'builtin')).rejects.toThrow('unavailable');
});

test('remember, replace, clear chain on revisions without reclassifying history', async () => {
  const { db, deps, repo } = await setup();
  await repo.addExpense('u1', expenseInput('e', 100, { description: 'cab', categoryId: 'travel' }), 'expense');
  await repo.setCategoryOverride('u1', 'g1', 'cab', { categoryId: 'gifts' }, 'o1');
  await repo.setCategoryOverride('u1', 'g1', 'cab', { clear: true }, 'o2');
  expect(classify('cab', await repo.categoryContext('u1', 'g1')).categoryId).toBe('travel');
  const revisions: number[] = [];
  await syncPass(db, { uid: 'u1', now: deps.now, random: () => 0, send: async (op) => {
    if (op.entityType === 'expense') return { kind: 'ok', revision: 1, doc: { ...(op.payload as object), revision: 1 } };
    revisions.push(op.expectedRevision); const payload = op.payload as { clear?: boolean; categoryId?: string };
    return { kind: 'ok', revision: op.expectedRevision + 1, doc: { ...(op.payload as object), categoryId: payload.categoryId ?? null, cleared: !!payload.clear, revision: op.expectedRevision + 1 } };
  } });
  expect(revisions).toEqual([0, 1]);
  expect((await repo.listExpenses('u1', 'g1'))[0].expense.categoryId).toBe('travel');
});

test('one account’s queued setting cannot hold another account’s revision chain', async () => {
  const { db, deps, repo } = await setup();
  await repo.setCategoryOverride('u1', 'g1', 'cab', { categoryId: 'food' }, 'first-account');
  await repo.setCategoryOverride('u2', 'g1', 'cab', { categoryId: 'gifts' }, 'second-account');
  const ops = await repo.listOperations('u2');
  expect(ops[0].expected_revision).toBe(0);
  await syncPass(db, { uid: 'u2', now: deps.now, random: () => 0, send: async (op) => ({ kind: 'ok', revision: 1, doc: { ...(op.payload as object), revision: 1 } }) });
  expect((await repo.listOperations('u1'))[0]).toMatchObject({ state: 'LOCAL_SAVED', expected_revision: 0 });
  expect((await repo.listCategorySettings('u2', 'g1'))[0].status).toBe('SYNCED');
});
