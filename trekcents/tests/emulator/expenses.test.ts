/**
 * @jest-environment node
 */
// T07: expense commands against the Firestore emulator. Each "phone" is a
// real SQLite file (tests/data/harness) with the real repo, sync worker and
// transport; its callable is the handler run as that user, with switches
// for "offline" and "response lost after the server committed".
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import type { CommandContext } from '../../functions/src/command';
import { createExpense, deleteExpense, updateExpense } from '../../functions/src/expenses';
import { addParticipant, createGroup, revokeAccess, updateParticipant } from '../../functions/src/groups';
import { createInvite, redeemInvite } from '../../functions/src/invites';
import { createOutboxSend, type Call } from '../../src/data/expenseTransport';
import { createRepo, type ExpenseInput } from '../../src/data/repo';
import { syncPass } from '../../src/data/sync';
import type { GroupDoc, ParticipantDoc } from '../../src/domain/schema';
import { expenseInput, openTestDb, testDeps } from '../data/harness';

let app: App;
let db: Firestore;
const clock = new Date('2026-10-05T06:00:00Z');
const ctx = (uid: string): CommandContext => ({ auth: { uid }, ip: '10.0.7.1', now: clock });

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return (e as { details?: { code: string } }).details?.code ?? String(e);
  }
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run via npm run test:emulator');
  app = initializeApp({ projectId: 'demo-trekcents' }, 'expenses-test');
  db = getFirestore(app);
});
afterAll(() => deleteApp(app));

const HANDLERS: Record<string, (db: Firestore, ctx: CommandContext, data: unknown) => Promise<unknown>> = {
  v2CreateExpense: createExpense,
  v2UpdateExpense: updateExpense,
  v2DeleteExpense: deleteExpense,
  v2AddParticipant: addParticipant,
  v2UpdateParticipant: updateParticipant,
};

const netError = (code: string) => Object.assign(new Error(code), { code });

// Owner `alice-*` with participants a, b from 2026-10-01 (the harness fixture
// dates), plus an editor `bob-*` who joined by invite.
async function trip() {
  const groupId = randomUUID();
  const alice = `alice-${groupId.slice(0, 8)}`;
  const bob = `bob-${groupId.slice(0, 8)}`;
  await createGroup(db, ctx(alice), {
    operationId: randomUUID(),
    groupId,
    name: 'Goa',
    groupCurrencyCode: 'INR',
    accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: '2026-10-01',
    participants: [
      { participantId: 'a', displayName: 'Asha' },
      { participantId: 'b', displayName: 'Bala' },
    ],
  });
  const { token } = (await createInvite(db, ctx(alice), { groupId })) as { token: string };
  await redeemInvite(db, ctx(bob), { token });
  return { groupId, alice, bob };
}

async function phone(uid: string, groupId: string) {
  const local = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(local, deps);
  const plain = <T>(v: unknown) => JSON.parse(JSON.stringify(v)) as T;
  const refresh = async () => {
    const g = db.doc(`v2groups/${groupId}`);
    await repo.upsertServerGroup(groupId, plain<GroupDoc>((await g.get()).data()));
    for (const p of (await g.collection('participants').get()).docs) await repo.upsertServerParticipant(groupId, plain<ParticipantDoc>(p.data()));
    for (const e of (await g.collection('expenses').get()).docs) await repo.upsertServerExpense(plain(e.data()));
  };
  await refresh();

  const net = { mode: 'up' as 'up' | 'offline' | 'lose-response' };
  const call: Call = async (name, data) => {
    if (net.mode === 'offline') throw netError('functions/unavailable');
    const result = await HANDLERS[name](db, ctx(uid), data);
    if (net.mode === 'lose-response') throw netError('functions/deadline-exceeded');
    return result;
  };
  const sync = async () => {
    deps.clock.t += 10 * 60_000; // past any backoff
    return syncPass(local, { uid, send: createOutboxSend(call), now: deps.now, random: () => 0.5 });
  };
  const view = async (expenseId: string) => (await repo.listExpenses(uid, groupId)).find((v) => v.expense.expenseId === expenseId);
  const input = (expenseId: string, minor: number, more: Partial<ExpenseInput> = {}) =>
    expenseInput(expenseId, minor, { groupId, ...more });
  return { repo, net, sync, view, input, refresh };
}

const serverExpenses = async (groupId: string) => (await db.collection(`v2groups/${groupId}/expenses`).get()).docs.map((d) => d.data());
const ledger = async (groupId: string) => (await db.collection(`v2groups/${groupId}/operations`).get()).docs.map((d) => d.data());

describe('T10: offline participant changes precede dependent expenses', () => {
  test('add Dev offline, sync an expense paid by Dev, then share earlier costs', async () => {
    const { groupId, alice } = await trip();
    const p = await phone(alice, groupId);
    await p.repo.addParticipant(alice, groupId, {
      participantId: 'dev', displayName: 'Dev', joiningPolicy: 'PROSPECTIVE', effectiveFromDate: '2026-10-04',
    }, 'op-dev');
    await p.repo.addExpense(alice, p.input('dev-expense', 30000, {
      payerParticipantId: 'dev', expenseDate: '2026-10-04',
    }), 'op-dev-expense');
    p.net.mode = 'offline';
    await p.sync();
    expect(await serverExpenses(groupId)).toHaveLength(0);
    expect((await db.doc(`v2groups/${groupId}/participants/dev`).get()).exists).toBe(false);
    p.net.mode = 'up';
    await p.sync();
    await p.sync();
    expect(await p.view('dev-expense')).toMatchObject({ status: 'SYNCED' });
    expect((await db.doc(`v2groups/${groupId}/participants/dev`).get()).data()).toMatchObject({
      displayName: 'Dev', joiningPolicy: 'PROSPECTIVE', revision: 1,
    });
    expect(await serverExpenses(groupId)).toHaveLength(1);
    await p.repo.updateParticipant(alice, groupId, { participantId: 'dev', joiningPolicy: 'RETROACTIVE' }, 'op-dev-earlier');
    expect(await p.sync()).toMatchObject({ synced: 1, failed: 0 });
    expect((await db.doc(`v2groups/${groupId}/participants/dev`).get()).data()).toMatchObject({
      joiningPolicy: 'RETROACTIVE', revision: 2,
    });
    expect((await p.repo.listParticipants(alice, groupId)).find((v) => v.participant.participantId === 'dev')).toMatchObject({ status: 'SYNCED' });
  });
});

describe('AT-020: restore network and retry a queued expense', () => {
  test('offline, then a lost response, then success: exactly one server expense and the phone shows Synced', async () => {
    const { groupId, alice } = await trip();
    const p = await phone(alice, groupId);
    await p.repo.addExpense(alice, p.input('e1', 1200_00), 'op-e1');

    p.net.mode = 'offline';
    expect(await p.sync()).toMatchObject({ synced: 0, failed: 1 });
    expect(await serverExpenses(groupId)).toHaveLength(0);
    expect(await p.view('e1')).toMatchObject({ status: 'WAITING' });

    p.net.mode = 'lose-response'; // server commits, phone never hears back
    await p.sync();
    expect(await serverExpenses(groupId)).toHaveLength(1);
    expect(await p.view('e1')).toMatchObject({ status: 'WAITING' });

    p.net.mode = 'up';
    expect(await p.sync()).toMatchObject({ synced: 1, failed: 0 });
    const docs = await serverExpenses(groupId);
    expect(docs).toHaveLength(1);
    expect(docs[0]).toMatchObject({ expenseId: 'e1', revision: 1, clientOperationId: 'op-e1', deletedAt: null, createdByUid: alice });
    expect((await ledger(groupId)).filter((o) => o.type === 'createExpense')).toHaveLength(1);
    expect(await p.view('e1')).toMatchObject({ status: 'SYNCED', serverRevision: 1 });
  });

  test('two phones creating different expenses offline both land, once each', async () => {
    const { groupId, alice, bob } = await trip();
    const [pa, pb] = await Promise.all([phone(alice, groupId), phone(bob, groupId)]);
    await pa.repo.addExpense(alice, pa.input('ea', 500_00), 'op-a');
    await pb.repo.addExpense(bob, pb.input('eb', 700_00, { payerParticipantId: 'b' }), 'op-b');
    await Promise.all([pa.sync(), pb.sync(), pa.sync()]);
    expect((await serverExpenses(groupId)).map((e) => e.expenseId).sort()).toEqual(['ea', 'eb']);
  });
});

describe('AT-021: two phones update the same expense', () => {
  async function bothHaveE1() {
    const t = await trip();
    const pa = await phone(t.alice, t.groupId);
    await pa.repo.addExpense(t.alice, pa.input('e1', 1000_00), 'op-create');
    await pa.sync();
    const pb = await phone(t.bob, t.groupId); // bob's cache starts from the server
    return { ...t, pa, pb };
  }

  test('the second edit is a conflict: kept on the phone with the server version, never silently overwritten', async () => {
    const { groupId, alice, bob, pa, pb } = await bothHaveE1();
    await pa.repo.updateExpense(alice, pa.input('e1', 1100_00), 'op-alice');
    await pb.repo.updateExpense(bob, pb.input('e1', 1500_00, { description: 'Dinner + drinks' }), 'op-bob');

    expect(await pa.sync()).toMatchObject({ synced: 1 });
    expect(await pb.sync()).toMatchObject({ synced: 0, failed: 1 });

    const [server] = await serverExpenses(groupId);
    expect(server).toMatchObject({ revision: 2, convertedGroupAmountMinor: 1100_00, updatedByUid: alice });
    expect(await pb.view('e1')).toMatchObject({
      status: 'NEEDS_ATTENTION',
      reason: 'This expense changed on another phone',
      serverRevision: 2, // the server version is recorded for the conflict sheet
      expense: { convertedGroupAmountMinor: 1500_00, description: 'Dinner + drinks' },
    });
    // A plain retry is re-evaluated, not replayed, and still conflicts.
    await pb.repo.retryOperation(bob, 'op-bob');
    await pb.sync();
    expect((await pb.view('e1'))?.status).toBe('NEEDS_ATTENTION');

    // "Review mine": resend against revision 2.
    await pb.repo.retryOperation(bob, 'op-bob', { rebase: true });
    expect(await pb.sync()).toMatchObject({ synced: 1 });
    expect((await serverExpenses(groupId))[0]).toMatchObject({ revision: 3, convertedGroupAmountMinor: 1500_00, updatedByUid: bob });
    expect(await pb.view('e1')).toMatchObject({ status: 'SYNCED', serverRevision: 3 });
  });

  test('"Use latest" discards my edit and shows the other phone\'s version', async () => {
    const { groupId, alice, bob, pa, pb } = await bothHaveE1();
    await pa.repo.updateExpense(alice, pa.input('e1', 1100_00), 'op-alice');
    await pb.repo.updateExpense(bob, pb.input('e1', 1500_00), 'op-bob');
    await pa.sync();
    await pb.sync();
    await pb.repo.useLatest(bob, 'op-bob');
    expect(await pb.view('e1')).toMatchObject({ status: 'SYNCED', expense: { convertedGroupAmountMinor: 1100_00 } });
    expect((await serverExpenses(groupId))[0]).toMatchObject({ revision: 2 });
  });

  test('simultaneous updates at the same revision: the transaction lets exactly one through', async () => {
    const { groupId, alice, bob, pa } = await bothHaveE1();
    const body = (amount: number) => ({
      operationId: randomUUID(),
      groupId,
      expectedRevision: 1,
      expense: (({ groupId: _g, ...rest }) => rest)(pa.input('e1', amount)),
    });
    const codes = await Promise.all([
      codeOf(updateExpense(db, ctx(alice), body(1100_00))),
      codeOf(updateExpense(db, ctx(bob), body(1500_00))),
    ]);
    expect(codes.sort()).toEqual(['CONFLICT', 'OK']);
    expect((await serverExpenses(groupId))[0]).toMatchObject({ revision: 2 });
  });

  test('edit vs delete: deletion wins, is explained, and a retry never resurrects it', async () => {
    const { groupId, alice, bob, pa, pb } = await bothHaveE1();
    await pa.repo.deleteExpense(alice, groupId, 'e1', 'op-del');
    await pb.repo.updateExpense(bob, pb.input('e1', 1500_00), 'op-bob');
    await pa.sync();
    await pb.sync();
    await pb.repo.retryOperation(bob, 'op-bob', { rebase: true });
    await pb.sync();

    expect((await serverExpenses(groupId))[0]).toMatchObject({ revision: 2, convertedGroupAmountMinor: 1000_00 });
    expect((await serverExpenses(groupId))[0].deletedAt).not.toBeNull();
    expect(await pb.view('e1')).toMatchObject({ status: 'NEEDS_ATTENTION', reason: 'This expense was deleted', serverRevision: 2 });
    await pb.repo.useLatest(bob, 'op-bob');
    expect(await pb.view('e1')).toMatchObject({ status: 'SYNCED', deleted: true });
  });

  test('a delete based on an older revision still wins; deleting twice is fine', async () => {
    const { groupId, alice, bob, pa, pb } = await bothHaveE1();
    await pa.repo.updateExpense(alice, pa.input('e1', 1100_00), 'op-alice');
    await pa.sync(); // server at revision 2; bob's phone still shows revision 1
    await pb.repo.deleteExpense(bob, groupId, 'e1', 'op-del-bob');
    await pb.sync();
    await pa.repo.deleteExpense(alice, groupId, 'e1', 'op-del-alice');
    await pa.sync();
    expect(await pa.view('e1')).toMatchObject({ status: 'SYNCED', deleted: true });
    expect(await pb.view('e1')).toMatchObject({ status: 'SYNCED', deleted: true });
    expect((await serverExpenses(groupId))[0]).toMatchObject({ revision: 3, updatedByUid: bob });
  });
});

describe('AT-034: offline write after membership revocation', () => {
  test('kept on the phone as failed, with an explanation and its data still exportable', async () => {
    const { groupId, alice, bob } = await trip();
    const pb = await phone(bob, groupId);
    await pb.repo.addExpense(bob, pb.input('e1', 800_00, { payerParticipantId: 'b' }), 'op-bob');
    await revokeAccess(db, ctx(alice), { operationId: randomUUID(), groupId, targetUid: bob });

    expect(await pb.sync()).toMatchObject({ synced: 0, failed: 1 });
    await pb.repo.retryOperation(bob, 'op-bob'); // "Try again" can't get around it
    await pb.sync();

    expect(await serverExpenses(groupId)).toHaveLength(0);
    expect(await pb.view('e1')).toMatchObject({
      status: 'NEEDS_ATTENTION',
      reason: expect.stringContaining('access to this group was removed'),
      expense: { convertedGroupAmountMinor: 800_00 },
    });
    const [row] = await pb.repo.listOperations(bob);
    expect(row).toMatchObject({ state: 'NEEDS_ATTENTION', last_error_code: 'PERMISSION_DENIED' });
    expect(JSON.parse(row.payload_json)).toMatchObject({ expenseId: 'e1', description: 'Dinner' }); // export source
    expect(await pb.repo.pendingOperationCount(bob)).toBe(1); // sign-out must warn
  });
});

describe('server-side validation inside the transaction (spec 8.3)', () => {
  const create = (groupId: string, expense: object, operationId: string = randomUUID()) => ({ operationId, groupId, expense });
  const fields = (groupId: string, id: string, more: Partial<ExpenseInput> = {}) => {
    const { groupId: _g, ...rest } = expenseInput(id, 1000_00, { groupId, ...more });
    return rest;
  };

  test('payer-date rule, unknown people, wrong conversion and unknown custom category are refused', async () => {
    const { groupId, alice } = await trip();
    await addParticipant(db, ctx(alice), {
      operationId: randomUUID(), groupId, participantId: 'd', displayName: 'Dev',
      joiningPolicy: 'PROSPECTIVE', effectiveFromDate: '2026-10-04',
    });
    const send = (more: Partial<ExpenseInput>) => codeOf(createExpense(db, ctx(alice), create(groupId, fields(groupId, randomUUID(), more))));
    expect(await send({ payerParticipantId: 'd' })).toBe('PAYER_BEFORE_JOIN');
    expect(await send({ payerParticipantId: 'd', expenseDate: '2026-10-04' })).toBe('OK');
    expect(await send({ payerParticipantId: 'zz' })).toBe('INVALID_ARGUMENT');
    expect(await send({ splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['a', 'zz'] })).toBe('INVALID_ARGUMENT');
    expect(await send({ splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['b', 'd'] })).toBe('OK');
    expect(await send({ convertedGroupAmountMinor: 999_99 })).toBe('INVALID_ARGUMENT');
    expect(await send({ categoryId: 'my-custom', categorySource: 'CUSTOM' })).toBe('INVALID_ARGUMENT');
  });

  test('roles, revocation and replays', async () => {
    const { groupId, alice } = await trip();
    const viewer = `viewer-${groupId.slice(0, 8)}`;
    const { token } = (await createInvite(db, ctx(alice), { groupId, role: 'viewer' })) as { token: string };
    await redeemInvite(db, ctx(viewer), { token });
    expect(await codeOf(createExpense(db, ctx(viewer), create(groupId, fields(groupId, 'v1'))))).toBe('ROLE_FORBIDDEN');
    expect(await codeOf(createExpense(db, ctx('stranger'), create(groupId, fields(groupId, 's1'))))).toBe('ACCESS_DENIED');

    const req = create(groupId, fields(groupId, 'e1'), 'op-1');
    const first = await createExpense(db, ctx(alice), req);
    expect(await createExpense(db, ctx(alice), req)).toEqual(first);
    expect(await codeOf(createExpense(db, ctx(alice), create(groupId, fields(groupId, 'e1', { description: 'Lunch' }), 'op-1')))).toBe(
      'OPERATION_REUSED',
    );
    // Same expense id under a new operation: a conflict, not a second expense.
    expect(await codeOf(createExpense(db, ctx(alice), create(groupId, fields(groupId, 'e1'))))).toBe('CONFLICT');
    expect(await serverExpenses(groupId)).toHaveLength(1);
    const audit = (await db.collection(`v2groups/${groupId}/audit`).where('type', '==', 'EXPENSE_CREATED').get()).size;
    expect(audit).toBe(1);
  });

  test('active-expense queries see created docs (deletedAt written as null)', async () => {
    const { groupId, alice } = await trip();
    await createExpense(db, ctx(alice), create(groupId, fields(groupId, 'e1')));
    await createExpense(db, ctx(alice), create(groupId, fields(groupId, 'e2')));
    await deleteExpense(db, ctx(alice), { operationId: randomUUID(), groupId, expenseId: 'e2', expectedRevision: 1 });
    const active = await db.collection(`v2groups/${groupId}/expenses`).where('deletedAt', '==', null).orderBy('expenseDate').get();
    expect(active.docs.map((d) => d.id)).toEqual(['e1']);
  });
});
