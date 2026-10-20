// Capture Inbox repository (Capture Engine V2, PR 02a). A capture is something the user saved to look at later; saving
// it is NOT saving an expense. Metadata lives in `capture_drafts` (SQLite), the image in an app-private file store
// behind `CaptureFiles`, injected so the whole policy is unit-tested without a device.
//
// Policy (MASTER-ROADMAP section 4, decision 6): 30 days, warning from day 25, at most 100 drafts and 100 MB, at the cap
// new saves are refused with a reason (nothing is evicted), discard deletes at once. Every read and write is scoped
// by `ownerUid`; another account's draft is never listed, opened or changed.
import type { SqlDb, DataDeps } from './sql';

export const CAPTURE_SCHEMA_VERSION = 1;
export const CAPTURE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const CAPTURE_WARN_AFTER_MS = 25 * 24 * 60 * 60 * 1000;
export const CAPTURE_MAX_DRAFTS = 100;
export const CAPTURE_MAX_BYTES = 100 * 1024 * 1024;
export const CAPTURE_SHARE_OVERFLOW_DRAFTS = 10;
export const CAPTURE_SHARE_OVERFLOW_BYTES = 20 * 1024 * 1024;
// A file with no row younger than this may be a save still in flight; the sweep leaves it alone.
export const ORPHAN_GRACE_MS = 10 * 60 * 1000;

export type CaptureSource = 'SHARE_IMAGE' | 'SHARE_TEXT' | 'SCAN' | 'PASTE' | 'WEB_UPLOAD';
// DISCARDED is part of the contract but never stored: discard deletes the row.
export type CaptureStatus = 'INBOX' | 'REVIEWING' | 'COMMITTED' | 'DISCARDED';

export interface CaptureCandidate {
  amountText?: string;
  currencyCode?: string;
  merchant?: string;
  transactionDate?: string;
  description?: string;
  requiresReview?: boolean;
}

export interface CaptureDraft {
  schemaVersion: number;
  captureId: string;
  ownerUid: string;
  source: CaptureSource;
  status: CaptureStatus;
  createdAt: number;
  updatedAt: number;
  imageRef?: string;
  suggestedGroupId?: string;
  candidate?: CaptureCandidate;
  committedExpenseId?: string;
}

export type CaptureFileFailure = 'TOO_LARGE' | 'INVALID' | 'DISK_FULL' | 'ERROR';
export class CaptureFileError extends Error {
  constructor(readonly code: CaptureFileFailure) {
    super(`capture file: ${code}`);
  }
}

export interface CaptureFiles {
  // Copies `sourceUri` into the private store as `captureId`, verifies it (size, real image bytes) and returns the
  // managed reference, its size and a SHA-256 of its bytes. Throws CaptureFileError and leaves no partial file.
  store(captureId: string, sourceUri: string): Promise<{ ref: string; bytes: number; digest: string }>;
  remove(ref: string): Promise<void>;
  list(): Promise<{ ref: string; modifiedAt: number | null }[]>;
  exists(ref: string): Promise<boolean>;
  uri(ref: string): string;
}

export type CreateFailure = 'INVALID' | 'CAP_COUNT' | 'CAP_BYTES' | 'TOO_LARGE' | 'BAD_FILE' | 'DISK_FULL' | 'ERROR';
export type CreateResult = { ok: true; draft: CaptureDraft; duplicate: boolean } | { ok: false; reason: CreateFailure };

export interface CreateInput {
  ownerUid: string;
  source: CaptureSource;
  // The shared/picked image. Absent for a text capture.
  sourceUri?: string;
  candidate?: CaptureCandidate;
  suggestedGroupId?: string;
  // Replay guard for captures with no file (a hash of the shared text). Images use the stored file's digest.
  dedupeKey?: string;
  // iOS share import: the envelope id, so replaying one envelope can only ever mean one draft (even once the first
  // has been added or discarded elsewhere in the 30 day window). Absent: a fresh id.
  captureId?: string;
  // An iOS extension share has a 24h lifetime, so it may go slightly past the Inbox limits rather than expire unseen.
  allowOverflow?: boolean;
}

interface Row {
  capture_id: string; schema_version: number; owner_uid: string; source: string; status: string;
  created_at: number; updated_at: number; image_ref: string | null; byte_size: number;
  suggested_group_id: string | null; candidate_json: string | null; dedupe_key: string | null; committed_expense_id: string | null;
}

const SOURCES: readonly string[] = ['SHARE_IMAGE', 'SHARE_TEXT', 'SCAN', 'PASTE', 'WEB_UPLOAD'];
const STATUSES: readonly string[] = ['INBOX', 'REVIEWING', 'COMMITTED'];
const ACTIVE = `status IN ('INBOX', 'REVIEWING')`;

function parseCandidate(json: string | null): CaptureCandidate | undefined {
  if (!json) return undefined;
  try {
    const v = JSON.parse(json) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
    const o = v as Record<string, unknown>;
    const s = (k: string) => (typeof o[k] === 'string' && (o[k] as string).length <= 200 ? (o[k] as string) : undefined);
    return { amountText: s('amountText'), currencyCode: s('currencyCode'), merchant: s('merchant'), transactionDate: s('transactionDate'), description: s('description'), requiresReview: o.requiresReview === true };
  } catch {
    return undefined; // a corrupt candidate means "Needs details", never a crash
  }
}

// A row this build can't read (future schema, unknown source/status) is skipped, not shown and not deleted.
function toDraft(r: Row): CaptureDraft | null {
  if (r.schema_version > CAPTURE_SCHEMA_VERSION || !SOURCES.includes(r.source) || !STATUSES.includes(r.status)) return null;
  return {
    schemaVersion: r.schema_version, captureId: r.capture_id, ownerUid: r.owner_uid,
    source: r.source as CaptureSource, status: r.status as CaptureStatus, createdAt: r.created_at, updatedAt: r.updated_at,
    imageRef: r.image_ref ?? undefined, suggestedGroupId: r.suggested_group_id ?? undefined,
    candidate: parseCandidate(r.candidate_json), committedExpenseId: r.committed_expense_id ?? undefined,
  };
}

export const captureExpiresAt = (d: Pick<CaptureDraft, 'createdAt'>) => d.createdAt + CAPTURE_RETENTION_MS;
export const captureExpired = (d: Pick<CaptureDraft, 'createdAt'>, now: number) => now >= captureExpiresAt(d);
// Day 25 on: the list says how long is left.
export const captureExpiresSoon = (d: Pick<CaptureDraft, 'createdAt'>, now: number) => now - d.createdAt >= CAPTURE_WARN_AFTER_MS && !captureExpired(d, now);
export const captureDaysLeft = (d: Pick<CaptureDraft, 'createdAt'>, now: number) => Math.max(0, Math.ceil((captureExpiresAt(d) - now) / 86_400_000));
// Already an expense (or about to be): never offer a second Add.
export const captureCommitted = (d: Pick<CaptureDraft, 'status' | 'committedExpenseId'>) => d.status === 'COMMITTED' || !!d.committedExpenseId;

export function createCaptureRepo(db: SqlDb, files: CaptureFiles, deps: Pick<DataDeps, 'uuid' | 'now'>) {
  // Creates are one at a time, so the cap check and the insert can't interleave across rapid shares.
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T,>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };
  const removeQuietly = (ref: string | null | undefined) => (ref ? files.remove(ref).catch(() => undefined) : Promise.resolve());

  async function active(ownerUid: string, dedupeKey: string): Promise<CaptureDraft | null> {
    const r = await db.getFirstAsync<Row>(`SELECT * FROM capture_drafts WHERE owner_uid = ? AND dedupe_key = ? AND ${ACTIVE}`, [ownerUid, dedupeKey]);
    return r ? toDraft(r) : null;
  }

  async function createOne(input: CreateInput): Promise<CreateResult> {
    if (!input.ownerUid || !SOURCES.includes(input.source) || (!input.sourceUri && !input.candidate)) return { ok: false, reason: 'INVALID' };
    const now = deps.now();
    if (input.captureId) {
      const same = await db.getFirstAsync<Row>('SELECT * FROM capture_drafts WHERE capture_id = ? AND owner_uid = ?', [input.captureId, input.ownerUid]);
      const sameDraft = same ? toDraft(same) : null;
      if (sameDraft) return { ok: true, draft: sameDraft, duplicate: true };
    }
    if (input.dedupeKey) {
      const dup = await active(input.ownerUid, input.dedupeKey);
      if (dup) return { ok: true, draft: dup, duplicate: true };
    }
    const totals = await db.getFirstAsync<{ n: number; bytes: number | null }>(`SELECT COUNT(*) AS n, SUM(byte_size) AS bytes FROM capture_drafts WHERE owner_uid = ? AND ${ACTIVE} AND created_at > ?`, [input.ownerUid, now - CAPTURE_RETENTION_MS]);
    const maxDrafts = CAPTURE_MAX_DRAFTS + (input.allowOverflow ? CAPTURE_SHARE_OVERFLOW_DRAFTS : 0);
    const maxBytes = CAPTURE_MAX_BYTES + (input.allowOverflow ? CAPTURE_SHARE_OVERFLOW_BYTES : 0);
    if ((totals?.n ?? 0) >= maxDrafts) return { ok: false, reason: 'CAP_COUNT' };

    const captureId = input.captureId ?? deps.uuid();
    let stored: { ref: string; bytes: number; digest: string } | null = null;
    if (input.sourceUri) {
      try {
        stored = await files.store(captureId, input.sourceUri); // file first, verified by the store
      } catch (e) {
        const code = e instanceof CaptureFileError ? e.code : 'ERROR';
        return { ok: false, reason: code === 'INVALID' ? 'BAD_FILE' : code };
      }
      if ((totals?.bytes ?? 0) + stored.bytes > maxBytes) {
        await removeQuietly(stored.ref);
        return { ok: false, reason: 'CAP_BYTES' };
      }
    }
    const dedupeKey = input.dedupeKey ?? stored?.digest ?? null;
    try {
      if (dedupeKey && !input.dedupeKey) {
        const dup = await active(input.ownerUid, dedupeKey); // same bytes shared again
        if (dup) {
          await removeQuietly(stored?.ref);
          return { ok: true, draft: dup, duplicate: true };
        }
      }
      await db.runAsync(
        `INSERT INTO capture_drafts (capture_id, schema_version, owner_uid, source, status, created_at, updated_at, image_ref, byte_size, suggested_group_id, candidate_json, dedupe_key)
         VALUES (?, ?, ?, ?, 'INBOX', ?, ?, ?, ?, ?, ?, ?)`,
        [captureId, CAPTURE_SCHEMA_VERSION, input.ownerUid, input.source, now, now, stored?.ref ?? null, stored?.bytes ?? 0, input.suggestedGroupId ?? null, input.candidate ? JSON.stringify(input.candidate) : null, dedupeKey],
      );
    } catch {
      await removeQuietly(stored?.ref); // no row, so no file may stay behind
      return { ok: false, reason: 'ERROR' };
    }
    const row = await db.getFirstAsync<Row>('SELECT * FROM capture_drafts WHERE capture_id = ?', [captureId]);
    const draft = row ? toDraft(row) : null;
    return draft ? { ok: true, draft, duplicate: false } : { ok: false, reason: 'ERROR' };
  }

  async function sweepRows(rows: Row[]) {
    for (const r of rows) {
      await db.runAsync('DELETE FROM capture_drafts WHERE capture_id = ?', [r.capture_id]);
      await removeQuietly(r.image_ref); // if this fails the file is an orphan the next sweep removes
    }
  }

  // Step 1 of a commit: remember which expense this capture became. The first mapping wins, so a retry can't
  // point one capture at two expenses. Returns the mapping now in force.
  async function recordExpense(ownerUid: string, captureId: string, expenseId: string): Promise<string | null> {
    await db.runAsync(`UPDATE capture_drafts SET committed_expense_id = ?, updated_at = ? WHERE capture_id = ? AND owner_uid = ? AND committed_expense_id IS NULL`, [expenseId, deps.now(), captureId, ownerUid]);
    return (await db.getFirstAsync<{ committed_expense_id: string | null }>('SELECT committed_expense_id FROM capture_drafts WHERE capture_id = ? AND owner_uid = ?', [captureId, ownerUid]))?.committed_expense_id ?? null;
  }

  return {
    recordExpense,
    create: (input: CreateInput) => exclusive(() => createOne(input)),

    // Newest first. Pending items only (INBOX and REVIEWING look the same to the user); lapsed ones are hidden even before the sweep.
    async list(ownerUid: string): Promise<CaptureDraft[]> {
      const rows = await db.getAllAsync<Row>(`SELECT * FROM capture_drafts WHERE owner_uid = ? AND ${ACTIVE} AND created_at > ? ORDER BY created_at DESC`, [ownerUid, deps.now() - CAPTURE_RETENTION_MS]);
      return rows.map(toDraft).filter((d): d is CaptureDraft => d !== null);
    },

    async count(ownerUid: string): Promise<number> {
      return (await db.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM capture_drafts WHERE owner_uid = ? AND ${ACTIVE} AND created_at > ?`, [ownerUid, deps.now() - CAPTURE_RETENTION_MS]))?.n ?? 0;
    },

    async get(ownerUid: string, captureId: string): Promise<CaptureDraft | null> {
      const r = await db.getFirstAsync<Row>('SELECT * FROM capture_drafts WHERE capture_id = ? AND owner_uid = ?', [captureId, ownerUid]);
      return r ? toDraft(r) : null;
    },

    // Opening a draft for review. Not a lock: a REVIEWING draft opens again after a restart.
    async markReviewing(ownerUid: string, captureId: string): Promise<void> {
      await db.runAsync(`UPDATE capture_drafts SET status = 'REVIEWING', updated_at = ? WHERE capture_id = ? AND owner_uid = ? AND status = 'INBOX'`, [deps.now(), captureId, ownerUid]);
    },

    // Step 2: the Inbox no longer lists it and its image is deleted (a kept receipt was copied by the expense itself).
    // Safe to repeat; if the app dies between the two steps, `captureCommitted` still says "already added".
    async markCommitted(ownerUid: string, captureId: string, expenseId: string): Promise<boolean> {
      const mapped = await recordExpense(ownerUid, captureId, expenseId);
      if (!mapped) return false;
      const row = await db.getFirstAsync<Row>('SELECT * FROM capture_drafts WHERE capture_id = ? AND owner_uid = ?', [captureId, ownerUid]);
      await db.runAsync(`UPDATE capture_drafts SET status = 'COMMITTED', image_ref = NULL, byte_size = 0, updated_at = ? WHERE capture_id = ? AND owner_uid = ?`, [deps.now(), captureId, ownerUid]);
      await removeQuietly(row?.image_ref);
      return true;
    },

    // Startup repair: a pending draft whose expense was saved (the capture id is the expense id) or whose mapping was
    // recorded, but which never reached COMMITTED because the app died or the step failed. Returns how many were finished.
    async reconcile(ownerUid: string): Promise<number> {
      const pending = await db.getAllAsync<{ capture_id: string; committed_expense_id: string | null }>(
        `SELECT capture_id, committed_expense_id FROM capture_drafts WHERE owner_uid = ? AND ${ACTIVE}`, [ownerUid]);
      if (pending.length === 0) return 0;
      const ids = pending.map((p) => p.capture_id);
      // Deleted expenses count: the id is taken and cannot be saved again. Only expenses this account wrote.
      const saved = new Set((await db.getAllAsync<{ expense_id: string }>(
        `SELECT expense_id FROM expenses WHERE local_uid = ? AND expense_id IN (${ids.map(() => '?').join(',')})`, [ownerUid, ...ids])).map((r) => r.expense_id));
      let done = 0;
      for (const p of pending) {
        const expenseId = p.committed_expense_id ?? (saved.has(p.capture_id) ? p.capture_id : null);
        if (expenseId && (await this.markCommitted(ownerUid, p.capture_id, expenseId))) done += 1;
      }
      return done;
    },

    // Immediate and permanent: row first (so it can't be listed again), then the file.
    async discard(ownerUid: string, captureId: string): Promise<boolean> {
      const row = await db.getFirstAsync<Row>('SELECT * FROM capture_drafts WHERE capture_id = ? AND owner_uid = ?', [captureId, ownerUid]);
      if (!row) return false;
      await db.runAsync('DELETE FROM capture_drafts WHERE capture_id = ? AND owner_uid = ?', [captureId, ownerUid]);
      await removeQuietly(row.image_ref);
      return true;
    },

    // Retention: drafts older than 30 days (any owner; the clock doesn't care whose they are), committed rows included.
    async purgeExpired(): Promise<number> {
      const rows = await db.getAllAsync<Row>('SELECT * FROM capture_drafts WHERE created_at <= ?', [deps.now() - CAPTURE_RETENTION_MS]);
      await sweepRows(rows);
      return rows.length;
    },

    // Files with no row (a crash between file and row, a failed delete, a wiped table) are removed once older than
    // the grace period. A row whose file is gone keeps its details and loses the dangling reference.
    async purgeOrphans(graceMs: number = ORPHAN_GRACE_MS): Promise<{ files: number; rows: number }> {
      const refs = new Set((await db.getAllAsync<{ image_ref: string }>('SELECT image_ref FROM capture_drafts WHERE image_ref IS NOT NULL', [])).map((r) => r.image_ref));
      const now = deps.now();
      let removed = 0;
      for (const f of await files.list().catch(() => [])) {
        if (refs.has(f.ref)) continue;
        if (graceMs > 0 && f.modifiedAt !== null && now - f.modifiedAt < graceMs) continue;
        await files.remove(f.ref).then(() => { removed += 1; }, () => undefined);
      }
      let fixed = 0;
      for (const ref of refs) {
        if (await files.exists(ref).catch(() => true)) continue;
        await db.runAsync('UPDATE capture_drafts SET image_ref = NULL, byte_size = 0 WHERE image_ref = ?', [ref]);
        fixed += 1;
      }
      return { files: removed, rows: fixed };
    },

    // Whether a draft's image can still be read (a file lost to the OS or by hand). False means "enter the details yourself".
    async imageUri(draft: CaptureDraft): Promise<string | null> {
      if (!draft.imageRef) return null;
      return (await files.exists(draft.imageRef).catch(() => false)) ? files.uri(draft.imageRef) : null;
    },
  };
}

export type CaptureRepo = ReturnType<typeof createCaptureRepo>;
