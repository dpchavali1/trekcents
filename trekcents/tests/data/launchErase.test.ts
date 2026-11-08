// Hardening open item 4: the erase an interrupted switch or deletion left behind fails again at launch (storage error,
// or the dev fault switch). Boot must not fail (the Boot error screen): it runs as no account, keeps the journal, and
// ErasePendingGate retries the same launch step. Real SQLite and journal; credentials and cleanup are faked.
import { createRepo } from '../../src/data/repo';
import { beginSwitch, launchProfile, reconcileProfile, SwitchCleanupError, type Credentials, type SwitchDeps } from '../../src/data/wipe';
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
  const creds = fakeCredentials('old');
  const erase = { fails: 0 };
  const deps = (d: TestDb): SwitchDeps => ({
    db: d, credentials: creds,
    cleanup: async () => { if (erase.fails > 0) { erase.fails -= 1; throw new SwitchCleanupError(new Error('disk')); } },
  });
  await reconcileProfile(deps(db), null);
  return { db, creds, erase, deps };
}
const groupsOn = async (db: TestDb) => (await db.getAllAsync<{ group_id: string }>('SELECT group_id FROM groups', [])).length;
const journal = (db: TestDb) => db.getFirstAsync<{ value: string }>("SELECT value FROM profile WHERE key = 'switch'", []);

test('a recovery whose erase fails at launch runs as no account, keeps the staged one, and finishes on retry', async () => {
  const { db, creds, erase, deps } = await phone();
  await beginSwitch(db, 'recover', 'old');
  creds.staged = 'new';
  erase.fails = 1;

  expect(await launchProfile(deps(db), null)).toEqual({ uid: null, eraseFailed: true });
  expect(await journal(db)).not.toBeNull(); // still journaled: the retry finishes it
  expect(creds).toMatchObject({ current: 'old', staged: 'new' }); // not committed, not forgotten

  expect(await launchProfile(deps(db), null)).toEqual({ uid: 'new', eraseFailed: false });
  expect(await journal(db)).toBeNull();
  expect(await groupsOn(db)).toBe(0);
  expect(creds).toMatchObject({ current: 'new', staged: null });
});

test('a deletion whose erase fails at launch stays gated until the erase works, then runs signed out', async () => {
  const { db, creds, erase, deps } = await phone();
  await beginSwitch(db, 'reset', 'old'); // what account deletion journals before erasing
  erase.fails = 2;
  expect(await launchProfile(deps(db), null)).toEqual({ uid: null, eraseFailed: true });
  expect(await launchProfile(deps(db), null)).toEqual({ uid: null, eraseFailed: true });
  expect(creds.current).toBe('old'); // only forgotten once the data is gone
  expect(await launchProfile(deps(db), null)).toEqual({ uid: null, eraseFailed: false });
  expect(creds.current).toBeNull();
  expect(await groupsOn(db)).toBe(0);
});

test("another account's data with no journal: a failed erase gates too", async () => {
  const { db, creds, erase, deps } = await phone();
  creds.current = 'other'; // credential replaced outside a switch
  erase.fails = 1;
  expect(await launchProfile(deps(db), null)).toEqual({ uid: null, eraseFailed: true });
  expect(await launchProfile(deps(db), null)).toEqual({ uid: 'other', eraseFailed: false });
  expect(await groupsOn(db)).toBe(0);
});

test('any other boot failure still fails boot', async () => {
  const { db, deps } = await phone();
  const broken: SwitchDeps = { ...deps(db), cleanup: async () => { throw new Error('not an erase failure'); } };
  await beginSwitch(db, 'reset', 'old');
  await expect(launchProfile(broken, null)).rejects.toThrow('not an erase failure');
});
