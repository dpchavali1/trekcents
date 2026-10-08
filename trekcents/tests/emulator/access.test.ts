/**
 * @jest-environment node
 */
// The Admin SDK bypasses rules, so the functions-side guard must deny the
// same cases on its own (AT-023/024/025, server half). Firestore emulator.
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { OWNER, READ, WRITE, requireAccess } from '../../functions/src/access';

const G = 'group-a';
let app: App;
let db: Firestore;

beforeAll(() => {
  // Set by `firebase emulators:exec` from firebase.json.
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run via npm run test:emulator');
  app = initializeApp({ projectId: 'demo-trekcents' }, 'guard-test');
  db = getFirestore(app);
});
afterAll(() => deleteApp(app));

beforeEach(async () => {
  await fetch(
    `http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-trekcents/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  const access = (uid: string, role: string, extra = {}) =>
    db.doc(`v2groups/${G}/access/${uid}`).set({ uid, role, revision: 1, ...extra });
  await access('owner', 'owner');
  await access('editor', 'editor');
  await access('viewer', 'viewer');
  await access('gone', 'editor', { revokedAt: new Date() });
});

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return 'ALLOWED';
  } catch (e) {
    // HttpsError: a callable client sees `details` as-is.
    expect(e).toHaveProperty('httpErrorCode');
    return (e as { details: { code: string } }).details.code;
  }
}

const check = (uid: string | null, roles = WRITE, groupId = G) =>
  codeOf(requireAccess(db, uid ? { uid } : undefined, groupId, roles));

test('AT-023: no auth, outsider and guessed group are denied alike', async () => {
  expect(await check(null)).toBe('AUTH_REQUIRED');
  expect(await check('stranger')).toBe('ACCESS_DENIED');
  expect(await check('stranger', READ, 'guessed-id')).toBe('ACCESS_DENIED');
  expect(await check('owner', READ, '../../legacyMap/X')).toBe('INVALID_ARGUMENT');
});

test('AT-024: viewer may read but not write', async () => {
  expect(await check('viewer', READ)).toBe('ALLOWED');
  expect(await check('viewer', WRITE)).toBe('ROLE_FORBIDDEN');
});

test('spec 3.5: editor writes; owner-only actions are owner-only', async () => {
  expect(await check('editor', WRITE)).toBe('ALLOWED');
  expect(await check('editor', OWNER)).toBe('ROLE_FORBIDDEN');
  expect(await check('owner', OWNER)).toBe('ALLOWED');
});

test('AT-025: revoked editor is denied, and revocation applies to the next call', async () => {
  expect(await check('gone', READ)).toBe('ACCESS_REVOKED');
  expect(await check('editor', WRITE)).toBe('ALLOWED');
  await db.doc(`v2groups/${G}/access/editor`).update({ revokedAt: new Date() });
  expect(await check('editor', WRITE)).toBe('ACCESS_REVOKED');
});

test('inside a transaction the check reads the same doc the write depends on', async () => {
  const result = await db.runTransaction(async (tx) => {
    const a = await requireAccess(db, { uid: 'editor' }, G, WRITE, tx);
    tx.set(db.doc(`v2groups/${G}/expenses/e1`), { by: a.uid });
    return a.role;
  });
  expect(result).toBe('editor');
});
