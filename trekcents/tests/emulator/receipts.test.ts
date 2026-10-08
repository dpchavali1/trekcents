/**
 * @jest-environment node
 */
// T08: receipts against the Firestore + Storage emulators. Phones are real
// SQLite files running the real repo, expense outbox and photo queue; their
// callables are the handlers run as that user, and uploads really go to the
// Storage emulator. The Functions emulator's finalize trigger also runs on
// every upload, so tests settle on the receipt's state, not on who verified.
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import { createHash, randomUUID } from 'node:crypto';
import type { CommandContext } from '../../functions/src/command';
import { createExpense, deleteExpense, updateExpense } from '../../functions/src/expenses';
import { createGroup, revokeAccess } from '../../functions/src/groups';
import { createInvite, redeemInvite } from '../../functions/src/invites';
import {
  cleanupReceipts,
  defaultSigner,
  getReceiptUrl,
  issueReceiptUpload,
  verifyReceiptObject,
  type Bucket,
  type ReceiptDeps,
} from '../../functions/src/receipts';
import { createExpenseSend, type Call } from '../../src/data/expenseTransport';
import { createReceiptTransport, retryReceipt, syncReceipts } from '../../src/data/receipts';
import { createRepo, type ExpenseInput } from '../../src/data/repo';
import { syncPass } from '../../src/data/sync';
import { EXPENSE_FIELDS } from '../../src/domain/expenseCommands';
import { RECEIPT_LIMITS, receiptPath, type UploadTarget } from '../../src/domain/receipts';
import type { GroupDoc, ParticipantDoc, ReceiptDoc } from '../../src/domain/schema';
import { expenseInput, jpegBytes, localReceipt, openTestDb, testDeps } from '../data/harness';

const BUCKET = 'demo-trekcents.appspot.com';
let app: App;
let db: Firestore;
let bucket: Bucket;
let deps: ReceiptDeps;
// Real time, so cleanup's age checks line up with Storage's timeCreated.
const clock = new Date();
const ctx = (uid: string): CommandContext => ({ auth: { uid }, ip: '10.0.8.1', now: clock });
const DAY = 24 * 3600_000;

async function codeOf(p: Promise<unknown>) {
  try {
    await p;
    return 'OK';
  } catch (e) {
    return (e as { details?: { code: string } }).details?.code ?? String(e);
  }
}

beforeAll(() => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Run via npm run test:emulator');
  app = initializeApp({ projectId: 'demo-trekcents', storageBucket: BUCKET }, 'receipts-test');
  db = getFirestore(app);
  bucket = getStorage(app).bucket();
  deps = { bucket, signer: defaultSigner() };
});
afterAll(() => deleteApp(app));

const HANDLERS: Record<string, (db: Firestore, ctx: CommandContext, data: unknown) => Promise<unknown>> = {
  v2CreateExpense: createExpense,
  v2UpdateExpense: updateExpense,
  v2DeleteExpense: deleteExpense,
  v2IssueReceiptUpload: (d, c, data) => issueReceiptUpload(d, c, data, deps),
};

const netError = (code: string) => Object.assign(new Error(code), { code });

// Request body for a direct handler call: contract fields only.
const wireExpense = (expenseId: string, more: Partial<ExpenseInput> = {}) => {
  const e = expenseInput(expenseId, 1000_00, more) as unknown as Record<string, unknown>;
  return Object.fromEntries(EXPENSE_FIELDS.filter((k) => e[k] !== undefined).map((k) => [k, e[k]]));
};

// Owner alice, editor bob, viewer vic.
async function trip() {
  const groupId = randomUUID();
  const s = groupId.slice(0, 8);
  const [alice, bob, vic] = [`alice-${s}`, `bob-${s}`, `vic-${s}`];
  await createGroup(db, ctx(alice), {
    operationId: randomUUID(),
    groupId,
    name: 'Goa',
    groupCurrencyCode: 'INR',
    accountingTimeZone: 'Asia/Kolkata',
    accountingStartDate: '2026-10-01',
    participants: [
      { participantId: 'a', displayName: 'Asha' },
      { participantId: 'b', displayName: 'Bala' },
    ],
  });
  const editor = (await createInvite(db, ctx(alice), { groupId })) as { token: string };
  await redeemInvite(db, ctx(bob), { token: editor.token });
  const viewer = (await createInvite(db, ctx(alice), { groupId, role: 'viewer' })) as { token: string };
  await redeemInvite(db, ctx(vic), { token: viewer.token });
  return { groupId, alice, bob, vic };
}

const receiptDoc = async (groupId: string, receiptId: string) =>
  (await db.doc(`v2groups/${groupId}/receipts/${receiptId}`).get()).data() as ReceiptDoc | undefined;
const objectExists = async (groupId: string, receiptId: string) => (await bucket.file(receiptPath(groupId, receiptId)).exists())[0];

// Run the finalize check ourselves (the emulator's trigger may have already).
async function settle(groupId: string, receiptId: string) {
  if (await objectExists(groupId, receiptId)) await verifyReceiptObject(db, bucket, receiptPath(groupId, receiptId), clock);
  return receiptDoc(groupId, receiptId);
}

async function phone(uid: string, groupId: string) {
  const local = await openTestDb();
  const d = testDeps(); // its own clock, only for backoff
  const repo = createRepo(local, d);
  const plain = <T>(v: unknown) => JSON.parse(JSON.stringify(v)) as T;
  const refresh = async () => {
    const g = db.doc(`v2groups/${groupId}`);
    await repo.upsertServerGroup(groupId, plain<GroupDoc>((await g.get()).data()));
    for (const p of (await g.collection('participants').get()).docs) await repo.upsertServerParticipant(groupId, plain<ParticipantDoc>(p.data()));
    for (const e of (await g.collection('expenses').get()).docs) await repo.upsertServerExpense(plain(e.data()));
    for (const r of (await g.collection('receipts').get()).docs) await repo.upsertServerReceipt(groupId, plain<ReceiptDoc>(r.data()));
  };
  await refresh();

  const net = { mode: 'up' as 'up' | 'offline' };
  const call: Call = async (name, data) => {
    if (net.mode === 'offline') throw netError('functions/unavailable');
    return HANDLERS[name](db, ctx(uid), data);
  };
  // The phone's "app storage": uri → bytes.
  const files = new Map<string, Buffer>();
  const upload = async (uri: string, t: UploadTarget) => {
    if (net.mode === 'offline') throw new TypeError('Network request failed');
    const body = files.get(uri);
    if (!body) throw new Error('Receipt file does not exist'); // like receiptFiles.ts
    const res = await fetch(t.url, { method: t.method, headers: t.headers, body: new Uint8Array(body) });
    return res.status;
  };
  const transport = createReceiptTransport(call, upload);
  const sync = async () => {
    d.clock.t += 10 * 60_000; // past any backoff
    await syncPass(local, { uid, send: createExpenseSend(call), now: d.now, random: () => 0.5 });
    return syncReceipts(local, { uid, transport, now: d.now, random: () => 0.5 });
  };
  const attach = (receiptId: string, bytes = jpegBytes(receiptId)) => {
    const r = localReceipt(receiptId, bytes, `file:///${uid}/receipts/${receiptId}.jpg`);
    files.set(r.localUri, bytes);
    return r;
  };
  const add = (expenseId: string, receiptId?: string, bytes?: Buffer, more: Partial<ExpenseInput> = {}) =>
    repo.addExpense(
      uid,
      expenseInput(expenseId, 1000_00, { groupId, ...(receiptId && { receiptId }), ...more }),
      randomUUID(),
      receiptId ? attach(receiptId, bytes) : undefined,
    );
  const photo = async (expenseId: string) =>
    (await repo.listExpenses(uid, groupId)).find((v) => v.expense.expenseId === expenseId);
  return { repo, local, d, net, sync, refresh, attach, add, photo, files };
}

describe('AT-022: expense saved, receipt upload fails', () => {
  test('offline: the expense syncs later, the photo follows and turns READY', async () => {
    const { groupId, alice } = await trip();
    const p = await phone(alice, groupId);
    await p.add('e1', 'r1');
    p.net.mode = 'offline';
    await p.sync();
    expect(await p.photo('e1')).toMatchObject({ status: 'WAITING', receipt: { status: 'WAITING', onThisPhone: true } });

    p.net.mode = 'up';
    expect(await p.sync()).toMatchObject({ uploaded: 1 });
    expect(await settle(groupId, 'r1')).toMatchObject({ status: 'READY', expenseId: 'e1', byteSize: 2048, createdByUid: alice });
    await p.refresh();
    expect(await p.photo('e1')).toMatchObject({ status: 'SYNCED', receipt: { status: 'READY', onThisPhone: false } });
  });

  test('bytes that fail the server check: object deleted, FAILED with a reason, Retry recovers', async () => {
    const { groupId, alice } = await trip();
    const p = await phone(alice, groupId);
    await p.add('e1', 'r1');
    const uri = `file:///${alice}/receipts/r1.jpg`;
    const good = p.files.get(uri)!;
    p.files.set(uri, jpegBytes('corrupted')); // same size, different bytes
    await p.sync();
    expect(await settle(groupId, 'r1')).toMatchObject({ status: 'FAILED', failureCode: 'HASH' });
    expect(await objectExists(groupId, 'r1')).toBe(false);
    await p.refresh();
    expect(await p.photo('e1')).toMatchObject({ status: 'SYNCED', receipt: { status: 'FAILED', onThisPhone: true } });

    p.files.set(uri, good);
    await retryReceipt(p.local, alice, 'r1', p.d.now());
    expect(await p.sync()).toMatchObject({ uploaded: 1 });
    expect(await settle(groupId, 'r1')).toMatchObject({ status: 'READY', failureCode: null });
  });

  test('the server checks type and size, not just the hash', async () => {
    const { groupId, alice } = await trip();
    await createExpense(db, ctx(alice), { operationId: randomUUID(), groupId, expense: wireExpense('e1', { receiptId: 'png' }) });
    const notJpeg = Buffer.alloc(100, 1);
    const sha256 = createHash('sha256').update(notJpeg).digest('hex');
    const issued = await issueReceiptUpload(db, ctx(alice), { groupId, expenseId: 'e1', receiptId: 'png', sha256, byteSize: 100 }, deps);
    if (issued.status !== 'UPLOAD') throw new Error('expected an upload target');
    await fetch(issued.target.url, { method: issued.target.method, headers: issued.target.headers, body: new Uint8Array(notJpeg) });
    expect(await settle(groupId, 'png')).toMatchObject({ status: 'FAILED', failureCode: 'TYPE' });
    expect(await objectExists(groupId, 'png')).toBe(false);
  });
});

describe('AT-026: a second phone that joined sees the receipt', () => {
  test('editor and viewer read the same bytes through a short-lived URL; others cannot', async () => {
    const { groupId, alice, bob, vic } = await trip();
    const a = await phone(alice, groupId);
    const bytes = jpegBytes('dosa-bill', 8192);
    await a.add('e1', 'r1', bytes);
    await a.sync();
    expect(await settle(groupId, 'r1')).toMatchObject({ status: 'READY' });

    const b = await phone(bob, groupId);
    expect(await b.photo('e1')).toMatchObject({ receipt: { receiptId: 'r1', status: 'READY', onThisPhone: false } });
    for (const uid of [bob, vic]) {
      const target = await getReceiptUrl(db, ctx(uid), { groupId, receiptId: 'r1' }, deps);
      expect(target.expiresAt - clock.getTime()).toBeLessThanOrEqual(RECEIPT_LIMITS.readUrlTtlMs);
      const got = Buffer.from(await (await fetch(target.url, { headers: target.headers })).arrayBuffer());
      expect(got.equals(bytes)).toBe(true);
    }

    expect(await codeOf(getReceiptUrl(db, ctx('stranger'), { groupId, receiptId: 'r1' }, deps))).toBe('ACCESS_DENIED');
    await revokeAccess(db, ctx(alice), { operationId: randomUUID(), groupId, targetUid: vic });
    expect(await codeOf(getReceiptUrl(db, ctx(vic), { groupId, receiptId: 'r1' }, deps))).toBe('ACCESS_REVOKED');
  });
});

describe('upload authorization', () => {
  test('one opaque object, editors only, bound to the expense that names it', async () => {
    const { groupId, alice, bob, vic } = await trip();
    const p = await phone(alice, groupId);
    await p.add('e1', 'r1');
    await p.add('e2');
    await p.sync(); // uploads r1
    const r = localReceipt('r1');
    const req = { groupId, expenseId: 'e1', receiptId: 'r1', sha256: r.sha256, byteSize: r.byteSize };

    expect(await codeOf(issueReceiptUpload(db, ctx(vic), req, deps))).toBe('ROLE_FORBIDDEN');
    expect(await codeOf(issueReceiptUpload(db, ctx('stranger'), req, deps))).toBe('ACCESS_DENIED');
    expect(await codeOf(issueReceiptUpload(db, ctx(bob), { ...req, expenseId: 'e2' }, deps))).toBe('RECEIPT_UNAVAILABLE');
    expect(await codeOf(issueReceiptUpload(db, ctx(bob), { ...req, receiptId: 'r-other' }, deps))).toBe('RECEIPT_UNAVAILABLE');
    expect(await codeOf(issueReceiptUpload(db, ctx(bob), { ...req, byteSize: RECEIPT_LIMITS.maxBytes + 1 }, deps))).toBe('INVALID_ARGUMENT');
    expect(await codeOf(issueReceiptUpload(db, ctx(bob), { ...req, sha256: 'f'.repeat(64) }, deps))).toBe('INVALID_ARGUMENT');

    // Another expense can't claim r1.
    const steal = wireExpense('e2', { receiptId: 'r1' });
    expect(
      await codeOf(updateExpense(db, ctx(alice), { operationId: randomUUID(), groupId, expectedRevision: 1, expense: steal })),
    ).toBe('INVALID_ARGUMENT');

    // A retry after a lost response: READY, nothing to send.
    await settle(groupId, 'r1');
    expect(await issueReceiptUpload(db, ctx(bob), req, deps)).toEqual({ status: 'READY', revision: 2 });
  });
});

// Every object under receipts/ has READY metadata whose expense still names it.
async function orphans() {
  const [files] = await bucket.getFiles({ prefix: 'receipts/' });
  const bad: string[] = [];
  for (const f of files) {
    const [, groupId, name] = f.name.split('/');
    const receiptId = name.replace(/\.jpg$/, '');
    const doc = await receiptDoc(groupId, receiptId);
    const expense = doc && (await db.doc(`v2groups/${groupId}/expenses/${doc.expenseId}`).get()).data();
    if (doc?.status !== 'READY' || expense?.receiptId !== receiptId) bad.push(f.name);
  }
  return bad;
}

describe('lifecycle cleanup: no orphans', () => {
  test('replaced, removed, deleted-expense, never-uploaded and stray receipts are all reconciled', async () => {
    const { groupId, alice } = await trip();
    const p = await phone(alice, groupId);
    for (const [e, r] of [['e1', 'keep'], ['e2', 'old'], ['e3', 'removed'], ['e4', 'tombstoned'], ['e5', 'stalled']]) await p.add(e, r);
    p.files.clear(); // e5's upload will fail (no bytes); the rest are re-attached
    for (const r of ['keep', 'old', 'removed', 'tombstoned']) p.attach(r);
    p.net.mode = 'up';
    await p.sync();
    for (const r of ['keep', 'old', 'removed', 'tombstoned']) expect(await settle(groupId, r)).toMatchObject({ status: 'READY' });
    expect(await receiptDoc(groupId, 'stalled')).toMatchObject({ status: 'PENDING' }); // issued, never arrived

    await p.repo.updateExpense(alice, expenseInput('e2', 1000_00, { groupId, receiptId: 'new' }), randomUUID(), p.attach('new'));
    await p.repo.updateExpense(alice, expenseInput('e3', 1000_00, { groupId }), randomUUID());
    await p.repo.deleteExpense(alice, groupId, 'e4', randomUUID());
    await p.sync();
    expect(await settle(groupId, 'new')).toMatchObject({ status: 'READY' });
    // A stray object with no metadata at all (e.g. bytes that landed after a purge).
    const stray = await defaultSigner().upload(bucket, receiptPath(groupId, 'stray'), clock);
    await fetch(stray.url, { method: stray.method, headers: stray.headers, body: new Uint8Array(jpegBytes('stray')) });

    // Day 2: unreferenced photos are past their grace period.
    let report = await cleanupReceipts(db, bucket, new Date(clock.getTime() + 2 * DAY));
    expect(report.purged).toBeGreaterThanOrEqual(2);
    expect(await receiptDoc(groupId, 'old')).toBeUndefined();
    expect(await receiptDoc(groupId, 'removed')).toBeUndefined();
    expect(await objectExists(groupId, 'old')).toBe(false);
    expect(await objectExists(groupId, 'removed')).toBe(false);
    expect(await objectExists(groupId, 'stray')).toBe(false);
    expect(await objectExists(groupId, 'tombstoned')).toBe(true); // the delete can still be undone
    expect(await receiptDoc(groupId, 'stalled')).toMatchObject({ status: 'PENDING' });
    expect(await orphans()).toEqual([]);

    // Day 31: past the deleted-expense retention and the PENDING TTL.
    report = await cleanupReceipts(db, bucket, new Date(clock.getTime() + 31 * DAY));
    expect(await receiptDoc(groupId, 'tombstoned')).toBeUndefined();
    expect(await objectExists(groupId, 'tombstoned')).toBe(false);
    expect(await receiptDoc(groupId, 'stalled')).toMatchObject({ status: 'FAILED', failureCode: 'EXPIRED' });
    expect(await objectExists(groupId, 'keep')).toBe(true);
    expect(await objectExists(groupId, 'new')).toBe(true);
    expect(await orphans()).toEqual([]);

    const purged = (await db.collection(`v2groups/${groupId}/audit`).where('type', '==', 'RECEIPT_PURGED').get()).size;
    expect(purged).toBe(3);
  });
});

describe('finalize trigger', () => {
  test('the deployed v2OnReceiptFinalized verifies an upload on its own', async () => {
    const { groupId, alice } = await trip();
    const p = await phone(alice, groupId);
    await p.add('e1', 'r1');
    await p.sync();
    let doc: ReceiptDoc | undefined;
    for (let i = 0; i < 60 && doc?.status !== 'READY'; i++) {
      await new Promise((r) => setTimeout(r, 250));
      doc = await receiptDoc(groupId, 'r1');
    }
    expect(doc).toMatchObject({ status: 'READY', revision: 2, updatedByUid: 'system:receipts' });
  });
});
