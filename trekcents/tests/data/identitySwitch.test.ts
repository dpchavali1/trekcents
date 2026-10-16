// Identity phase 1 item 8: every identity change is a journaled wipe-then-switch, and nothing local is shown
// until the database's recorded account matches the signed-in one (I9).
import { createRepo } from '../../src/data/repo';
import { beginSwitch, claimProfile, finishSwitch, reconcileProfile, type Credentials, type SwitchDeps } from '../../src/data/wipe';
import { signInWithEmail } from '../../src/data/emailAuth';
import { openTestDb, seedGroup, testDeps, type TestDb } from './harness';

// Two secure-store slots, as on the phone: the committed credential and one staged by recovery.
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

async function phone(uid: string | null) {
  const db = await openTestDb();
  const repo = createRepo(db, testDeps());
  await seedGroup(repo);
  const creds = fakeCredentials(uid);
  const cleanup = jest.fn(async () => undefined);
  const deps = (d: TestDb = db): SwitchDeps => ({ db: d, credentials: creds, cleanup });
  await reconcileProfile(deps(), null); // first launch records the owner
  return { db, creds, cleanup, deps };
}
const groupsOn = async (db: TestDb) => (await db.getAllAsync<{ group_id: string }>('SELECT group_id FROM groups', [])).map((r) => r.group_id);

describe('8. journaled wipe-then-switch', () => {
  test('crash between the server committing recovery and the local wipe: restart finishes the switch before anything renders', async () => {
    const { db, creds, cleanup, deps } = await phone('old');
    await beginSwitch(db, 'recover', 'old');
    creds.staged = 'acct'; // the server answered and the new credential reached its slot; then the app died
    const path = db.path; db.kill();

    const reopened = await openTestDb(path);
    expect(await reconcileProfile(deps(reopened), null)).toEqual({ uid: 'acct', wiped: true });
    expect(await groupsOn(reopened)).toEqual([]);
    expect(creds).toMatchObject({ current: 'acct', staged: null });
    expect(cleanup).toHaveBeenCalled();
    // A second restart has nothing left to do.
    expect(await reconcileProfile(deps(reopened), null)).toEqual({ uid: 'acct', wiped: false });
  });

  test('crash before the recovery response arrived keeps the original account and its data', async () => {
    const { db, deps } = await phone('old');
    await beginSwitch(db, 'recover', 'old');
    expect(await reconcileProfile(deps(), null)).toEqual({ uid: 'old', wiped: false });
    expect(await groupsOn(db)).toEqual(['g1']);
    expect(await finishSwitch(deps())).toEqual({ uid: 'old', switched: false }); // the journal is gone
  });

  test('a completed recovery wipes first and commits the credential last', async () => {
    const { db, creds, deps } = await phone('old');
    await beginSwitch(db, 'recover', 'old');
    creds.staged = 'acct';
    const order: string[] = [];
    const commit = creds.commitStaged;
    creds.commitStaged = async () => { order.push(`commit with ${(await groupsOn(db)).length} groups`); await commit(); };
    expect(await finishSwitch(deps())).toEqual({ uid: 'acct', switched: true });
    expect(order).toEqual(['commit with 0 groups']);
  });

  test('crash during reset finishes on restart: data, credential and owner all go', async () => {
    const { db, creds, deps } = await phone('old');
    await beginSwitch(db, 'reset', 'old');
    expect(await reconcileProfile(deps(), null)).toEqual({ uid: null, wiped: true });
    expect(await groupsOn(db)).toEqual([]);
    expect(creds.current).toBeNull();
  });

  test('a database recorded for another account is never shown to this one', async () => {
    const { db, creds, cleanup, deps } = await phone('alice');
    creds.current = 'bob'; // no journal explains it
    expect(await reconcileProfile(deps(), null)).toEqual({ uid: 'bob', wiped: true });
    expect(await groupsOn(db)).toEqual([]);
    expect(cleanup).toHaveBeenCalled();
  });

  test('a lost credential does not leave the last account\'s data on screen', async () => {
    const { db, creds, deps } = await phone('alice');
    creds.current = null;
    expect(await reconcileProfile(deps(), null)).toEqual({ uid: null, wiped: true });
    expect(await groupsOn(db)).toEqual([]);
  });

  test('anonymous local drafts are adopted by the first sign-in, at once or on the next launch', async () => {
    const { db, creds, deps } = await phone(null);
    await claimProfile(db, 'first');
    creds.current = 'first';
    expect(await reconcileProfile(deps(), null)).toEqual({ uid: 'first', wiped: false });
    expect(await groupsOn(db)).toEqual(['g1']);
    const again = await phone(null);
    again.creds.current = 'second'; // registered, then the app died before recording it
    expect(await reconcileProfile(again.deps(), null)).toEqual({ uid: 'second', wiped: false });
    expect(await groupsOn(again.db)).toEqual(['g1']);
    await claimProfile(again.db, 'someone-else'); // only an unowned database can be claimed
    expect(await reconcileProfile(again.deps(), null)).toEqual({ uid: 'second', wiped: false });
  });

  test('an install from before profile records keeps its data for the account it has', async () => {
    const db = await openTestDb();
    await seedGroup(createRepo(db, testDeps()));
    const deps: SwitchDeps = { db, credentials: fakeCredentials('old'), cleanup: async () => undefined };
    expect(await reconcileProfile(deps, null)).toEqual({ uid: 'old', wiped: false });
    expect(await groupsOn(db)).toEqual(['g1']);
  });

  test('no cloud configured: the local uid owns the data', async () => {
    const db = await openTestDb();
    await seedGroup(createRepo(db, testDeps()));
    const deps: SwitchDeps = { db, credentials: null, cleanup: async () => undefined };
    expect(await reconcileProfile(deps, 'local')).toEqual({ uid: 'local', wiped: false });
    expect(await reconcileProfile(deps, 'local')).toEqual({ uid: 'local', wiped: false });
  });
});

// Identity isolation 2.4: email sign-in stages a session and finishes through the same journal.
describe('2.4 email sign-in through the switch journal', () => {
  const client = (creds: ReturnType<typeof fakeCredentials>, uid: string | null, fail?: Error) => ({
    start: async () => undefined,
    verify: async () => {
      if (uid) creds.staged = uid; // the server answered and the session reached the staged slot
      if (fail) throw fail;
      return uid as string;
    },
  });

  test('a different account: the old data is wiped before the new session is committed', async () => {
    const { db, creds, cleanup, deps } = await phone('old');
    expect(await signInWithEmail(deps(), client(creds, 'acct'), 'A@Example.test', '123456', 'old')).toBe('acct');
    expect(await groupsOn(db)).toEqual([]);
    expect(cleanup).toHaveBeenCalled();
    expect(creds).toMatchObject({ current: 'acct', staged: null });
    expect(await reconcileProfile(deps(), null)).toEqual({ uid: 'acct', wiped: false });
  });

  test('the same account (a device account that enrolled this email) keeps its data', async () => {
    const { db, creds, cleanup, deps } = await phone('same');
    expect(await signInWithEmail(deps(), client(creds, 'same'), 'a@example.test', '123456', 'same')).toBe('same');
    expect(await groupsOn(db)).toEqual(['g1']);
    expect(cleanup).not.toHaveBeenCalled();
  });

  test('a phone with no account: its anonymous drafts become the signed-in account’s', async () => {
    const { db, creds, cleanup, deps } = await phone(null);
    expect(await signInWithEmail(deps(), client(creds, 'acct'), 'a@example.test', '123456', null)).toBe('acct');
    expect(await groupsOn(db)).toEqual(['g1']);
    expect(cleanup).not.toHaveBeenCalled();
    expect(await reconcileProfile(deps(), null)).toEqual({ uid: 'acct', wiped: false });
  });

  test('a wrong code changes nothing and leaves no journal', async () => {
    const { db, creds, deps } = await phone('old');
    const bad = Object.assign(new Error('bad code'), { code: 'unauthenticated' });
    await expect(signInWithEmail(deps(), client(creds, null, bad), 'a@example.test', '000000', 'old')).rejects.toBe(bad);
    expect(await groupsOn(db)).toEqual(['g1']);
    expect(creds.current).toBe('old');
    expect(await db.getAllAsync('SELECT key FROM profile WHERE key = ?', ['switch'])).toEqual([]);
  });

  test('crash after the session was staged: restart finishes the switch before anything renders', async () => {
    const { db, creds, deps } = await phone('old');
    await beginSwitch(db, 'signin', 'old');
    creds.staged = 'acct';
    const path = db.path; db.kill();
    const reopened = await openTestDb(path);
    expect(await reconcileProfile(deps(reopened), null)).toEqual({ uid: 'acct', wiped: true });
    expect(await groupsOn(reopened)).toEqual([]);
    expect(creds.current).toBe('acct');
  });
});
