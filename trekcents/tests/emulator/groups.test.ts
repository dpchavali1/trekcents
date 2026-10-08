/**
 * @jest-environment node
 */
// T06 server half: group, participant, access and invite commands against the
// Firestore emulator. Two users ("alice" creates, "bob" joins by invite) act
// as the two clients; bob's reads go through Security Rules, and the
// join-date fixtures (AT-004–009) are computed from what the server stored.
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { collection, getDocs, getDoc, doc as clientDoc } from 'firebase/firestore';
import { readFileSync } from 'node:fs';
import type { Expense, Participant } from '../../src/domain/allocate';
import { splitParticipantIds } from '../../src/domain/allocate';
import type { CommandContext } from '../../functions/src/command';
import { addParticipant, createGroup, revokeAccess, updateParticipant } from '../../functions/src/groups';
import { createInvite, redeemInvite, redeemLegacyCode, revokeInvite } from '../../functions/src/invites';

const G = 'trip-1';
const START = '2026-11-01'; // Day 1
const day = (n: number) => `2026-11-${String(n).padStart(2, '0')}`;

let app: App;
let db: Firestore;
let env: RulesTestEnvironment;
let clock: Date;
let opSeq = 0;
const op = () => `op-${++opSeq}`;
const ctx = (uid: string | null, ip = '10.0.0.1'): CommandContext => ({
  auth: uid ? { uid } : undefined,
  ip,
  now: clock,
});

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return (e as { details?: { code: string } }).details?.code ?? String(e);
  }
}

async function details(p: Promise<unknown>) {
  try {
    await p;
  } catch (e) {
    return (e as { details: Record<string, unknown> }).details;
  }
  throw new Error('expected a rejection');
}

beforeAll(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run via npm run test:emulator');
  app = initializeApp({ projectId: 'demo-trekcents' }, 'groups-test');
  db = getFirestore(app);
  env = await initializeTestEnvironment({
    projectId: 'demo-trekcents',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});
afterAll(async () => {
  await env.cleanup();
  await deleteApp(app);
});

const baseGroup = () => ({
  operationId: op(),
  groupId: G,
  name: '  Goa Weekend ',
  groupCurrencyCode: 'INR',
  accountingTimeZone: 'Asia/Kolkata',
  accountingStartDate: START,
  participants: [
    { participantId: 'pA', displayName: 'Asha' },
    { participantId: 'pB', displayName: 'Bala' },
    { participantId: 'pC', displayName: 'Chitra' },
  ],
  creatorParticipantId: 'pA',
});

async function bobJoins(role?: 'editor' | 'viewer') {
  const inv = await createInvite(db, ctx('alice'), { groupId: G, ...(role && { role }) });
  return redeemInvite(db, ctx('bob'), { token: inv.token });
}

const participantsAs = async (uid: string) =>
  (await getDocs(collection(env.authenticatedContext(uid).firestore(), `v2groups/${G}/participants`))).docs.map(
    (d) => d.data() as Participant,
  );

beforeEach(async () => {
  await env.clearFirestore();
  clock = new Date('2026-11-01T09:00:00Z');
  await createGroup(db, ctx('alice'), baseGroup());
});

describe('create group (spec 3.1)', () => {
  test('creator is owner, linked to their participant; names trimmed; ISO exponent stored', async () => {
    const group = (await db.doc(`v2groups/${G}`).get()).data();
    expect(group).toMatchObject({ schemaVersion: 2, name: 'Goa Weekend', currencyExponent: 2, revision: 1 });
    const access = (await db.doc(`v2groups/${G}/access/alice`).get()).data()!;
    expect(access).toMatchObject({ role: 'owner', linkedParticipantId: 'pA' });
    const pA = (await db.doc(`v2groups/${G}/participants/pA`).get()).data()!;
    expect(pA).toMatchObject({ effectiveFromDate: START, joiningPolicy: 'PROSPECTIVE', claimedByUid: 'alice' });
    const audit = await db.collection(`v2groups/${G}/audit`).get();
    expect(audit.docs.map((d) => d.data().type)).toEqual(['GROUP_CREATED']);
  });

  test('replay of the same operation returns the same result; a different body is rejected', async () => {
    const req = { ...baseGroup(), groupId: 'trip-2' };
    const first = await createGroup(db, ctx('alice'), req);
    expect(await createGroup(db, ctx('alice'), req)).toEqual(first);
    expect(await codeOf(createGroup(db, ctx('alice'), { ...req, name: 'Other' }))).toBe('OPERATION_REUSED');
  });

  test('a taken group id looks like any inaccessible group', async () => {
    expect(await codeOf(createGroup(db, ctx('mallory'), { ...baseGroup(), groupId: G }))).toBe('ACCESS_DENIED');
  });

  test.each([
    ['unknown field', { extra: 1 }],
    ['bad currency', { groupCurrencyCode: 'XYZ' }],
    ['bad zone', { accountingTimeZone: 'Mars/Base' }],
    ['bad date', { accountingStartDate: '2026-02-30' }],
    ['empty name', { name: '   ' }],
    ['long name', { name: 'x'.repeat(61) }],
    ['no participants', { participants: [] }],
    ['duplicate participant ids', { participants: [{ participantId: 'p', displayName: 'a' }, { participantId: 'p', displayName: 'b' }] }],
    ['creator not a participant', { creatorParticipantId: 'nobody' }],
  ])('rejects %s', async (_, patch) => {
    expect(await codeOf(createGroup(db, ctx('alice'), { ...baseGroup(), groupId: 'g-bad', ...patch }))).toBe(
      'INVALID_ARGUMENT',
    );
  });

  test('unauthenticated create is refused', async () => {
    expect(await codeOf(createGroup(db, ctx(null), { ...baseGroup(), groupId: 'g-x' }))).toBe('AUTH_REQUIRED');
  });
});

describe('two clients: invite, join, add people mid-trip (AT-004–009 server side)', () => {
  // Seeded directly: expense commands are T07. Shapes match ExpenseDoc.
  const seedExpense = (e: Expense) => db.doc(`v2groups/${G}/expenses/${e.expenseId}`).set(e);
  const auto = (id: string, date: string, payer = 'pA'): Expense => ({
    expenseId: id,
    expenseDate: date,
    payerParticipantId: payer,
    splitMode: 'AUTO_ELIGIBLE',
    convertedGroupAmountMinor: 1200_00,
  });
  const splitOf = async (e: Expense, uid = 'bob') => splitParticipantIds(e, await participantsAs(uid), START);

  test('bob joins as editor and adds D on Day 4 and E on Day 6; alice sees the same', async () => {
    expect(await bobJoins()).toEqual({ groupId: G, role: 'editor', alreadyMember: false });
    const addD = await addParticipant(db, ctx('bob'), {
      operationId: op(),
      groupId: G,
      participantId: 'pD',
      displayName: 'Dev',
      joiningPolicy: 'PROSPECTIVE',
      effectiveFromDate: day(4),
    });
    expect(addD).toMatchObject({ revision: 1, doc: { effectiveFromDate: day(4), addedByUid: 'bob' } });
    await addParticipant(db, ctx('bob'), {
      operationId: op(),
      groupId: G,
      participantId: 'pE',
      displayName: 'Esha',
      joiningPolicy: 'PROSPECTIVE',
      effectiveFromDate: day(6),
    });

    // AT-004: a Day 3 expense created after D joined still excludes D.
    expect(await splitOf(auto('x3', day(3)))).toEqual(['pA', 'pB', 'pC']);
    // AT-005: E is out for Days 1–5 and in from Day 6, as seen by both clients.
    for (const uid of ['alice', 'bob']) {
      expect(await splitOf(auto('x5', day(5)), uid)).toEqual(['pA', 'pB', 'pC', 'pD']);
      expect(await splitOf(auto('x6', day(6)), uid)).toEqual(['pA', 'pB', 'pC', 'pD', 'pE']);
    }
  });

  test('AT-006/AT-008: "share earlier costs" recomputes automatic splits only', async () => {
    await bobJoins();
    await addParticipant(db, ctx('bob'), {
      operationId: op(),
      groupId: G,
      participantId: 'pD',
      displayName: 'Dev',
      joiningPolicy: 'PROSPECTIVE',
      effectiveFromDate: day(4),
    });
    const explicitAC: Expense = { ...auto('ac', day(2)), splitMode: 'EXPLICIT_EQUAL', explicitParticipantIds: ['pA', 'pC'] };
    const before = await splitOf(auto('x2', day(2)));
    expect(before).not.toContain('pD');

    const res = await updateParticipant(db, ctx('alice'), {
      operationId: op(),
      groupId: G,
      participantId: 'pD',
      expectedRevision: 1,
      joiningPolicy: 'RETROACTIVE',
    });
    expect(res).toMatchObject({ revision: 2, doc: { joiningPolicy: 'RETROACTIVE', effectiveFromDate: START } });
    expect(await splitOf(auto('x2', day(2)))).toEqual(['pA', 'pB', 'pC', 'pD']);
    expect(await splitOf(explicitAC)).toEqual(['pA', 'pC']);

    const audit = (await db.collection(`v2groups/${G}/audit`).where('type', '==', 'PARTICIPANT_JOIN_CHANGED').get()).docs;
    expect(audit.map((d) => d.data())).toEqual([
      expect.objectContaining({
        actorUid: 'alice',
        subjectId: 'pD',
        before: { joiningPolicy: 'PROSPECTIVE', effectiveFromDate: day(4) },
        after: { joiningPolicy: 'RETROACTIVE', effectiveFromDate: START },
      }),
    ]);
  });

  test('AT-007: a join date after an expense the person paid is rejected with that date', async () => {
    await seedExpense(auto('paid-by-B', day(3), 'pB'));
    await seedExpense({ ...auto('deleted', day(2), 'pB'), deletedAt: new Date() });
    const move = (date: string) =>
      updateParticipant(db, ctx('alice'), {
        operationId: op(),
        groupId: G,
        participantId: 'pB',
        expectedRevision: 1,
        effectiveFromDate: date,
      });
    expect(await details(move(day(5)))).toEqual({ code: 'PAYER_BEFORE_JOIN', date: day(3) });
    // Day 3 itself is fine: same-day expenses are included.
    expect(await move(day(3))).toMatchObject({ revision: 2, doc: { effectiveFromDate: day(3) } });
  });

  test('AT-007: join dates before the trip starts are refused', async () => {
    const add = addParticipant(db, ctx('alice'), {
      operationId: op(),
      groupId: G,
      participantId: 'pZ',
      displayName: 'Zed',
      joiningPolicy: 'PROSPECTIVE',
      effectiveFromDate: '2026-10-31',
    });
    expect(await codeOf(add)).toBe('INVALID_ARGUMENT');
  });

  test('AT-009: moving an expense from Day 5 to Day 3 drops the Day 4 joiner', async () => {
    await addParticipant(db, ctx('alice'), {
      operationId: op(),
      groupId: G,
      participantId: 'pD',
      displayName: 'Dev',
      joiningPolicy: 'PROSPECTIVE',
      effectiveFromDate: day(4),
    });
    const e = auto('e', day(5));
    expect(await splitOf(e, 'alice')).toContain('pD');
    expect(await splitOf({ ...e, expenseDate: day(3) }, 'alice')).not.toContain('pD');
  });

  test('stale revision → CONFLICT with the server version; rename is audited', async () => {
    const rename = (name: string, rev: number) =>
      updateParticipant(db, ctx('alice'), {
        operationId: op(),
        groupId: G,
        participantId: 'pC',
        expectedRevision: rev,
        displayName: name,
      });
    await rename('Chitra K', 1);
    const d = await details(rename('Chitra S', 1));
    expect(d).toMatchObject({ code: 'CONFLICT', server: { revision: 2, doc: { displayName: 'Chitra K' } } });
    const audit = (await db.collection(`v2groups/${G}/audit`).where('type', '==', 'PARTICIPANT_RENAMED').get()).docs;
    expect(audit[0].data()).toMatchObject({ before: { displayName: 'Chitra' }, after: { displayName: 'Chitra K' } });
  });

  test('replayed addParticipant (outbox retry) writes once and returns the same result', async () => {
    const req = {
      operationId: 'outbox-1',
      groupId: G,
      participantId: 'pD',
      displayName: 'Dev',
      joiningPolicy: 'PROSPECTIVE',
      effectiveFromDate: day(4),
    };
    const a = await addParticipant(db, ctx('alice'), req);
    clock = new Date('2026-11-04T10:00:00Z');
    expect(await addParticipant(db, ctx('alice'), req)).toEqual(a);
    expect((await db.collection(`v2groups/${G}/participants`).get()).size).toBe(4);
    // The same id with a different body is refused, not silently applied.
    expect(await codeOf(addParticipant(db, ctx('alice'), { ...req, displayName: 'Devan' }))).toBe('OPERATION_REUSED');
  });

  test('viewer cannot add people; inviting does not create a participant (spec 3.2)', async () => {
    await bobJoins('viewer');
    expect((await db.collection(`v2groups/${G}/participants`).get()).size).toBe(3);
    const add = addParticipant(db, ctx('bob'), {
      operationId: op(),
      groupId: G,
      participantId: 'pV',
      displayName: 'V',
      joiningPolicy: 'PROSPECTIVE',
      effectiveFromDate: day(2),
    });
    expect(await codeOf(add)).toBe('ROLE_FORBIDDEN');
  });

  test('participant quota', async () => {
    const batch = db.batch();
    for (let i = 3; i < 50; i++) batch.set(db.doc(`v2groups/${G}/participants/p${i}`), { participantId: `p${i}` });
    await batch.commit();
    const add = addParticipant(db, ctx('alice'), {
      operationId: op(),
      groupId: G,
      participantId: 'one-more',
      displayName: 'X',
      joiningPolicy: 'PROSPECTIVE',
      effectiveFromDate: day(2),
    });
    expect(await codeOf(add)).toBe('LIMIT_REACHED');
  });
});

describe('invites (spec 3.4, AT-023)', () => {
  const bobCanRead = async () => {
    try {
      await getDoc(clientDoc(env.authenticatedContext('bob').firestore(), `v2groups/${G}`));
      return true;
    } catch {
      return false;
    }
  };
  const noAccessDoc = async () => !(await db.doc(`v2groups/${G}/access/bob`).get()).exists;

  test('token is 128-bit base64url and only its hash is stored', async () => {
    const inv = await createInvite(db, ctx('alice'), { groupId: G });
    expect(inv.token).toMatch(/^[A-Za-z0-9_-]{22}$/);
    const stored = (await db.doc(`v2groups/${G}/invites/${inv.inviteId}`).get()).data()!;
    expect(JSON.stringify(stored)).not.toContain(inv.token);
    expect(stored).toMatchObject({ role: 'editor', maxUses: 10, uses: 0 });
    expect(inv.expiresAt - clock.getTime()).toBe(7 * 24 * 3600_000);
  });

  test('guessed, expired, revoked and used-up tokens all give INVITE_INVALID and no access', async () => {
    expect(await codeOf(redeemInvite(db, ctx('bob'), { token: 'A'.repeat(22) }))).toBe('INVITE_INVALID');

    const expiring = await createInvite(db, ctx('alice'), { groupId: G, ttlHours: 1 });
    clock = new Date(clock.getTime() + 3600_000);
    expect(await codeOf(redeemInvite(db, ctx('bob'), { token: expiring.token }))).toBe('INVITE_INVALID');

    const revoked = await createInvite(db, ctx('alice'), { groupId: G });
    await revokeInvite(db, ctx('alice'), { groupId: G, inviteId: revoked.inviteId });
    expect(await codeOf(redeemInvite(db, ctx('bob'), { token: revoked.token }))).toBe('INVITE_INVALID');

    const once = await createInvite(db, ctx('alice'), { groupId: G, maxUses: 1 });
    expect(await codeOf(redeemInvite(db, ctx('carol'), { token: once.token }))).toBe('OK');
    expect(await codeOf(redeemInvite(db, ctx('bob'), { token: once.token }))).toBe('INVITE_INVALID');

    expect(await noAccessDoc()).toBe(true);
    expect(await bobCanRead()).toBe(false);
  });

  test('unauthenticated redeem and malformed tokens are refused before any lookup', async () => {
    const inv = await createInvite(db, ctx('alice'), { groupId: G });
    expect(await codeOf(redeemInvite(db, ctx(null), { token: inv.token }))).toBe('AUTH_REQUIRED');
    expect(await codeOf(redeemInvite(db, ctx('bob'), { token: '../x' }))).toBe('INVALID_ARGUMENT');
  });

  test('redeeming twice is idempotent and uses one slot', async () => {
    const inv = await createInvite(db, ctx('alice'), { groupId: G, role: 'viewer' });
    expect(await redeemInvite(db, ctx('bob'), { token: inv.token })).toMatchObject({ role: 'viewer', alreadyMember: false });
    expect(await redeemInvite(db, ctx('bob'), { token: inv.token })).toMatchObject({ role: 'viewer', alreadyMember: true });
    expect((await db.doc(`v2groups/${G}/invites/${inv.inviteId}`).get()).data()!.uses).toBe(1);
    expect(await bobCanRead()).toBe(true);
  });

  test('editors invite within limits, never as owner; viewers cannot invite', async () => {
    await bobJoins();
    expect(await codeOf(createInvite(db, ctx('bob'), { groupId: G }))).toBe('OK');
    expect(await codeOf(createInvite(db, ctx('bob'), { groupId: G, maxUses: 11 }))).toBe('ROLE_FORBIDDEN');
    expect(await codeOf(createInvite(db, ctx('bob'), { groupId: G, ttlHours: 24 * 8 }))).toBe('ROLE_FORBIDDEN');
    expect(await codeOf(createInvite(db, ctx('alice'), { groupId: G, ttlHours: 24 * 30 }))).toBe('OK');
    expect(await codeOf(createInvite(db, ctx('alice'), { groupId: G, role: 'owner' }))).toBe('INVALID_ARGUMENT');
    const v = await createInvite(db, ctx('alice'), { groupId: G, role: 'viewer' });
    await redeemInvite(db, ctx('vic'), { token: v.token });
    expect(await codeOf(createInvite(db, ctx('vic'), { groupId: G }))).toBe('ROLE_FORBIDDEN');
  });

  test("editors revoke only their own invites; a removed editor's invites stop working", async () => {
    await bobJoins();
    const alices = await createInvite(db, ctx('alice'), { groupId: G });
    const bobs = await createInvite(db, ctx('bob'), { groupId: G });
    expect(await codeOf(revokeInvite(db, ctx('bob'), { groupId: G, inviteId: alices.inviteId }))).toBe('ROLE_FORBIDDEN');

    await revokeAccess(db, ctx('alice'), { operationId: op(), groupId: G, targetUid: 'bob' });
    expect(await codeOf(redeemInvite(db, ctx('dan'), { token: bobs.token }))).toBe('INVITE_INVALID');
    expect(await bobCanRead()).toBe(false);
  });

  test('a removed member cannot rejoin on an old or editor invite, only a newer owner invite', async () => {
    await bobJoins();
    const old = await createInvite(db, ctx('alice'), { groupId: G });
    await redeemInvite(db, ctx('carol'), { token: (await createInvite(db, ctx('alice'), { groupId: G })).token });
    const carols = await createInvite(db, ctx('carol'), { groupId: G });

    clock = new Date(clock.getTime() + 60_000);
    await revokeAccess(db, ctx('alice'), { operationId: op(), groupId: G, targetUid: 'bob' });
    expect(await codeOf(redeemInvite(db, ctx('bob'), { token: old.token }))).toBe('ACCESS_REVOKED');
    expect(await codeOf(redeemInvite(db, ctx('bob'), { token: carols.token }))).toBe('ACCESS_REVOKED');

    clock = new Date(clock.getTime() + 60_000);
    const fresh = await createInvite(db, ctx('alice'), { groupId: G, role: 'viewer' });
    expect(await redeemInvite(db, ctx('bob'), { token: fresh.token })).toMatchObject({ role: 'viewer' });
    expect(await bobCanRead()).toBe(true);
  });

  test('owner cannot be revoked; editors cannot revoke anyone; revocation is audited', async () => {
    await bobJoins();
    expect(await codeOf(revokeAccess(db, ctx('alice'), { operationId: op(), groupId: G, targetUid: 'alice' }))).toBe(
      'ROLE_FORBIDDEN',
    );
    expect(await codeOf(revokeAccess(db, ctx('bob'), { operationId: op(), groupId: G, targetUid: 'alice' }))).toBe(
      'ROLE_FORBIDDEN',
    );
    await revokeAccess(db, ctx('alice'), { operationId: op(), groupId: G, targetUid: 'bob' });
    const types = (await db.collection(`v2groups/${G}/audit`).get()).docs.map((d) => d.data().type).sort();
    expect(types).toEqual(['ACCESS_GRANTED', 'ACCESS_REVOKED', 'GROUP_CREATED', 'INVITE_CREATED']);
  });

  test('joins are rate limited per user and per IP', async () => {
    // Sequential: concurrent attempts on one counter doc just contend.
    const tries = async (uid: string, ip: string, n: number) => {
      const codes: string[] = [];
      for (let i = 0; i < n; i++) codes.push(await codeOf(redeemInvite(db, ctx(uid, ip), { token: 'B'.repeat(22) })));
      return codes;
    };
    expect(new Set(await tries('bob', '10.0.0.2', 10))).toEqual(new Set(['INVITE_INVALID']));
    expect(await codeOf(redeemInvite(db, ctx('bob', '10.0.0.3'), { token: 'B'.repeat(22) }))).toBe('RATE_LIMITED');
    // Fresh uids from one address hit the IP limit (30/h).
    for (let i = 0; i < 3; i++) await tries(`anon${i}`, '10.0.0.9', 10);
    expect(await codeOf(redeemInvite(db, ctx('anon3', '10.0.0.9'), { token: 'B'.repeat(22) }))).toBe('RATE_LIMITED');
    clock = new Date(clock.getTime() + 3600_000);
    expect(await codeOf(redeemInvite(db, ctx('bob', '10.0.0.3'), { token: 'B'.repeat(22) }))).toBe('INVITE_INVALID');
  });
});

describe('AT-043: one legacy code, two claimants', () => {
  beforeEach(() => db.doc('legacyMap/GOA2024X').set({ groupId: G }));

  test('both get editor, nobody gets owner, both claims are audited', async () => {
    const [a, b] = await Promise.all([
      redeemLegacyCode(db, ctx('claim1'), { code: 'goa2024x', confirmed: true }),
      redeemLegacyCode(db, ctx('claim2'), { code: 'GOA2024X', confirmed: true }),
    ]);
    expect([a.role, b.role]).toEqual(['editor', 'editor']);
    const owners = await db.collection(`v2groups/${G}/access`).where('role', '==', 'owner').get();
    expect(owners.docs.map((d) => d.id)).toEqual(['alice']);
    const claims = await db.collection(`v2groups/${G}/audit`).where('type', '==', 'LEGACY_REDEEMED').get();
    expect(claims.docs.map((d) => d.data().actorUid).sort()).toEqual(['claim1', 'claim2']);
    expect(JSON.stringify(claims.docs.map((d) => d.data()))).not.toContain('GOA2024X');
  });

  test('requires explicit confirmation; unknown or retired codes say nothing about the group', async () => {
    expect(await codeOf(redeemLegacyCode(db, ctx('claim1'), { code: 'GOA2024X' }))).toBe('INVALID_ARGUMENT');
    expect(await codeOf(redeemLegacyCode(db, ctx('claim1'), { code: 'NOPE0000', confirmed: true }))).toBe('INVITE_INVALID');
    await db.doc('legacyMap/GOA2024X').update({ revokedAt: new Date() });
    expect(await codeOf(redeemLegacyCode(db, ctx('claim1'), { code: 'GOA2024X', confirmed: true }))).toBe('INVITE_INVALID');
  });

  test('a legacy code cannot undo an owner revocation', async () => {
    await redeemLegacyCode(db, ctx('claim1'), { code: 'GOA2024X', confirmed: true });
    await revokeAccess(db, ctx('alice'), { operationId: op(), groupId: G, targetUid: 'claim1' });
    expect(await codeOf(redeemLegacyCode(db, ctx('claim1'), { code: 'GOA2024X', confirmed: true }))).toBe(
      'ACCESS_REVOKED',
    );
  });
});
