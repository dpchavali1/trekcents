/**
 * @jest-environment node
 */
// AT-023 / AT-024 / AT-025 against the Firestore + Storage emulators.
// Run with `npm run test:emulator` (needs JDK 21).
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { ref, getBytes, uploadString } from 'firebase/storage';

const G = 'group-a';
let env: RulesTestEnvironment;

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-trekcents',
    // Hosts come from the env vars `firebase emulators:exec` sets.
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
    storage: { rules: readFileSync('storage.rules', 'utf8') },
  });
});
afterAll(() => env.cleanup());

beforeEach(async () => {
  await env.clearFirestore();
  await env.clearStorage();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const access = (uid: string, role: string, extra = {}) =>
      setDoc(doc(db, `v2groups/${G}/access/${uid}`), { uid, role, revision: 1, ...extra });
    await setDoc(doc(db, `v2groups/${G}`), { name: 'Goa', revision: 1 });
    await access('owner', 'owner');
    await access('editor', 'editor');
    await access('viewer', 'viewer');
    await access('gone', 'editor', { revokedAt: new Date() });
    await setDoc(doc(db, `v2groups/${G}/expenses/e1`), { description: 'Taxi', revision: 1 });
    await setDoc(doc(db, `v2groups/${G}/participants/p1`), { displayName: 'Asha', revision: 1 });
    await setDoc(doc(db, `v2groups/${G}/invites/i1`), { tokenHash: 'abc', revision: 1 });
    await setDoc(doc(db, `v2groups/${G}/operations/o1`), { status: 'DONE' });
    await setDoc(doc(db, `v2groups/${G}/audit/a1`), { type: 'x' });
    await setDoc(doc(db, `legacyMap/ABCD1234`), { groupId: G });
    await uploadString(ref(ctx.storage(), `receipts/${G}/r1.jpg`), 'jpeg-bytes');
  });
});

const as = (uid: string | null) =>
  uid ? env.authenticatedContext(uid).firestore() : env.unauthenticatedContext().firestore();
const storageAs = (uid: string | null) =>
  uid ? env.authenticatedContext(uid).storage() : env.unauthenticatedContext().storage();

describe('members can read (spec 3.5)', () => {
  test.each(['owner', 'editor', 'viewer'])('%s reads group, expenses, participants', async (uid) => {
    const db = as(uid);
    await assertSucceeds(getDoc(doc(db, `v2groups/${G}`)));
    await assertSucceeds(getDocs(collection(db, `v2groups/${G}/expenses`)));
    await assertSucceeds(getDocs(collection(db, `v2groups/${G}/participants`)));
    await assertSucceeds(getDocs(collection(db, `v2groups/${G}/access`)));
    await assertSucceeds(getBytes(ref(storageAs(uid), `receipts/${G}/r1.jpg`)));
  });
});

describe('AT-023 unauthenticated / guessed id / no leak', () => {
  test('unauthenticated user reads nothing', async () => {
    const db = as(null);
    await assertFails(getDoc(doc(db, `v2groups/${G}`)));
    await assertFails(getDocs(collection(db, `v2groups/${G}/expenses`)));
    await assertFails(getDoc(doc(db, `v2groups/${G}/access/owner`)));
    await assertFails(getBytes(ref(storageAs(null), `receipts/${G}/r1.jpg`)));
  });

  test('signed-in outsider with the real group id reads nothing', async () => {
    const db = as('stranger');
    await assertFails(getDoc(doc(db, `v2groups/${G}`)));
    await assertFails(getDocs(collection(db, `v2groups/${G}/expenses`)));
    await assertFails(getDoc(doc(db, `v2groups/${G}/expenses/e1`)));
    await assertFails(getDocs(collection(db, `v2groups/${G}/access`)));
    await assertFails(getBytes(ref(storageAs('stranger'), `receipts/${G}/r1.jpg`)));
  });

  test('guessed id: missing group and real group are both just "denied"', async () => {
    const db = as('stranger');
    await assertFails(getDoc(doc(db, 'v2groups/guessed-id')));
    await assertFails(getDoc(doc(db, `v2groups/${G}`)));
  });

  test('nobody can list groups', async () => {
    await assertFails(getDocs(collection(as('owner'), 'v2groups')));
  });

  test('invites, operations, audit and legacyMap are server-only, even for the owner', async () => {
    const db = as('owner');
    await assertFails(getDoc(doc(db, `v2groups/${G}/invites/i1`)));
    await assertFails(getDocs(collection(db, `v2groups/${G}/invites`)));
    await assertFails(getDoc(doc(db, `v2groups/${G}/operations/o1`)));
    await assertFails(getDoc(doc(db, `v2groups/${G}/audit/a1`)));
    await assertFails(getDoc(doc(db, 'legacyMap/ABCD1234')));
  });

  test('a user can read only their own users/{uid}', async () => {
    await assertSucceeds(getDoc(doc(as('editor'), 'users/editor')));
    await assertFails(getDoc(doc(as('editor'), 'users/owner')));
  });

  test('Home lists only my own access docs across groups (collection-group)', async () => {
    const mine = query(collectionGroup(as('editor'), 'access'), where('uid', '==', 'editor'));
    expect((await assertSucceeds(getDocs(mine))).size).toBe(1);
    await assertFails(getDocs(query(collectionGroup(as('editor'), 'access'), where('uid', '==', 'owner'))));
    await assertFails(getDocs(collectionGroup(as('editor'), 'access')));
    await assertFails(getDocs(collectionGroup(as('owner'), 'invites')));
  });
});

describe('AT-024 viewer cannot write (and nobody writes directly)', () => {
  test.each(['viewer', 'editor', 'owner'])('%s direct writes are denied', async (uid) => {
    const db = as(uid);
    await assertFails(setDoc(doc(db, `v2groups/${G}/expenses/new`), { description: 'x' }));
    await assertFails(updateDoc(doc(db, `v2groups/${G}/expenses/e1`), { description: 'y' }));
    await assertFails(deleteDoc(doc(db, `v2groups/${G}/expenses/e1`)));
    await assertFails(
      updateDoc(doc(db, `v2groups/${G}/participants/p1`), { effectiveFromDate: '2026-01-01' }),
    );
    await assertFails(updateDoc(doc(db, `v2groups/${G}/access/${uid}`), { role: 'owner' }));
    await assertFails(setDoc(doc(db, `v2groups/${G}`), { name: 'mine' }));
    await assertFails(uploadString(ref(storageAs(uid), `receipts/${G}/r2.jpg`), 'x'));
  });

  test('viewer cannot grant itself access to another group', async () => {
    await assertFails(setDoc(doc(as('viewer'), 'v2groups/other/access/viewer'), { role: 'owner' }));
  });
});

describe('V1 coexistence (ADR-004): legacy rules unchanged until cutover', () => {
  test('V1 app can still read a legacy group by code without auth', async () => {
    await env.withSecurityRulesDisabled((ctx) =>
      setDoc(doc(ctx.firestore(), 'groups/ABCD1234'), { name: 'Old', members: ['A', 'B'] }),
    );
    await assertSucceeds(getDoc(doc(as(null), 'groups/ABCD1234')));
    await assertFails(getDocs(collection(as(null), 'groups')));
  });
});

describe('AT-025 revoked editor', () => {
  test('revoked user reads nothing, but can see its own access doc says revoked', async () => {
    const db = as('gone');
    await assertFails(getDoc(doc(db, `v2groups/${G}`)));
    await assertFails(getDocs(collection(db, `v2groups/${G}/expenses`)));
    await assertFails(getDocs(collection(db, `v2groups/${G}/access`)));
    await assertFails(getBytes(ref(storageAs('gone'), `receipts/${G}/r1.jpg`)));
    const own = await assertSucceeds(getDoc(doc(db, `v2groups/${G}/access/gone`)));
    expect(own.data()?.revokedAt).toBeTruthy();
  });

  test('revocation mid-session takes effect on the next read', async () => {
    const db = as('editor');
    await assertSucceeds(getDoc(doc(db, `v2groups/${G}/expenses/e1`)));
    await env.withSecurityRulesDisabled((ctx) =>
      updateDoc(doc(ctx.firestore(), `v2groups/${G}/access/editor`), { revokedAt: new Date() }),
    );
    await assertFails(getDoc(doc(db, `v2groups/${G}/expenses/e1`)));
    await assertFails(getBytes(ref(storageAs('editor'), `receipts/${G}/r1.jpg`)));
  });
});
