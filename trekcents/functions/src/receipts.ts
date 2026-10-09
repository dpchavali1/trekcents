// Receipt lifecycle (spec 7.1, ADR-003; AT-022/026/041). The phone never
// writes to Storage with the Firebase SDK: it asks for a single-object upload
// target here, uploads the file it already copied into app storage, and the
// finalize trigger checks size, type and sha256 before marking READY.
// Cleanup deletes bytes nothing references any more (no orphans).
import { createHash } from 'node:crypto';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { getStorage } from 'firebase-admin/storage';
import {
  RECEIPT_CONTENT_TYPE,
  RECEIPT_LIMITS,
  RECEIPT_RETENTION,
  RECEIPTS_PREFIX,
  looksLikeJpeg,
  parseGetReceiptUrl,
  parseIssueReceiptUpload,
  parseReceiptPath,
  receiptPath,
  type IssueReceiptUploadResult,
  type UploadTarget,
} from '../../src/domain/receipts';
import { V2_GROUPS, type ExpenseDoc, type ReceiptDoc } from '../../src/domain/schema';
import { READ, WRITE, commandError, requireAccess, requireUid } from './access';
import { RATES, audit, consumeRate, groupDoc, parse, type CommandContext } from './command';

export type Bucket = ReturnType<ReturnType<typeof getStorage>['bucket']>;

export interface ReadTarget {
  url: string;
  headers: Record<string, string>;
  expiresAt: number;
}

// Mints the capability for one object. Never log what these return.
export interface Signer {
  upload(bucket: Bucket, path: string, now: Date): Promise<UploadTarget>;
  read(bucket: Bucket, path: string, now: Date): Promise<ReadTarget>;
}

// Production: V4 signed URLs. `x-goog-if-generation-match: 0` is a signed
// header, so the URL can only create the object, never overwrite it; with
// the 10-minute expiry that makes it effectively single-use. The functions'
// service account needs iam.serviceAccounts.signBlob (Token Creator on itself).
export const gcsSigner: Signer = {
  async upload(bucket, path, now) {
    const expiresAt = now.getTime() + RECEIPT_LIMITS.urlTtlMs;
    const [url] = await bucket.file(path).getSignedUrl({
      version: 'v4',
      action: 'write',
      expires: expiresAt,
      contentType: RECEIPT_CONTENT_TYPE,
      extensionHeaders: { 'x-goog-if-generation-match': '0' },
    });
    return {
      url,
      method: 'PUT',
      headers: { 'Content-Type': RECEIPT_CONTENT_TYPE, 'x-goog-if-generation-match': '0' },
      expiresAt,
    };
  },
  async read(bucket, path, now) {
    const expiresAt = now.getTime() + RECEIPT_LIMITS.readUrlTtlMs;
    const [url] = await bucket.file(path).getSignedUrl({ version: 'v4', action: 'read', expires: expiresAt });
    return { url, headers: {}, expiresAt };
  },
};

// The Storage emulator can't verify signatures (and admin can't sign without
// a service-account key), so emulator runs get its JSON API with the
// emulator's admin token. Only ever selected when an emulator is configured.
export function emulatorSigner(host: string): Signer {
  const base = host.startsWith('http') ? host : `http://${host}`;
  const headers = { Authorization: 'Bearer owner' };
  return {
    async upload(bucket, path, now) {
      return {
        url: `${base}/upload/storage/v1/b/${bucket.name}/o?uploadType=media&name=${encodeURIComponent(path)}`,
        method: 'POST',
        headers: { ...headers, 'Content-Type': RECEIPT_CONTENT_TYPE },
        expiresAt: now.getTime() + RECEIPT_LIMITS.urlTtlMs,
      };
    },
    async read(bucket, path, now) {
      return {
        url: `${base}/download/storage/v1/b/${bucket.name}/o/${encodeURIComponent(path)}?alt=media`,
        headers,
        expiresAt: now.getTime() + RECEIPT_LIMITS.readUrlTtlMs,
      };
    },
  };
}

export function defaultSigner(): Signer {
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST || process.env.STORAGE_EMULATOR_HOST;
  return host ? emulatorSigner(host) : gcsSigner;
}

export interface ReceiptDeps {
  bucket: Bucket;
  signer: Signer;
}

const SYSTEM = 'system:receipts';

export async function issueReceiptUpload(
  db: Firestore,
  ctx: CommandContext,
  data: unknown,
  deps: ReceiptDeps,
): Promise<IssueReceiptUploadResult> {
  const req = parse(parseIssueReceiptUpload, data);
  const uid = requireUid(ctx.auth);
  await consumeRate(db, RATES.receiptUpload, uid, ctx.now);
  const at = Timestamp.fromDate(ctx.now);
  const path = receiptPath(req.groupId, req.receiptId);

  const revision = await db.runTransaction(async (tx) => {
    await requireAccess(db, ctx.auth, req.groupId, WRITE, tx);
    const ref = groupDoc(db, req.groupId, 'receipts', req.receiptId);
    const [expenseSnap, snap] = await Promise.all([
      tx.get(groupDoc(db, req.groupId, 'expenses', req.expenseId)),
      tx.get(ref),
    ]);
    // The expense syncs first and names the receipt; that is what binds a
    // receipt id to one expense in one group.
    const expense = expenseSnap.data() as ExpenseDoc | undefined;
    if (!expense || expense.receiptId !== req.receiptId) {
      throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Expense does not use this receipt.');
    }
    if (expense.deletedAt != null) throw commandError('failed-precondition', 'EXPENSE_DELETED', 'Expense was deleted.');

    const cur = snap.data() as ReceiptDoc | undefined;
    const same = cur && cur.sha256 === req.sha256 && cur.byteSize === req.byteSize;
    if (cur && cur.expenseId !== req.expenseId) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Receipt belongs elsewhere.');
    if (cur && cur.status !== 'FAILED') {
      // Ids are minted per photo: other bytes under the same id are a bug.
      if (!same) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Receipt content differs.');
      // READY: a retry after a lost response. PENDING: a fresh URL, same bytes.
      return { ready: cur.status === 'READY', revision: cur.revision };
    }

    // Clear any invalid bytes left by a failed deletion before reissuing a
    // create-only upload capability. A deletion failure leaves FAILED intact.
    if (cur?.status === 'FAILED') await deleteObject(deps.bucket, path);
    // New, or FAILED and being retried.
    const doc: ReceiptDoc = {
      receiptId: req.receiptId,
      expenseId: req.expenseId,
      storagePath: path,
      status: 'PENDING',
      contentType: RECEIPT_CONTENT_TYPE,
      byteSize: req.byteSize,
      sha256: req.sha256,
      failureCode: null,
      createdAt: cur?.createdAt ?? at,
      createdByUid: cur?.createdByUid ?? uid,
      revision: (cur?.revision ?? 0) + 1,
      updatedAt: at,
      updatedByUid: uid,
    };
    tx.set(ref, doc);
    return { ready: false, revision: doc.revision };
  });

  if (revision.ready) return { status: 'READY', revision: revision.revision };
  return { status: 'UPLOAD', revision: revision.revision, target: await deps.signer.upload(deps.bucket, path, ctx.now) };
}

export type VerifyOutcome = 'READY' | 'FAILED' | 'ORPHAN' | 'SKIPPED';

async function deleteObject(bucket: Bucket, path: string, generation?: string | number) {
  await bucket.file(path, generation === undefined ? undefined : { preconditionOpts: { ifGenerationMatch: generation } })
    .delete({ ignoreNotFound: true });
}

// Storage onObjectFinalized (at-least-once, so repeat events are no-ops).
export async function verifyReceiptObject(db: Firestore, bucket: Bucket, path: string, now: Date): Promise<VerifyOutcome> {
  const ids = parseReceiptPath(path);
  if (!ids) return 'SKIPPED';
  const ref = groupDoc(db, ids.groupId, 'receipts', ids.receiptId);
  const expected = (await ref.get()).data() as ReceiptDoc | undefined;
  // Our flow always writes metadata before issuing a URL, so this object came
  // from elsewhere (an admin, a migration). cleanupReceipts removes it after
  // the grace period if nothing claims it.
  if (!expected) return 'ORPHAN';
  if (expected.status !== 'PENDING') return 'SKIPPED';

  const file = bucket.file(path);
  const [meta] = await file.getMetadata();
  const size = Number(meta.size);
  let failureCode: string | null = null;
  if (!(size === expected.byteSize && size <= RECEIPT_LIMITS.maxBytes)) failureCode = 'SIZE';
  else if (meta.contentType !== RECEIPT_CONTENT_TYPE) failureCode = 'TYPE';
  else {
    const [bytes] = await file.download();
    if (!looksLikeJpeg(bytes)) failureCode = 'TYPE';
    else if (createHash('sha256').update(bytes).digest('hex') !== expected.sha256) failureCode = 'HASH';
  }

  const at = Timestamp.fromDate(now);
  const outcome = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as ReceiptDoc | undefined;
    // Changed under us (retried with new bytes, or purged): the newer state wins.
    if (!cur || cur.status !== 'PENDING' || cur.revision !== expected.revision) return 'SKIPPED' as const;
    // Delete before exposing FAILED. If Storage fails, PENDING survives and
    // a redelivered finalize event can retry instead of skipping the object.
    if (failureCode) await deleteObject(bucket, path, meta.generation);
    const status = failureCode ? 'FAILED' : 'READY';
    tx.update(ref, { status, failureCode, revision: cur.revision + 1, updatedAt: at, updatedByUid: SYSTEM });
    audit(db, tx, ids.groupId, {
      type: failureCode ? 'RECEIPT_FAILED' : 'RECEIPT_READY',
      actorUid: SYSTEM,
      at,
      subjectId: ids.receiptId,
      after: { byteSize: size, ...(failureCode && { failureCode }) },
    });
    return status;
  });
  return outcome;
}

// Short-lived read capability for any member, viewers included (AT-026).
// Never a Firebase download-token URL (spec 7.1).
export async function getReceiptUrl(db: Firestore, ctx: CommandContext, data: unknown, deps: ReceiptDeps): Promise<ReadTarget> {
  const req = parse(parseGetReceiptUrl, data);
  await requireAccess(db, ctx.auth, req.groupId, READ);
  const receipt = (await groupDoc(db, req.groupId, 'receipts', req.receiptId).get()).data() as ReceiptDoc | undefined;
  if (receipt?.status !== 'READY') throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Receipt not available.');
  return deps.signer.read(deps.bucket, receipt.storagePath, ctx.now);
}

export interface CleanupReport {
  purged: number; // unreferenced or past the deleted-expense retention
  expired: number; // PENDING too long → FAILED
  strays: number; // objects with no live metadata
}

const millis = (t: unknown) => (t instanceof Timestamp ? t.toMillis() : Number(t));

// Daily orphan reconciliation (spec 7.1 "background cleanup and orphan
// reconciliation"). A full scan is fine at beta scale (spec 13.2 sizing);
// past ~100k receipts, switch to indexed queries on status/updatedAt.
export async function cleanupReceipts(db: Firestore, bucket: Bucket, now: Date): Promise<CleanupReport> {
  const t = now.getTime();
  const at = Timestamp.fromDate(now);
  const report: CleanupReport = { purged: 0, expired: 0, strays: 0 };
  const keep = new Set<string>();

  const receipts = await db.collectionGroup('receipts').get();
  for (const snap of receipts.docs) {
    if (!snap.ref.path.startsWith(`${V2_GROUPS}/`)) continue;
    const groupId = snap.ref.parent.parent!.id;
    const r = snap.data() as ReceiptDoc;
    const expenseRef = groupDoc(db, groupId, 'expenses', r.expenseId);

    const purge = await db.runTransaction(async (tx) => {
      const [cur, expense] = await Promise.all([tx.get(snap.ref), tx.get(expenseRef)]);
      const rc = cur.data() as ReceiptDoc | undefined;
      if (!rc || rc.revision !== r.revision) return 'changed' as const;
      const e = expense.data() as ExpenseDoc | undefined;
      const referenced = e?.receiptId === rc.receiptId;
      const tombstoneOver = e?.deletedAt != null && t - millis(e.deletedAt) > RECEIPT_RETENTION.deletedExpenseMs;
      const idle = t - millis(rc.updatedAt);
      if ((!referenced && idle > RECEIPT_RETENTION.unreferencedGraceMs) || (referenced && tombstoneOver)) {
        tx.delete(snap.ref);
        audit(db, tx, groupId, { type: 'RECEIPT_PURGED', actorUid: SYSTEM, at, subjectId: rc.receiptId });
        return true;
      }
      if (rc.status === 'PENDING' && idle > RECEIPT_RETENTION.pendingTtlMs) {
        await deleteObject(bucket, rc.storagePath);
        tx.update(snap.ref, { status: 'FAILED', failureCode: 'EXPIRED', revision: rc.revision + 1, updatedAt: at, updatedByUid: SYSTEM });
        audit(db, tx, groupId, { type: 'RECEIPT_FAILED', actorUid: SYSTEM, at, subjectId: rc.receiptId, after: { failureCode: 'EXPIRED' } });
        report.expired++;
        return 'expired' as const;
      }
      return false;
    });

    if (purge === true) {
      report.purged++;
      await deleteObject(bucket, r.storagePath);
    } else if (purge === 'expired') {
      // Bytes were removed before exposing FAILED to a retrying client.
    } else if (purge === 'changed' || r.status !== 'FAILED') {
      keep.add(r.storagePath);
    }
  }

  // Bytes with no live metadata: e.g. an upload that landed after its receipt
  // was purged, or a FAILED receipt whose delete didn't go through.
  const [files] = await bucket.getFiles({ prefix: RECEIPTS_PREFIX });
  for (const f of files) {
    if (keep.has(f.name)) continue;
    // The initial scan is not a live reference check: a retry or finalize
    // may have made an omitted FAILED receipt usable in the meantime.
    const ids = parseReceiptPath(f.name);
    if (ids) {
      const current = (await groupDoc(db, ids.groupId, 'receipts', ids.receiptId).get()).data() as ReceiptDoc | undefined;
      if (current && current.status !== 'FAILED') continue;
    }
    const created = Date.parse(String(f.metadata.timeCreated));
    if (Number.isFinite(created) && t - created <= RECEIPT_RETENTION.unreferencedGraceMs) continue;
    try {
      // A retry may have replaced the object since getFiles; never delete its
      // new generation using the stale stray verdict.
      await deleteObject(bucket, f.name, f.metadata.generation);
    } catch (error) {
      if ((error as { code?: number }).code === 412) continue;
      throw error;
    }
    report.strays++;
  }
  return report;
}
