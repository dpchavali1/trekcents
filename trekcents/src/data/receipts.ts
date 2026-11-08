// Receipt upload queue (spec 6.4, 7.1; ADR-003; AT-022). Runs next to the
// expense sync worker but independently: a photo that can't upload never
// blocks or un-saves its expense. Each photo uploads only after its expense
// is on the server naming it, since that is what authorizes the upload.
// Firebase-free and native-free: device wiring is in ./receiptFiles.
import type { CommandErrorCode } from '../domain/commandErrors';
import type { IssueReceiptUploadRequest, IssueReceiptUploadResult, UploadTarget } from '../domain/receipts';
import { failureOf, type Call } from './expenseTransport';
import { backoffMs, type SyncFailure } from './outbox';
import { receiptFailureMessage, type ReceiptLocalRow } from './repo';
import type { SqlDb } from './sql';

export const RECEIPT_CALLABLES = { issue: 'v2IssueReceiptUpload', read: 'v2GetReceiptUrl' } as const;

// An UPLOADED photo normally turns READY via the receipts listener. If no
// verdict arrives, ask again: the server answers READY, or a fresh URL.
export const UPLOAD_VERDICT_WAIT_MS = 2 * 60_000;

// Returns the HTTP status. 412 means the object already exists (an earlier
// upload whose response was lost); the server's check decides from there.
export type UploadFile = (localUri: string, target: UploadTarget) => Promise<number>;

export interface ReceiptTransport {
  // `uid` is the account that queued the photo; the server refuses the call (ACCOUNT_CHANGED) under any other.
  issue(req: IssueReceiptUploadRequest, uid: string): Promise<IssueReceiptUploadResult>;
  upload: UploadFile;
}

export function createReceiptTransport(call: Call, upload: UploadFile): ReceiptTransport {
  return {
    issue: async (req, uid) => (await call(RECEIPT_CALLABLES.issue, req, uid)) as IssueReceiptUploadResult,
    upload,
  };
}

export interface ReceiptSyncOptions {
  uid: string;
  transport: ReceiptTransport;
  now: () => number;
  random: () => number;
}

export interface ReceiptPassResult {
  uploaded: number;
  ready: number;
  failed: number;
  waiting: number;
  // Photos still queued after the pass (backing off, or uploaded and awaiting the server's verdict),
  // counted whether or not they were due this pass: the per-pass counts above are zero for those.
  outstanding: number;
  // Photos that gave up (FAILED) and wait for the user, whichever pass failed them.
  stuck: number;
}

// Serialize photo passes and recover the retained queue after an exception.
// `active` also cancels passes queued before the account/provider stopped.
// A trigger resolves to its pass result, undefined when cancelled, or null when the pass threw (already sent to onError).
export function createReceiptWorker(db: SqlDb, opts: ReceiptSyncOptions, onError: (error: unknown) => void, active = () => true) {
  let queue: Promise<void> = Promise.resolve();
  return {
    trigger(): Promise<ReceiptPassResult | null | undefined> {
      const pass = queue.then(async () => (active() ? await syncReceipts(db, opts, active) : undefined)).catch((e: unknown) => {
        onError(e);
        return null;
      });
      queue = pass.then(() => undefined);
      return pass;
    },
    settled(): Promise<void> { return queue; },
  };
}

// Pending photos whose expense the server already has with this receipt id.
const DUE = `
  SELECT r.* FROM receipt_local r
  JOIN expenses e ON e.group_id = r.group_id AND e.expense_id = r.expense_id
  WHERE r.uid = ? AND json_extract(e.server_json, '$.receiptId') = r.receipt_id
    AND ((r.state = 'PENDING' AND r.next_attempt_at <= ?) OR (r.state = 'UPLOADED' AND r.updated_at <= ?))
  ORDER BY r.created_at`;

// Every queued photo the server has authorized, due or not (DUE without the time filter).
const OUTSTANDING = `
  SELECT COUNT(*) AS n FROM receipt_local r
  JOIN expenses e ON e.group_id = r.group_id AND e.expense_id = r.expense_id
  WHERE r.uid = ? AND json_extract(e.server_json, '$.receiptId') = r.receipt_id
    AND r.state IN ('PENDING', 'UPLOADED')`;

const STUCK = OUTSTANDING.replace("IN ('PENDING', 'UPLOADED')", "= 'FAILED'");

export async function syncReceipts(db: SqlDb, opts: ReceiptSyncOptions, active = () => true): Promise<ReceiptPassResult> {
  const result = await sendDueReceipts(db, opts, active);
  const left = await db.getFirstAsync<{ n: number }>(OUTSTANDING, [opts.uid]);
  const stuck = await db.getFirstAsync<{ n: number }>(STUCK, [opts.uid]);
  return { ...result, outstanding: left?.n ?? 0, stuck: stuck?.n ?? 0 };
}

async function sendDueReceipts(db: SqlDb, opts: ReceiptSyncOptions, active: () => boolean): Promise<Omit<ReceiptPassResult, 'outstanding' | 'stuck'>> {
  const result = { uploaded: 0, ready: 0, failed: 0, waiting: 0 };
  const now = opts.now();
  const rows = await db.getAllAsync<ReceiptLocalRow>(DUE, [opts.uid, now, now - UPLOAD_VERDICT_WAIT_MS]);
  for (const [i, row] of rows.entries()) {
    if (!active()) { result.waiting += rows.length - i; break; }
    const outcome = await uploadOne(db, row, opts);
    if (outcome === 'offline') {
      result.waiting += rows.length - i; // the rest wait for the next pass
      break;
    }
    result[outcome]++;
  }
  return result;
}

type Outcome = 'uploaded' | 'ready' | 'failed' | 'waiting' | 'offline';

async function uploadOne(db: SqlDb, row: ReceiptLocalRow, opts: ReceiptSyncOptions): Promise<Outcome> {
  if (!row.sha256 || !row.byte_size) return markFailed(db, row, opts, 'LOCAL', 'The photo on this phone is incomplete. Remove it and add it again.');
  let issued: IssueReceiptUploadResult;
  try {
    issued = await opts.transport.issue({
      groupId: row.group_id,
      expenseId: row.expense_id,
      receiptId: row.receipt_id,
      sha256: row.sha256,
      byteSize: row.byte_size,
    }, row.uid);
  } catch (e) {
    const { failure } = failureOf(e);
    const code = (e as { details?: { code?: CommandErrorCode } } | null)?.details?.code;
    // The expense was deleted (or changed photo) since: nothing to upload.
    if (code === 'EXPENSE_DELETED' || code === 'RECEIPT_UNAVAILABLE') {
      await drop(db, row);
      return 'waiting';
    }
    return fail(db, row, opts, failure);
  }
  if (issued.status === 'READY') {
    await drop(db, row);
    return 'ready';
  }

  let status: number;
  try {
    status = await opts.transport.upload(row.local_uri, issued.target);
  } catch (e) {
    // fetch/upload throws on no network; a missing local file is permanent.
    const message = e instanceof Error ? e.message : String(e);
    if (/no such file|not exist|ENOENT/i.test(message)) {
      return markFailed(db, row, opts, 'LOCAL', 'The photo is no longer on this phone. Remove it and add it again.');
    }
    return fail(db, row, opts, { kind: 'offline' });
  }
  if ((status >= 200 && status < 300) || status === 412) {
    await db.runAsync(
      `UPDATE receipt_local SET state = 'UPLOADED', attempts = attempts + 1, last_error_code = NULL,
         last_error_message = NULL, updated_at = ? WHERE receipt_id = ?`,
      [opts.now(), row.receipt_id],
    );
    return 'uploaded';
  }
  // 403: the signed URL expired between issue and upload; 5xx: storage hiccup.
  return fail(db, row, opts, { kind: 'transient', message: `Upload returned ${status}` });
}

async function fail(db: SqlDb, row: ReceiptLocalRow, opts: ReceiptSyncOptions, f: SyncFailure): Promise<Outcome> {
  const attempts = row.attempts + 1;
  const now = opts.now();
  switch (f.kind) {
    case 'offline':
    case 'transient':
    case 'rate-limited': {
      const wait = Math.max(backoffMs(attempts, opts.random()), f.kind === 'rate-limited' ? f.retryAfterMs : 0);
      await db.runAsync(
        `UPDATE receipt_local SET state = 'PENDING', attempts = ?, next_attempt_at = ?, last_error_code = ?,
           updated_at = ? WHERE receipt_id = ?`,
        [attempts, now + wait, f.kind.toUpperCase(), now, row.receipt_id],
      );
      return f.kind === 'offline' ? 'offline' : 'failed';
    }
    default:
      return markFailed(db, row, opts, f.kind === 'rejected' ? f.code : f.kind.toUpperCase(), 'message' in f ? f.message : receiptFailureMessage(null));
  }
}

async function markFailed(db: SqlDb, row: ReceiptLocalRow, opts: ReceiptSyncOptions, code: string, message: string): Promise<Outcome> {
  await db.runAsync(
    `UPDATE receipt_local SET state = 'FAILED', attempts = attempts + 1, next_attempt_at = 0, last_error_code = ?,
       last_error_message = ?, updated_at = ? WHERE receipt_id = ?`,
    [code, message, opts.now(), row.receipt_id],
  );
  return 'failed';
}

async function drop(db: SqlDb, row: ReceiptLocalRow) {
  await db.runAsync('DELETE FROM receipt_local WHERE receipt_id = ?', [row.receipt_id]);
}

// "Retry" on a failed photo (spec 9.1). Remove photo is repo.updateExpense
// without a receiptId.
export async function retryReceipt(db: SqlDb, uid: string, receiptId: string, now: number) {
  const { changes } = await db.runAsync(
    `UPDATE receipt_local SET state = 'PENDING', attempts = 0, next_attempt_at = 0, last_error_code = NULL,
       last_error_message = NULL, updated_at = ? WHERE uid = ? AND receipt_id = ?`,
    [now, uid, receiptId],
  );
  if (!changes) throw new Error('This photo is not on this phone');
}

export interface ReceiptFiles {
  // Every file in the app's receipts directory.
  list(): Promise<{ uri: string; modifiedAt: number | null }[]>;
  remove(uri: string): Promise<void>;
}

// A photo copied in for an add sheet that is still open has no row yet.
export const SWEEP_MIN_AGE_MS = 24 * 3600_000;

// Local orphan reconciliation: a file no receipt_local row points at is a
// photo that was uploaded (READY), removed, replaced or discarded. Run at
// launch, after the receipt pass. Rows of every account count, so another
// signed-in account's pending photos are never touched.
// `minAgeMs` 0 is for explicit wipes, where nothing is still being added.
export async function sweepReceiptFiles(db: SqlDb, files: ReceiptFiles, now: number, minAgeMs = SWEEP_MIN_AGE_MS): Promise<number> {
  const keep = new Set(
    (await db.getAllAsync<{ local_uri: string }>('SELECT local_uri FROM receipt_local', [])).map((r) => r.local_uri),
  );
  let removed = 0;
  for (const f of await files.list()) {
    if (keep.has(f.uri) || (f.modifiedAt !== null && now - f.modifiedAt < minAgeMs)) continue;
    await files.remove(f.uri);
    removed++;
  }
  return removed;
}
