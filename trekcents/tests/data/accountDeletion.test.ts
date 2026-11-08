// Hardening step 4: account deletion interrupted between asking the server and erasing this phone. Real SQLite (killed and
// reopened), real journal (./wipe) and deletion steps; the server call and the secure-store slots are faked.
import { requestDeletion, type DeleteAccountCall } from '../../src/data/accountDeletion';
import { createRepo } from '../../src/data/repo';
import { pendingDeletion, reconcileProfile, type Credentials, type SwitchDeps } from '../../src/data/wipe';
import { openTestDb, seedGroup, testDeps, type TestDb } from './harness';

function fakeCredentials(current: string | null) {
  const c = {
    current, staged: null as string | null,
    currentUid: async () => c.current,
    stagedUid: async () => c.staged,
    commitStaged: async () => { if (c.staged) c.current = c.staged; c.staged = null; },
    forget: async () => { c.current = null; c.staged = null; },
  };
  return c satisfies Credentials;
}

async function phone() {
  const db = await openTestDb();
  await seedGroup(createRepo(db, testDeps()));
  const creds = fakeCredentials('acct');
  const deps = (d: TestDb): SwitchDeps => ({ db: d, credentials: creds, cleanup: async () => undefined });
  await reconcileProfile(deps(db), null);
  return { db, creds, deps };
}
const groupsOn = async (db: TestDb) => (await db.getAllAsync<{ group_id: string }>('SELECT group_id FROM groups', [])).length;
const answer = (r: Awaited<ReturnType<DeleteAccountCall>>): DeleteAccountCall => async () => r;
const flush = () => new Promise((r) => setTimeout(r, 0));

test('killed while the server deletes: the next launch still knows, and AUTH_REQUIRED on the retry erases the phone', async () => {
  const { db, creds, deps } = await phone();
  void requestDeletion(db, 'acct', () => new Promise(() => {}), ['g9']); // the answer never arrives
  await flush();
  const path = db.path; db.kill();

  const reopened = await openTestDb(path);
  expect(await reconcileProfile(deps(reopened), null)).toEqual({ uid: 'acct', wiped: false });
  expect(await pendingDeletion(reopened)).toEqual({ ownerlessGroupIds: ['g9'] });

  // The server had deleted it: this phone's credential is refused. That is the answer, not an error to show.
  const calls: (string[] | undefined)[] = [];
  const gone: DeleteAccountCall = async (ids) => { calls.push(ids); return { ok: false, code: 'AUTH_REQUIRED' }; };
  expect(await requestDeletion(reopened, 'acct', gone, ['g9'])).toEqual({ kind: 'deleted' });
  expect(calls).toEqual([['g9']]);
  expect(await pendingDeletion(reopened)).toBeNull();

  // Killed again before the erase: the reset journal finishes it at launch, and the deletion is never asked again.
  reopened.kill();
  const third = await openTestDb(path);
  expect(await reconcileProfile(deps(third), null)).toEqual({ uid: null, wiped: true });
  expect(await groupsOn(third)).toBe(0);
  expect(creds.current).toBeNull();
  expect(await pendingDeletion(third)).toBeNull();
});

test('no answer keeps the journal; a refusal or the ownerless question drops it and erases nothing', async () => {
  const { db } = await phone();
  expect(await requestDeletion(db, 'acct', answer({ ok: false, code: 'OFFLINE' }))).toEqual({ kind: 'unsure' });
  expect(await pendingDeletion(db)).toEqual({ ownerlessGroupIds: [] });
  expect(await requestDeletion(db, 'acct', async () => { throw new Error('500'); })).toEqual({ kind: 'unsure' });
  expect(await pendingDeletion(db)).not.toBeNull();

  expect(await requestDeletion(db, 'acct', answer({ ok: false, code: 'BALANCE_NOT_ZERO' }))).toEqual({ kind: 'refused', code: 'BALANCE_NOT_ZERO' });
  expect(await pendingDeletion(db)).toBeNull();

  const groups = [{ groupId: 'g1', name: 'Trip' }];
  expect(await requestDeletion(db, 'acct', answer({ ok: true, value: { ownerless: groups } }))).toEqual({ kind: 'ownerless', groups });
  expect(await pendingDeletion(db)).toBeNull();
  expect(await groupsOn(db)).toBe(1);
});
