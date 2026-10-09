/**
 * @jest-environment node
 */
// T09 read path: a phone finds its groups from its own access docs (group
// listing is denied), copies group, people and expenses into SQLite through
// Security Rules, and sees a revocation (AT-025 UI half): the group stays on
// Home marked as removed, is no longer followed, and only an explicit
// "Remove from this phone" purges it.
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import type { Firestore as ClientFirestore } from 'firebase/firestore';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { CommandContext } from '../../functions/src/command';
import { createCategory, updateCategory, setCategoryOverride } from '../../functions/src/categories';
import { sha256 } from '../../functions/src/command';
import { classify } from '../../src/domain/categories';
import { createExpense } from '../../functions/src/expenses';
import { createGroup, revokeAccess } from '../../functions/src/groups';
import { createInvite, redeemInvite } from '../../functions/src/invites';
import { createGroupStore } from '../../src/data/groups';
import { startListeners, type Listeners } from '../../src/data/listeners';
import { createRepo } from '../../src/data/repo';
import { expenseInput, openTestDb, testDeps } from '../data/harness';

let app: App;
let db: Firestore;
let env: RulesTestEnvironment;
const clock = new Date('2026-10-05T06:00:00Z');
const ctx = (uid: string): CommandContext => ({ auth: { uid }, ip: '10.0.9.1', now: clock });

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run via npm run test:emulator');
  app = initializeApp({ projectId: 'demo-trekcents' }, 'listeners-test');
  db = getFirestore(app);
  env = await initializeTestEnvironment({
    projectId: 'demo-trekcents',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => {
  await env.cleanup();
  await deleteApp(app);
});

async function until(check: () => Promise<boolean>, what: string, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('Timed out waiting for ' + what);
}

async function phoneOf(uid: string) {
  const local = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(local, deps);
  const groups = createGroupStore(local, repo, deps);
  const errors: string[] = [];
  let changes = 0;
  const fs = env.authenticatedContext(uid).firestore() as unknown as ClientFirestore;
  const listeners: Listeners = startListeners(fs, uid, {
    membership: (g, role, revoked) => groups.upsertMembership(uid, g, role, revoked),
    activeGroupIds: () => groups.activeGroupIds(uid),
    group: (g, doc) => repo.upsertServerGroup(g, doc),
    participant: (g, doc) => repo.upsertServerParticipant(g, doc),
    expense: (doc) => repo.upsertServerExpense(doc),
    receipt: (g, doc) => repo.upsertServerReceipt(g, doc),
    category: (g, doc) => repo.upsertServerCategory(g, doc),
    categoryOverride: (g, doc) => repo.upsertServerCategoryOverride(g, doc),
    receiptRemoved: (g, id) => repo.removeServerReceipt(g, id),
    changed: () => void changes++,
    error: (where, e) => void errors.push(`${where}:${e.code}`),
  });
  return { uid, repo, groups, listeners, errors, changes: () => changes };
}

test('a joined phone fills Home and the group from listeners, then sees its access removed', async () => {
  const groupId = randomUUID();
  const alice = `alice-${groupId.slice(0, 8)}`;
  const bob = `bob-${groupId.slice(0, 8)}`;
  await createGroup(db, ctx(alice), {
    operationId: randomUUID(), groupId, name: 'Goa', groupCurrencyCode: 'INR',
    accountingTimeZone: 'Asia/Kolkata', accountingStartDate: '2026-10-01',
    participants: [{ participantId: 'a', displayName: 'Asha' }, { participantId: 'b', displayName: 'Bala' }],
  });
  const { groupId: _g, ...fields } = expenseInput('e1', 1250_00, { groupId, description: 'Dinner' });
  await createExpense(db, ctx(alice), { operationId: randomUUID(), groupId, expense: fields });

  const phone = await phoneOf(bob);
  try {
    // Not a member yet: nothing to list, and nothing leaks.
    await new Promise((r) => setTimeout(r, 300));
    expect(await phone.groups.homeCards(bob)).toEqual([]);

    const { token } = (await createInvite(db, ctx(alice), { groupId })) as { token: string };
    await redeemInvite(db, ctx(bob), { token });
    await until(async () => (await phone.groups.homeCards(bob))[0]?.totalMinor === 1250_00, 'group card with the expense');
    const [card] = await phone.groups.homeCards(bob);
    expect(card).toMatchObject({ name: 'Goa', role: 'editor', revoked: false, peopleCount: 2, pendingCount: 0, latest: { description: 'Dinner' } });
    const dash = await phone.repo.groupDashboard(bob, groupId);
    expect(dash.summary.people.get('b')).toEqual({ paidMinor: 0, shareMinor: 625_00, balanceMinor: -625_00 });
    // Timestamps arrive as millis, like the callables' results.
    expect(typeof (await phone.groups.groupDetail(bob, groupId))!.group.createdAt).toBe('number');

    // A later expense on another phone arrives too.
    const { groupId: _g2, ...more } = expenseInput('e2', 100_00, { groupId, description: 'Tea' });
    await createExpense(db, ctx(alice), { operationId: randomUUID(), groupId, expense: more });
    await until(async () => (await phone.groups.homeCards(bob))[0]?.totalMinor === 1350_00, 'second expense');

    // T10c: shared categories and overrides reach the other phone through rules.
    await createCategory(db, ctx(alice), { operationId: randomUUID(), groupId, categoryId: 'passport', label: 'Passport photos' });
    await setCategoryOverride(db, ctx(alice), { operationId: randomUUID(), groupId, overrideId: sha256('passport photos'), phrase: 'passport photos', categoryId: 'passport', expectedRevision: 0 });
    await until(async () => classify('passport photos', await phone.repo.categoryContext(bob, groupId)).categoryId === 'passport', 'custom category and override');
    await updateCategory(db, ctx(alice), { operationId: randomUUID(), groupId, categoryId: 'passport', label: 'Visa photos', expectedRevision: 1 });
    await until(async () => (await phone.repo.categoryContext(bob, groupId)).categories.some((c) => c.label === 'Visa photos'), 'category rename');
    await setCategoryOverride(db, ctx(alice), { operationId: randomUUID(), groupId, overrideId: sha256('passport photos'), phrase: 'passport photos', clear: true, expectedRevision: 1 });
    await until(async () => (await phone.repo.categoryContext(bob, groupId)).overrides.length === 0, 'cleared override');
    await updateCategory(db, ctx(alice), { operationId: randomUUID(), groupId, categoryId: 'passport', archive: true, expectedRevision: 2 });
    await until(async () => (await phone.repo.categoryContext(bob, groupId)).categories.some((c) => c.categoryId === 'passport' && c.archived), 'archived category');

    await revokeAccess(db, ctx(alice), { operationId: randomUUID(), groupId, targetUid: bob });
    await until(async () => (await phone.groups.homeCards(bob))[0]?.revoked === true, 'revocation');
    expect(await phone.groups.activeGroupIds(bob)).toEqual([]);
    // The kept copy stays readable until the user removes it.
    expect((await phone.groups.homeCards(bob))[0].totalMinor).toBe(1350_00);
    expect(await phone.groups.removeFromPhone(bob, groupId)).toEqual({ ok: true });
    expect(await phone.groups.homeCards(bob)).toEqual([]);
    // Only the per-group listeners lose access; the access listener never errors.
    expect(phone.errors.filter((e) => e.startsWith('access'))).toEqual([]);
  } finally {
    phone.listeners.stop();
  }
});

test('a group removed from this phone is not brought back by the listener', async () => {
  const groupId = randomUUID();
  const carol = `carol-${groupId.slice(0, 8)}`;
  await createGroup(db, ctx(carol), {
    operationId: randomUUID(), groupId, name: 'Flat', groupCurrencyCode: 'USD',
    accountingTimeZone: 'America/Chicago', accountingStartDate: '2026-10-01',
    participants: [{ participantId: 'a', displayName: 'Carol' }],
  });
  const phone = await phoneOf(carol);
  try {
    await until(async () => (await phone.groups.homeCards(carol)).length === 1, 'group');
    await phone.groups.removeFromPhone(carol, groupId);
    phone.listeners.refresh();
    const before = phone.changes();
    await until(async () => phone.changes() > before, 'refresh applied');
    await new Promise((r) => setTimeout(r, 300));
    expect(await phone.groups.homeCards(carol)).toEqual([]);
    expect(await phone.groups.membershipState(carol, groupId)).toBe('REMOVED');
  } finally {
    phone.listeners.stop();
  }
});
