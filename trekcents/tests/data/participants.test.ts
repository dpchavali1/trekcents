// Participant changes through the outbox (T10, spec 3.3, 6.2): Add person and
// "Share earlier costs too" are saved on this phone first, shown at once,
// sent before the group's later expenses, and refused changes are kept.
import { createGroupStore } from '../../src/data/groups';
import { createRepo } from '../../src/data/repo';
import { syncPass, type OutboundOp, type Send, type SendResult } from '../../src/data/sync';
import { participantRequest } from '../../src/data/expenseTransport';
import type { ParticipantDoc } from '../../src/domain/schema';
import { expenseInput, GROUP, openTestDb, seedGroup, START, testDeps } from './harness';

const U = 'u1';

async function setup() {
  const db = await openTestDb();
  const deps = testDeps();
  const repo = createRepo(db, deps);
  const groups = createGroupStore(db, repo, deps);
  await seedGroup(repo);
  await groups.upsertMembership(U, GROUP, 'owner', false);
  return { db, deps, repo, groups };
}

// Mirrors v2AddParticipant / v2UpdateParticipant results.
function serverDoc(op: OutboundOp, revision: number, prev?: ParticipantDoc): ParticipantDoc {
  const p = op.payload as Partial<ParticipantDoc>;
  const base = prev ?? ({ isActive: true, addedAt: 1, addedByUid: U, updatedAt: 1, updatedByUid: U } as ParticipantDoc);
  const doc = { ...base, ...p, revision } as ParticipantDoc;
  if (doc.joiningPolicy === 'RETROACTIVE') doc.effectiveFromDate = START;
  return doc;
}

function recordingServer() {
  const calls: OutboundOp[] = [];
  const docs = new Map<string, ParticipantDoc>();
  const send: Send = async (op): Promise<SendResult> => {
    calls.push(op);
    if (op.entityType === 'expense') return { kind: 'ok', revision: 1, doc: { ...(op.payload as object), revision: 1 } };
    const prev = docs.get(op.entityId);
    const revision = (prev?.revision ?? 0) + 1;
    if (op.opType === 'update' && prev && op.expectedRevision !== prev.revision) {
      return { kind: 'failed', failure: { kind: 'conflict', message: 'This person was changed on another phone' }, server: { revision: prev.revision, doc: prev } };
    }
    const doc = serverDoc(op, revision, prev);
    docs.set(op.entityId, doc);
    return { kind: 'ok', revision, doc };
  };
  return { calls, docs, send };
}

const dee = { participantId: 'd', displayName: 'Dev', joiningPolicy: 'PROSPECTIVE' as const, effectiveFromDate: '2026-10-04' };

test('Add person offline: shown at once as waiting, counted in shares, then synced', async () => {
  const { db, deps, repo, groups } = await setup();
  await repo.addExpense(U, expenseInput('cab', 2000_00, { expenseDate: '2026-10-04' }), 'op-e1');
  await repo.addParticipant(U, GROUP, dee, 'op-p1');
  // Paid by Dev: must not reach the server before Dev does.
  await repo.addExpense(U, expenseInput('tea', 300_00, { expenseDate: '2026-10-05', payerParticipantId: 'd' }), 'op-e2');

  const [dev] = (await repo.listParticipants(U, GROUP)).filter((v) => v.participant.participantId === 'd');
  expect(dev).toMatchObject({ status: 'WAITING', participant: { displayName: 'Dev', effectiveFromDate: '2026-10-04', revision: 0 } });
  expect((await groups.groupDetail(U, GROUP))!.participants.map((p) => p.displayName)).toEqual(['A', 'B', 'Dev']);
  // Dev shares the Day-4 cab with A and B (pending totals, AT-044).
  const dash = await repo.groupDashboard(U, GROUP);
  expect(dash.summary.people.get('d')!.shareMinor).toBe(66666 + 10000);

  // The connection drops when Dev is sent.
  const server = recordingServer();
  const flaky: Send = (op) => (op.entityType === 'participant' ? Promise.resolve({ kind: 'failed', failure: { kind: 'offline' } }) : server.send(op));
  await syncPass(db, { uid: U, send: flaky, now: deps.now, random: () => 0 });
  // The cab (queued before Dev) went; Dev's tea waits for Dev.
  expect(server.calls.map((c) => c.entityId)).toEqual(['cab']);

  const up = recordingServer();
  deps.clock.t += 10 * 60_000; // past the offline backoff
  await syncPass(db, { uid: U, send: up.send, now: deps.now, random: () => 0 });
  expect(up.calls.map((c) => `${c.entityType}:${c.entityId}`)).toEqual(['participant:d', 'expense:tea']);
  const after = (await repo.listParticipants(U, GROUP)).find((v) => v.participant.participantId === 'd')!;
  expect(after).toMatchObject({ status: 'SYNCED', participant: { revision: 1 } });
  expect(await db.getAllAsync('SELECT * FROM participant_local', [])).toEqual([]);
});

test('a rename queued behind an unsent add chains on the add’s revision', async () => {
  const { db, deps, repo } = await setup();
  await repo.addParticipant(U, GROUP, dee, 'op-p1');
  await repo.updateParticipant(U, GROUP, { participantId: 'd', displayName: 'Devika' }, 'op-p2');
  const ops = await repo.listOperations(U);
  expect(ops.map((o) => o.expected_revision)).toEqual([0, null]);
  expect((await repo.listParticipants(U, GROUP)).map((v) => v.participant.displayName)).toEqual(['A', 'B', 'Devika']);

  const server = recordingServer();
  await syncPass(db, { uid: U, send: server.send, now: deps.now, random: () => 0 });
  expect(server.calls.map((c) => [c.opType, c.expectedRevision])).toEqual([['create', 0], ['update', 1]]);
  expect(server.docs.get('d')).toMatchObject({ displayName: 'Devika', revision: 2 });
});

test('"Share earlier costs too" starts automatic sharing at the group start on this phone at once', async () => {
  const { repo } = await setup();
  await repo.addParticipant(U, GROUP, dee, 'op-p1');
  await repo.updateParticipant(U, GROUP, { participantId: 'd', joiningPolicy: 'RETROACTIVE' }, 'op-p2');
  const dev = (await repo.listParticipants(U, GROUP)).find((v) => v.participant.participantId === 'd')!;
  expect(dev.participant).toMatchObject({ joiningPolicy: 'RETROACTIVE', effectiveFromDate: START });
});

test('a join date before the group started is refused before anything is saved', async () => {
  const { repo } = await setup();
  await expect(repo.addParticipant(U, GROUP, { ...dee, effectiveFromDate: '2026-09-01' }, 'op-p1')).rejects.toThrow(/before the group started/);
  expect(await repo.pendingOperationCount(U)).toBe(0);
});

test('a refused rename is kept with its reason; Discard restores the server version', async () => {
  const { db, deps, repo } = await setup();
  await repo.updateParticipant(U, GROUP, { participantId: 'a', displayName: 'Asha' }, 'op-p1');
  const send: Send = async () => ({
    kind: 'failed',
    failure: { kind: 'conflict', message: 'This person was changed on another phone' },
    server: { revision: 2, doc: { participantId: 'a', displayName: 'Aarti', effectiveFromDate: START, joiningPolicy: 'RETROACTIVE', revision: 2 } },
  });
  await syncPass(db, { uid: U, send, now: deps.now, random: () => 0 });
  const a = (await repo.listParticipants(U, GROUP)).find((v) => v.participant.participantId === 'a')!;
  expect(a).toMatchObject({ status: 'NEEDS_ATTENTION', reason: 'This person was changed on another phone', participant: { displayName: 'Asha' } });

  await repo.useLatest(U, a.attentionOperationId!);
  const back = (await repo.listParticipants(U, GROUP)).find((v) => v.participant.participantId === 'a')!;
  expect(back).toMatchObject({ status: 'SYNCED', participant: { displayName: 'Aarti' } });
});

test('another account’s unsent people are not shown', async () => {
  const { repo, groups } = await setup();
  await repo.addParticipant('u2', GROUP, dee, 'op-p1');
  expect((await groups.groupDetail(U, GROUP))!.participants).toHaveLength(2);
});

test('participant requests carry only the command fields', () => {
  const op = (opType: 'create' | 'update', payload: object): OutboundOp => ({
    clientOperationId: 'op1', uid: U, groupId: GROUP, entityType: 'participant', entityId: 'd', opType, payload,
    contentHash: 'h', expectedRevision: opType === 'create' ? 0 : 3,
  });
  expect(participantRequest(op('create', dee))).toEqual({
    name: 'v2AddParticipant',
    data: { operationId: 'op1', groupId: GROUP, ...dee },
  });
  expect(participantRequest(op('update', { participantId: 'd', joiningPolicy: 'RETROACTIVE' }))).toEqual({
    name: 'v2UpdateParticipant',
    data: { operationId: 'op1', groupId: GROUP, participantId: 'd', joiningPolicy: 'RETROACTIVE', expectedRevision: 3 },
  });
});
