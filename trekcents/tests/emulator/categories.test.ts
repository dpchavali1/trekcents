/** @jest-environment node */
import { initializeApp, deleteApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { createCategory, updateCategory, setCategoryOverride } from '../../functions/src/categories';
import { createGroup, revokeAccess } from '../../functions/src/groups';
import { createExpense } from '../../functions/src/expenses';
import { sha256, type CommandContext } from '../../functions/src/command';
import { createRepo } from '../../src/data/repo';
import { createOutboxSend } from '../../src/data/expenseTransport';
import { syncPass } from '../../src/data/sync';
import type { GroupDoc, ParticipantDoc } from '../../src/domain/schema';
import { expenseInput, openTestDb, testDeps } from '../data/harness';

let app: App; let db: Firestore;
const ctx = (uid: string): CommandContext => ({ auth: { uid }, now: new Date('2026-10-08T12:00:00Z') });
beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run via npm run test:emulator');
  app = initializeApp({ projectId: 'demo-trekcents' }, 'categories-test'); db = getFirestore(app);
});
afterAll(() => deleteApp(app));
async function trip() {
  const groupId = randomUUID(); const uid = `owner-${groupId}`;
  await createGroup(db, ctx(uid), { operationId: randomUUID(), groupId, name: 'Categories', groupCurrencyCode: 'INR', accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-10-01', participants: [{ participantId: 'a', displayName: 'A' }, { participantId: 'b', displayName: 'B' }] });
  return { groupId, uid };
}
async function code(p: Promise<unknown>) { try { await p; return 'OK'; } catch (e) { return (e as { details?: { code: string } }).details?.code ?? String(e); } }
const request = (groupId: string, categoryId = 'passport', label = 'Passport photos') => ({ operationId: randomUUID(), groupId, categoryId, label });

test('create is idempotent, duplicate labels and built-ins are refused, custom category cap is enforced', async () => {
  const { groupId, uid } = await trip(); const req = request(groupId);
  expect(await createCategory(db, ctx(uid), req)).toMatchObject({ revision: 1, doc: { label: 'Passport photos' } });
  expect(await createCategory(db, ctx(uid), req)).toMatchObject({ revision: 1 });
  expect(await code(createCategory(db, ctx(uid), request(groupId, 'dup', 'PASSPORT photos!')))).toBe('CATEGORY_DUPLICATE');
  expect(await code(createCategory(db, ctx(uid), request(groupId, 'dup', 'Other')))).toBe('CATEGORY_DUPLICATE');
  expect(await code(createCategory(db, ctx(uid), request(groupId, 'food', 'Renamed builtin')))).toBe('INVALID_ARGUMENT');
  for (let i = 1; i < 30; i++) await createCategory(db, ctx(uid), request(groupId, `c${i}`, `Custom ${i}`));
  expect(await code(createCategory(db, ctx(uid), request(groupId, 'extra', 'Extra')))).toBe('LIMIT_REACHED');
  await updateCategory(db, ctx(uid), { operationId: randomUUID(), groupId, categoryId: 'passport', expectedRevision: 1, archive: true });
  expect(await code(createCategory(db, ctx(uid), request(groupId, 'extra', 'Extra')))).toBe('OK');
});

test('rename conflicts carry the latest revision; concurrent duplicate creates accept only one', async () => {
  const { groupId, uid } = await trip(); await createCategory(db, ctx(uid), request(groupId));
  const rename = { operationId: randomUUID(), groupId, categoryId: 'passport', expectedRevision: 1, label: 'Visa photos' };
  expect(await updateCategory(db, ctx(uid), rename)).toMatchObject({ revision: 2 });
  await expect(updateCategory(db, ctx(uid), { ...rename, operationId: randomUUID(), label: 'Other name' })).rejects.toMatchObject({ details: { code: 'CONFLICT', server: { revision: 2, doc: { label: 'Visa photos' } } } });
  const results = await Promise.all(['one', 'two'].map((id) => code(createCategory(db, ctx(uid), request(groupId, id, 'Identical label')))));
  expect(results.sort()).toEqual(['CATEGORY_DUPLICATE', 'OK']);
});

test('archive atomically reassigns over 500 referenced expenses, preserves money/splits/receipts and audits them', async () => {
  const { groupId, uid } = await trip(); await createCategory(db, ctx(uid), request(groupId));
  // Includes a tombstone: if restored later, it must not revive an archived category.
  const batch = db.batch();
  for (let i = 0; i < 505; i++) batch.set(db.doc(`v2groups/${groupId}/expenses/e${i}`), {
    ...expenseInput(`e${i}`, 12345, { groupId, categoryId: 'passport', splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], receiptId: `r${i}` }),
    revision: 1, deletedAt: i === 0 ? 1 : null,
  });
  await batch.commit();
  const req = { operationId: randomUUID(), groupId, categoryId: 'passport', expectedRevision: 1, archive: true as const };
  await updateCategory(db, ctx(uid), req); await updateCategory(db, ctx(uid), req);
  const docs = (await db.collection(`v2groups/${groupId}/expenses`).get()).docs;
  expect(docs).toHaveLength(505);
  docs.forEach((d) => expect(d.data()).toMatchObject({ categoryId: 'other', revision: 2, convertedGroupAmountMinor: 12345, originalAmountMinor: 12345, splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a'], receiptId: `r${d.id.slice(1)}` }));
  const audit = (await db.collection(`v2groups/${groupId}/audit`).get()).docs.map((d) => d.data());
  expect(audit.filter((d) => d.type === 'CATEGORY_ARCHIVED')).toHaveLength(1);
  expect(audit.filter((d) => d.type === 'EXPENSE_UPDATED')).toHaveLength(505);
  const { groupId: _g, ...expense } = expenseInput('later', 100, { groupId, categoryId: 'passport' });
  expect(await code(createExpense(db, ctx(uid), { operationId: randomUUID(), groupId, expense }))).toBe('INVALID_ARGUMENT');
}, 60000);

test('remember/clear is revisioned and trip scoped; unknown/archived categories and spoofed ids are refused', async () => {
  const { groupId, uid } = await trip();
  const override = { operationId: randomUUID(), groupId, overrideId: sha256('cab'), phrase: 'CAB!', categoryId: 'gifts', expectedRevision: 0 };
  expect(await setCategoryOverride(db, ctx(uid), override)).toMatchObject({ revision: 1, doc: { phrase: 'cab', categoryId: 'gifts', cleared: false } });
  expect(await setCategoryOverride(db, ctx(uid), override)).toMatchObject({ revision: 1 });
  expect(await code(setCategoryOverride(db, ctx(uid), { ...override, operationId: randomUUID(), categoryId: 'food' }))).toBe('CONFLICT');
  const { categoryId: _c, ...clear } = override;
  expect(await setCategoryOverride(db, ctx(uid), { ...clear, operationId: randomUUID(), expectedRevision: 1, clear: true })).toMatchObject({ revision: 2, doc: { cleared: true } });
  expect(await code(setCategoryOverride(db, ctx(uid), { ...override, operationId: randomUUID(), overrideId: 'spoof' }))).toBe('INVALID_ARGUMENT');
  expect(await code(setCategoryOverride(db, ctx(uid), { ...override, operationId: randomUUID(), expectedRevision: 2, categoryId: 'missing' }))).toBe('CATEGORY_ARCHIVED');
});

test('viewer, revoked and stranger cannot mutate category settings', async () => {
  const { groupId, uid } = await trip(); const viewer = `viewer-${groupId}`;
  await db.doc(`v2groups/${groupId}/access/${viewer}`).set({ uid: viewer, role: 'viewer', revokedAt: null });
  for (const caller of [viewer, 'stranger']) {
    expect(await code(createCategory(db, ctx(caller), request(groupId)))).toBe(caller === viewer ? 'ROLE_FORBIDDEN' : 'ACCESS_DENIED');
    expect(await code(setCategoryOverride(db, ctx(caller), { operationId: randomUUID(), groupId, overrideId: sha256('cab'), phrase: 'cab', categoryId: null, expectedRevision: 0 }))).toBe(caller === viewer ? 'ROLE_FORBIDDEN' : 'ACCESS_DENIED');
  }
  await revokeAccess(db, ctx(uid), { operationId: randomUUID(), groupId, targetUid: viewer });
  expect(await code(createCategory(db, ctx(viewer), request(groupId)))).toBe('ACCESS_REVOKED');
});

test('offline category + suppression + expense sync in order, with lost-response replay', async () => {
  const { groupId, uid } = await trip(); const local = await openTestDb(); const deps = testDeps(); const repo = createRepo(local, deps);
  await repo.upsertServerGroup(groupId, (await db.doc(`v2groups/${groupId}`).get()).data() as GroupDoc);
  for (const d of (await db.collection(`v2groups/${groupId}/participants`).get()).docs) await repo.upsertServerParticipant(groupId, d.data() as ParticipantDoc);
  await repo.addCategory(uid, groupId, { categoryId: 'passport', label: 'Passport photos' }, 'cat-op');
  await repo.setCategoryOverride(uid, groupId, 'passport photos', { categoryId: 'passport' }, 'o-op');
  await repo.addExpense(uid, expenseInput('e', 12345, { groupId, categoryId: 'passport', categorySource: 'CUSTOM' }), 'e-op');
  const handlers = { v2CreateCategory: createCategory, v2SetCategoryOverride: setCategoryOverride, v2CreateExpense: createExpense };
  let lose = true; const names: string[] = [];
  const send = createOutboxSend(async (name, req) => {
    names.push(name); const result = await handlers[name as keyof typeof handlers](db, ctx(uid), req);
    if (lose) throw Object.assign(new Error('timeout'), { code: 'functions/deadline-exceeded' });
    return result;
  });
  await syncPass(local, { uid, send, now: deps.now, random: () => 0 });
  expect(names).toEqual(['v2CreateCategory']);
  lose = false; deps.clock.t += 600000;
  expect(await syncPass(local, { uid, send, now: deps.now, random: () => 0 })).toMatchObject({ synced: 3, failed: 0 });
  expect((await db.collection(`v2groups/${groupId}/categories`).get()).size).toBe(1);
  expect((await repo.listCategorySettings(uid, groupId)).every((v) => v.status === 'SYNCED')).toBe(true);
  expect((await repo.listExpenses(uid, groupId))[0]).toMatchObject({ status: 'SYNCED', expense: { categoryId: 'passport' } });
});
