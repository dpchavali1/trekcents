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
  expect(await pendingDeletion(reopened, 'acct')).toEqual({ uid: 'acct', ownerlessGroupIds: ['g9'] });

  // The server had deleted it: this phone's credential is refused. That is the answer, not an error to show.
  const calls: (string[] | undefined)[] = [];
  const gone: DeleteAccountCall = async (ids) => { calls.push(ids); return { ok: false, code: 'AUTH_REQUIRED' }; };
  expect(await requestDeletion(reopened, 'acct', gone, ['g9'])).toEqual({ kind: 'deleted' });
  expect(calls).toEqual([['g9']]);
  expect(await pendingDeletion(reopened, 'acct')).toBeNull();

  // Killed again before the erase: the reset journal finishes it at launch, and the deletion is never asked again.
  reopened.kill();
  const third = await openTestDb(path);
  expect(await reconcileProfile(deps(third), null)).toEqual({ uid: null, wiped: true });
  expect(await groupsOn(third)).toBe(0);
  expect(creds.current).toBeNull();
  expect(await pendingDeletion(third, 'acct')).toBeNull();
});

test('no answer keeps the journal; a refusal or the ownerless question drops it and erases nothing', async () => {
  const { db } = await phone();
  expect(await requestDeletion(db, 'acct', answer({ ok: false, code: 'OFFLINE' }))).toEqual({ kind: 'unsure' });
  expect(await pendingDeletion(db, 'acct')).toEqual({ uid: 'acct', ownerlessGroupIds: [] });
  expect(await requestDeletion(db, 'acct', async () => { throw new Error('500'); })).toEqual({ kind: 'unsure' });
  expect(await pendingDeletion(db, 'acct')).not.toBeNull();

  expect(await requestDeletion(db, 'acct', answer({ ok: false, code: 'BALANCE_NOT_ZERO' }))).toEqual({ kind: 'refused', code: 'BALANCE_NOT_ZERO' });
  expect(await pendingDeletion(db, 'acct')).toBeNull();

  const groups = [{ groupId: 'g1', name: 'Trip' }];
  expect(await requestDeletion(db, 'acct', answer({ ok: true, value: { ownerless: groups } }))).toEqual({ kind: 'ownerless', groups });
  expect(await pendingDeletion(db, 'acct')).toBeNull();
  expect(await groupsOn(db)).toBe(1);

  // Money still open: refused, with the groups named, and nothing on the phone erased.
  expect(await requestDeletion(db, 'acct', answer({ ok: true, value: { ownerless: null, unsettled: groups } })))
    .toEqual({ kind: 'refused', code: 'BALANCE_NOT_ZERO', groups });
  expect(await pendingDeletion(db, 'acct')).toBeNull();
  expect(await groupsOn(db)).toBe(1);
});

// Review of #136, P1: the journal survives identity switches, so a retry must never run as another account.
test('a deletion journaled for one account is never replayed for another', async () => {
  const { db } = await phone();
  expect(await requestDeletion(db, 'acct', answer({ ok: false, code: 'OFFLINE' }))).toEqual({ kind: 'unsure' });
  expect(await pendingDeletion(db, 'other')).toBeNull(); // read as another account: dropped, not handed over
  expect(await pendingDeletion(db, 'acct')).toBeNull();
  // A journal with no account recorded can't be attributed to anyone, so it is dropped too.
  await db.runAsync("INSERT INTO profile (key, value) VALUES ('deleting', ?)", [JSON.stringify({ ownerlessGroupIds: [] })]);
  expect(await pendingDeletion(db, 'acct')).toBeNull();
  expect(await db.getFirstAsync("SELECT value FROM profile WHERE key = 'deleting'", [])).toBeNull();
});

// Review of #136, P2: once the server confirmed, a storage failure while re-journaling must still report it deleted, so
// the caller erases (or shows the erase gate) instead of carrying on as the deleted account.
test('the server deleted it but the reset journal cannot be written: still deleted, deletion journal kept', async () => {
  const { db } = await phone();
  const failing = new Proxy(db, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (prop !== 'runAsync') return typeof v === 'function' ? v.bind(target) : v;
      return (sql: string, params: unknown[]) => (params?.[0] === 'switch' ? Promise.reject(new Error('disk full')) : v.call(target, sql, params));
    },
  });
  expect(await requestDeletion(failing, 'acct', answer({ ok: true, value: { ownerless: null } }))).toEqual({ kind: 'deleted' });
  // Left in place: if the erase can't run either, the next launch asks again and AUTH_REQUIRED finishes it.
  expect(await pendingDeletion(db, 'acct')).not.toBeNull();
});
