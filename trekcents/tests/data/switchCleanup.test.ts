// Review 11-07 #4: item memory, expense drafts and payment handles live outside SQLite under keys that carry no
// account. If erasing them fails, the switch must fail closed: the new account's credential stays uncommitted and the
// journal stays, so the next attempt (or launch) retries the cleanup. Dismissing tray notifications stays best effort.
import { createRepo } from '../../src/data/repo';
import { beginSwitch, finishSwitch, reconcileProfile, SwitchCleanupError, type Credentials, type SwitchDeps } from '../../src/data/wipe';
import { openTestDb, seedGroup, testDeps } from './harness';

const mockClearAllItems = jest.fn(async () => undefined);
const mockClearAllDrafts = jest.fn(async () => undefined);
const mockClearPayHandles = jest.fn(async () => undefined);
const mockDismissNotifications = jest.fn(async () => undefined);
jest.mock('../../src/data/cloud', () => ({ cloudCredentials: () => null }));
jest.mock('../../src/data/pushNative', () => ({ dismissNotifications: () => mockDismissNotifications() }));
jest.mock('../../src/data/captureDrafts', () => ({ createCaptureRepo: () => ({ purgeOrphans: async () => 0 }) }));
jest.mock('../../src/data/captureFiles', () => ({ nativeCaptureFiles: {} }));
jest.mock('../../src/data/receiptFiles', () => ({ nativeReceiptFiles: {} }));
jest.mock('../../src/data/receipts', () => ({ sweepReceiptFiles: async () => undefined }));
jest.mock('../../src/features/expenses/itemStore', () => ({ clearAllItems: () => mockClearAllItems() }));
jest.mock('../../src/features/expenses/entryDraft', () => ({ clearAllDrafts: () => mockClearAllDrafts() }));
jest.mock('../../src/features/settings/payHandles', () => ({ clearPayHandles: () => mockClearPayHandles() }));
jest.mock('../../src/share/state', () => ({ clearShareState: async () => undefined }));
// eslint-disable-next-line import/first
import { nativeSwitchDeps } from '../../src/features/app/switchDeps';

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

async function recoveringPhone() {
  const db = await openTestDb();
  await seedGroup(createRepo(db, testDeps()));
  const creds = fakeCredentials('old');
  const deps = (): SwitchDeps => ({ ...nativeSwitchDeps(db, () => 1_000_000), credentials: creds });
  await reconcileProfile(deps(), null);
  await beginSwitch(db, 'recover', 'old');
  creds.staged = 'acct'; // the server answered: B's credential is staged
  return { db, creds, deps };
}
const journal = async (db: Awaited<ReturnType<typeof openTestDb>>) =>
  (await db.getFirstAsync<{ value: string }>("SELECT value FROM profile WHERE key = 'switch'", []))?.value;

beforeEach(() => { for (const f of [mockClearAllItems, mockClearAllDrafts, mockClearPayHandles, mockDismissNotifications]) f.mockReset().mockResolvedValue(undefined); });

describe.each([
  ['item memory', mockClearAllItems],
  ['expense drafts', mockClearAllDrafts],
  ['payment handles', mockClearPayHandles],
])('failing to erase %s', (_name, failing) => {
  test('blocks the switch and keeps the journal; a later retry finishes it', async () => {
    const { db, creds, deps } = await recoveringPhone();
    failing.mockRejectedValueOnce(new Error('storage full'));

    await expect(finishSwitch(deps())).rejects.toBeInstanceOf(SwitchCleanupError);
    expect(creds).toMatchObject({ current: 'old', staged: 'acct' }); // B's credential is not committed
    expect(await journal(db)).toBeDefined();
    // The other stores were still tried, so as little as possible is left behind.
    for (const f of [mockClearAllItems, mockClearAllDrafts, mockClearPayHandles]) expect(f).toHaveBeenCalled();

    // Next launch (or tapping again): the cleanup succeeds and the switch completes.
    expect(await reconcileProfile(deps(), null)).toEqual({ uid: 'acct', wiped: true });
    expect(creds).toMatchObject({ current: 'acct', staged: null });
    expect(await journal(db)).toBeUndefined();
  });
});

test('a failure to dismiss notifications does not block the switch', async () => {
  const { db, creds, deps } = await recoveringPhone();
  mockDismissNotifications.mockRejectedValueOnce(new Error('no permission'));
  expect(await finishSwitch(deps())).toEqual({ uid: 'acct', switched: true });
  expect(creds).toMatchObject({ current: 'acct', staged: null });
  expect(await journal(db)).toBeUndefined();
});
