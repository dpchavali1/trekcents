// A participant who left keeps leftDate through local storage, and offline balances use it (same maths as the server).
import { createRepo } from '../../src/data/repo';
import type { ParticipantDoc } from '../../src/domain/schema';
import { expenseInput, GROUP, openTestDb, seedGroup, testDeps } from './harness';

test('leftDate survives storage; later expenses skip the person, earlier ones still count them', async () => {
  const db = await openTestDb();
  const repo = createRepo(db, testDeps());
  await seedGroup(repo);
  const [a, b] = (await repo.listParticipants('u1', GROUP)).map((v) => v.participant);
  const left: ParticipantDoc = { ...b, leftDate: '2026-10-05', revision: 2 };
  await repo.upsertServerParticipant(GROUP, left);
  expect((await repo.listParticipants('u1', GROUP)).find((v) => v.participant.participantId === 'b')!.participant.leftDate).toBe('2026-10-05');

  await repo.addExpense('u1', expenseInput('e1', 1000, { expenseDate: '2026-10-02' }), 'op1'); // both share
  await repo.addExpense('u1', expenseInput('e2', 600, { expenseDate: '2026-10-06' }), 'op2'); // only A
  const people = (await repo.groupDashboard('u1', GROUP)).summary.people;
  expect(people.get(a.participantId)!.shareMinor).toBe(500 + 600);
  expect(people.get('b')!.shareMinor).toBe(500);
});
