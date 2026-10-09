import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { cleanupReceipts, issueReceiptUpload, verifyReceiptObject, type Bucket } from '../../functions/src/receipts';
import { receiptPath } from '../../src/domain/receipts';
import { createHash } from 'node:crypto';

// Inject Storage failures and a concurrent Firestore revision change without
// relying on emulator trigger timing. Transactions stage writes until success.
function harness(status = 'PENDING') {
  const now = new Date('2026-10-08T00:00:00Z');
  const path = receiptPath('g1', 'r1');
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  const docs = new Map<string, Record<string, unknown>>([
    ['v2groups/g1/access/u1', { uid: 'u1', role: 'owner' }],
    ['v2groups/g1/expenses/e1', { receiptId: 'r1', deletedAt: null }],
    ['v2groups/g1/receipts/r1', {
      receiptId: 'r1', expenseId: 'e1', storagePath: path, status,
      revision: 1, byteSize: bytes.length, sha256: '0'.repeat(64),
      createdAt: Timestamp.fromMillis(0), updatedAt: Timestamp.fromMillis(0),
    }],
  ]);
  const receiptKey = 'v2groups/g1/receipts/r1';
  const ref = (key: string): any => ({
    path: key, id: key.split('/').at(-1),
    parent: { parent: { id: 'g1' } },
    get: async () => snap(key),
  });
  const snap = (key: string): any => ({ exists: docs.has(key), ref: ref(key), data: () => docs.get(key) });
  let beforeTransaction: (() => void) | undefined;
  const db = {
    doc: ref,
    collectionGroup: () => ({ get: async () => {
      const captured = { ...docs.get(receiptKey) };
      return { docs: [{ ...snap(receiptKey), data: () => captured }] };
    } }),
    runTransaction: async (work: (tx: any) => Promise<unknown>) => {
      beforeTransaction?.(); beforeTransaction = undefined;
      const writes: (() => void)[] = [];
      const result = await work({
        get: async (r: any) => snap(r.path),
        update: (r: any, value: any) => writes.push(() => docs.set(r.path, { ...docs.get(r.path), ...value })),
        set: (r: any, value: any) => writes.push(() => docs.set(r.path, value)),
        create: (r: any, value: any) => writes.push(() => docs.set(r.path, value)),
        delete: (r: any) => writes.push(() => docs.delete(r.path)),
      });
      writes.forEach(write => write());
      return result;
    },
  } as unknown as Firestore;
  const remove = jest.fn(async () => undefined);
  const bucket = {
    file: jest.fn(() => ({
      getMetadata: async () => [{ size: bytes.length, contentType: 'image/jpeg', generation: '123' }],
      download: async () => [bytes], delete: remove,
    })),
    getFiles: async () => [[{ name: path, metadata: { timeCreated: '2026-01-01T00:00:00Z', generation: '123' } }]],
  } as unknown as Bucket;
  return { db, bucket, remove, docs, receiptKey, path, bytes, now,
    beforeTransaction: (hook: () => void) => { beforeTransaction = hook; } };
}

test('a failed object deletion leaves verification retryable', async () => {
  const h = harness();
  h.remove.mockRejectedValueOnce(new Error('Storage unavailable'));
  await expect(verifyReceiptObject(h.db, h.bucket, h.path, h.now)).rejects.toThrow('Storage unavailable');
  expect(h.docs.get(h.receiptKey)?.status).toBe('PENDING');
  expect(await verifyReceiptObject(h.db, h.bucket, h.path, h.now)).toBe('FAILED');
  expect(h.docs.get(h.receiptKey)?.status).toBe('FAILED');
  expect(h.bucket.file).toHaveBeenCalledWith(h.path, { preconditionOpts: { ifGenerationMatch: '123' } });
});

test('retry clears invalid bytes before resetting FAILED or issuing a URL', async () => {
  const h = harness('FAILED');
  const signer = { upload: jest.fn(async () => ({ url: 'upload', method: 'PUT' as const, headers: {}, expiresAt: 1 })), read: jest.fn() };
  const request = { groupId: 'g1', expenseId: 'e1', receiptId: 'r1', byteSize: h.bytes.length,
    sha256: createHash('sha256').update(h.bytes).digest('hex') };
  h.remove.mockRejectedValueOnce(new Error('Storage unavailable'));
  await expect(issueReceiptUpload(h.db, { auth: { uid: 'u1' }, now: h.now }, request, { bucket: h.bucket, signer })).rejects.toThrow('Storage unavailable');
  expect(h.docs.get(h.receiptKey)?.status).toBe('FAILED');
  expect(signer.upload).not.toHaveBeenCalled();
  await issueReceiptUpload(h.db, { auth: { uid: 'u1' }, now: h.now }, request, { bucket: h.bucket, signer });
  expect(h.docs.get(h.receiptKey)?.status).toBe('PENDING');
  expect(signer.upload).toHaveBeenCalledTimes(1);
});

test('cleanup preserves a FAILED snapshot that became READY before its transaction', async () => {
  const h = harness('FAILED');
  h.beforeTransaction(() => h.docs.set(h.receiptKey, { ...h.docs.get(h.receiptKey), status: 'READY', revision: 2 }));
  expect(await cleanupReceipts(h.db, h.bucket, h.now)).toEqual({ purged: 0, expired: 0, strays: 0 });
  expect(h.remove).not.toHaveBeenCalled();
});

test('expiration does not expose FAILED when deleting pending bytes fails', async () => {
  const h = harness();
  h.remove.mockRejectedValueOnce(new Error('Storage unavailable'));
  await expect(cleanupReceipts(h.db, h.bucket, h.now)).rejects.toThrow('Storage unavailable');
  expect(h.docs.get(h.receiptKey)?.status).toBe('PENDING');
});

test('the stray sweep rechecks a receipt that became READY after the scan', async () => {
  const h = harness('FAILED');
  jest.spyOn(h.bucket, 'getFiles').mockImplementation(async () => {
    h.docs.set(h.receiptKey, { ...h.docs.get(h.receiptKey), status: 'READY', revision: 2 });
    return [[{ name: h.path, metadata: { timeCreated: '2026-01-01T00:00:00Z', generation: '123' } }]] as any;
  });
  expect((await cleanupReceipts(h.db, h.bucket, h.now)).strays).toBe(0);
  expect(h.remove).not.toHaveBeenCalled();
});

test('the stray sweep leaves an object replaced after its reference check', async () => {
  const h = harness('FAILED');
  h.remove.mockRejectedValueOnce(Object.assign(new Error('new generation'), { code: 412 }));
  expect((await cleanupReceipts(h.db, h.bucket, h.now)).strays).toBe(0);
  expect(h.bucket.file).toHaveBeenCalledWith(h.path, { preconditionOpts: { ifGenerationMatch: '123' } });
});
