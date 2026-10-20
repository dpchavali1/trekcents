// Pre-release audit repros (NOT committed; expected to FAIL on 3209dee).
import { migrate } from '../../src/data/db';
import { CAPTURE_MAX_DRAFTS, CAPTURE_RETENTION_MS, createCaptureRepo } from '../../src/data/captureDrafts';
import { openTestDb, testDeps } from './harness';
import { fakeCaptureFiles } from './captureFiles';

test('AUDIT-1: drafts past 30 days are hidden from the list, so they must not fill the cap while the process stays alive', async () => {
  const db = await openTestDb();
  await migrate(db);
  const deps = testDeps({ t: 5_000_000 });
  const repo = createCaptureRepo(db, fakeCaptureFiles({ now: deps.clock.t }), deps);
  for (let i = 0; i < CAPTURE_MAX_DRAFTS; i++) {
    expect((await repo.create({ ownerUid: 'u1', source: 'PASTE', candidate: { description: `d${i}` }, dedupeKey: `k${i}` })).ok).toBe(true);
  }
  deps.clock.t += CAPTURE_RETENTION_MS + 1000; // app stays suspended/alive 30+ days: purgeExpired only runs at launch
  expect(await repo.count('u1')).toBe(0); // the Inbox UI shows empty...
  const r = await repo.create({ ownerUid: 'u1', source: 'PASTE', candidate: { description: 'new' }, dedupeKey: 'new' });
  expect(r.ok).toBe(true); // ...but the save is refused with CAP_COUNT ("Inbox is full")
});
