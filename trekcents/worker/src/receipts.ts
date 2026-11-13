import { readCapped } from './body';
// Receipts through R2 (docs/CLOUDFLARE_PLAN.md 2.6), ported from functions/src/receipts.ts. Workers can't hand out
// signed bucket URLs on the free plan, so uploads are a Worker route guarded by short-lived HMAC capability tokens,
// and reads are a session-authenticated route (identity isolation item 11: no bearer read links). The upload route verifies size, JPEG magic and sha256 BEFORE writing to R2 and flips the receipt to
// READY/FAILED in the same request, which replaces the storage-finalize trigger: bad bytes are never stored.
import {
  RECEIPT_CONTENT_TYPE, RECEIPT_LIMITS, RECEIPT_RETENTION, RECEIPTS_PREFIX, looksLikeJpeg, parseGetReceiptUrl,
  parseIssueReceiptUpload, parseReceiptPath, receiptPath, type IssueReceiptUploadResult,
} from '../../src/domain/receipts';
import type { ExpenseDoc, ReceiptDoc } from '../../src/domain/schema';
import { READ, WRITE, accessGuard, requireAccess } from './access';
import { RATES, auditStmt, changeStmts, consumeRate, guardedBump, parse, withRetry } from './command';
import { b64url, fromB64url, randomToken, timingSafeEqual } from './crypto';
import type { Env } from './env';
import { commandError } from './errors';
import { requireNotLocked } from './webauth/principal';

const SYSTEM = 'system:receipts';
const enc = new TextEncoder();

interface ReceiptRow {
  group_id: string; receipt_id: string; expense_id: string; r2_key: string; status: 'PENDING' | 'READY' | 'FAILED';
  byte_size: number; sha256: string; failure_code: string | null; doc_json: string; revision: number; created_at: number; updated_at: number;
}
const sha256Hex = async (b: Uint8Array) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
const readDoc = (r: ReceiptRow) => JSON.parse(r.doc_json) as ReceiptDoc;
const loadReceipt = (db: D1Database, groupId: string, receiptId: string) =>
  db.prepare('SELECT * FROM receipts WHERE group_id = ? AND receipt_id = ?').bind(groupId, receiptId).first<ReceiptRow>();

// ---- capability tokens -------------------------------------------------------------------------------------------
interface Cap { k: 'u'; g: string; r: string; u: string; h: string; s: number; e: number }

async function hmac(env: Env, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.RECEIPT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
export async function signCap(env: Env, cap: Cap): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(cap)));
  return `${body}.${await hmac(env, body)}`;
}
async function openCap(env: Env, token: string, kind: Cap['k'], now: number): Promise<Cap> {
  const [body, sig] = token.split('.');
  const bad = () => commandError('permission-denied', 'ACCESS_DENIED', 'Link is not valid.');
  if (!body || !sig || !timingSafeEqual(sig, await hmac(env, body))) throw bad();
  let cap: Cap;
  try { cap = JSON.parse(new TextDecoder().decode(fromB64url(body))) as Cap; } catch { throw bad(); }
  if (cap.k !== kind || !(cap.e > now)) throw bad();
  return cap;
}

// ---- commands ---------------------------------------------------------------------------------------------------
// Moves a receipt PENDING -> READY/FAILED (or FAILED -> deleted bytes handled by callers). Skips if it changed under us.
async function settle(env: Env, groupId: string, receiptId: string, expectedRevision: number, failureCode: string | null, now: number, actor: string,
  upload?: { uid: string; key: string }): Promise<'done' | 'skipped'> {
  const db = env.DB;
  return withRetry(async () => {
    const guards: D1PreparedStatement[] = [];
    if (upload) {
      await requireNotLocked(env, upload.uid);
      const access = await requireAccess(db, upload.uid, groupId, WRITE);
      guards.push(accessGuard(db, groupId, upload.uid, access.revision));
      guards.push(db.prepare(`UPDATE groups SET next_seq = CASE WHEN
        NOT EXISTS (SELECT 1 FROM account_locks WHERE uid = ?1)
        AND EXISTS (SELECT 1 FROM receipts WHERE group_id = ?2 AND receipt_id = ?3 AND status = 'PENDING' AND revision = ?4)
        THEN next_seq ELSE NULL END WHERE group_id = ?2`).bind(upload.uid, groupId, receiptId, expectedRevision));
    }
    const row = await loadReceipt(db, groupId, receiptId);
    if (!row || row.status !== 'PENDING' || row.revision !== expectedRevision) return 'skipped' as const;
    const seq = (await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(groupId).first<{ next_seq: number }>())?.next_seq;
    if (seq === undefined) return 'skipped' as const;
    const revision = row.revision + 1;
    const status = failureCode ? 'FAILED' : 'READY';
    const storagePath = upload?.key ?? row.r2_key;
    const next: ReceiptDoc = { ...readDoc(row), storagePath, status, failureCode, revision, updatedAt: now, updatedByUid: actor };
    await db.batch([
      ...guards,
      guardedBump(db, 'receipts', 'revision', 'group_id = ? AND receipt_id = ?', row.revision, revision, [groupId, receiptId],
        'r2_key = ?, status = ?, failure_code = ?, doc_json = ?, updated_at = ?', [storagePath, status, failureCode, JSON.stringify(next), now]),
      ...changeStmts(db, groupId, seq, [{ entityType: 'receipt', entityId: receiptId, revision }]),
      auditStmt(db, { groupId, type: failureCode ? 'RECEIPT_FAILED' : 'RECEIPT_READY', actorUid: actor, at: now, subjectId: receiptId,
        after: { byteSize: row.byte_size, ...(failureCode && { failureCode }) } }, seq),
    ]);
    return 'done' as const;
  });
}

export async function issueReceiptUpload(env: Env, uid: string, data: unknown, now: number, _ip: string, origin: string): Promise<IssueReceiptUploadResult> {
  const db = env.DB;
  const req = parse(parseIssueReceiptUpload, data);
  await requireAccess(db, uid, req.groupId, WRITE);
  await consumeRate(db, RATES.receiptUpload, uid, now);
  const key = receiptPath(req.groupId, req.receiptId, randomToken(9));

  const out = await withRetry(async () => {
    const me = await requireAccess(db, uid, req.groupId, WRITE);
    const seq = (await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(req.groupId).first<{ next_seq: number }>())!.next_seq;
    const expense = await db.prepare('SELECT doc_json FROM expenses WHERE group_id = ? AND expense_id = ?').bind(req.groupId, req.expenseId).first<{ doc_json: string }>();
    // The expense syncs first and names the receipt; that binds a receipt id to one expense in one group.
    const e = expense ? JSON.parse(expense.doc_json) as ExpenseDoc : undefined;
    if (!e || e.receiptId !== req.receiptId) throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Expense does not use this receipt.');
    if (e.deletedAt != null) throw commandError('failed-precondition', 'EXPENSE_DELETED', 'Expense was deleted.');

    const cur = await loadReceipt(db, req.groupId, req.receiptId);
    if (cur && cur.expense_id !== req.expenseId) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Receipt belongs elsewhere.');
    if (cur && cur.status !== 'FAILED') {
      if (cur.sha256 !== req.sha256 || cur.byte_size !== req.byteSize) throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Receipt content differs.');
      return { ready: cur.status === 'READY', revision: cur.revision };
    }
    // New, or FAILED and being retried under a fresh key (a failed upload never stored bytes, but clear any leftovers).
    if (cur) await env.RECEIPTS.delete(cur.r2_key);
    const revision = (cur?.revision ?? 0) + 1;
    const doc: ReceiptDoc = {
      receiptId: req.receiptId, expenseId: req.expenseId, storagePath: key, status: 'PENDING', contentType: RECEIPT_CONTENT_TYPE,
      byteSize: req.byteSize, sha256: req.sha256, failureCode: null, createdAt: cur?.created_at ?? now, createdByUid: cur ? readDoc(cur).createdByUid : uid,
      revision, updatedAt: now, updatedByUid: uid,
    };
    await db.batch([
      accessGuard(db, req.groupId, uid, me.revision),
      cur
        ? guardedBump(db, 'receipts', 'revision', 'group_id = ? AND receipt_id = ?', cur.revision, revision, [req.groupId, req.receiptId],
          'r2_key = ?, status = ?, byte_size = ?, sha256 = ?, failure_code = NULL, doc_json = ?, updated_at = ?', [key, 'PENDING', req.byteSize, req.sha256, JSON.stringify(doc), now])
        : db.prepare(`INSERT INTO receipts (group_id, receipt_id, expense_id, r2_key, status, byte_size, sha256, failure_code, doc_json, revision, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'PENDING', ?, ?, NULL, ?, 1, ?, ?)`).bind(req.groupId, req.receiptId, req.expenseId, key, req.byteSize, req.sha256, JSON.stringify(doc), now, now),
      ...changeStmts(db, req.groupId, seq, [{ entityType: 'receipt', entityId: req.receiptId, revision }]),
    ]);
    return { ready: false, revision };
  });

  if (out.ready) return { status: 'READY', revision: out.revision };
  const expiresAt = now + RECEIPT_LIMITS.urlTtlMs;
  const token = await signCap(env, { k: 'u', g: req.groupId, r: req.receiptId, u: uid, h: req.sha256, s: req.byteSize, e: expiresAt });
  return { status: 'UPLOAD', revision: out.revision, target: { url: `${origin}/v1/receipts/upload/${token}`, method: 'PUT', headers: { 'Content-Type': RECEIPT_CONTENT_TYPE }, expiresAt } };
}

// The URL is not a capability: reading it takes the requester's own session and live access (identity design,
// "Protection across groups"). This call only checks up front so the app can say why a photo is unavailable.
export async function getReceiptUrl(env: Env, uid: string, data: unknown, _now: number, _ip: string, origin: string) {
  const req = parse(parseGetReceiptUrl, data);
  await requireAccess(env.DB, uid, req.groupId, READ);
  const row = await loadReceipt(env.DB, req.groupId, req.receiptId);
  if (row?.status !== 'READY') throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Receipt not available.');
  return { url: `${origin}/v1/groups/${req.groupId}/receipts/${req.receiptId}`, headers: {} };
}

// ---- routes -----------------------------------------------------------------------------------------------------

export async function uploadReceipt(env: Env, request: Request, token: string, now: number): Promise<{ ok: true }> {
  const cap = await openCap(env, token, 'u', now);
  // The token outlives a removal by up to its TTL, so who may upload is decided now, not at issue.
  await requireNotLocked(env, cap.u);
  await requireAccess(env.DB, cap.u, cap.g, WRITE);
  const row = await loadReceipt(env.DB, cap.g, cap.r);
  if (!row || row.status !== 'PENDING' || row.sha256 !== cap.h || row.byte_size !== cap.s) {
    throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Receipt is not awaiting an upload.');
  }
  const key = row.r2_key;
  const settleUpload = (failureCode: string | null, storageKey = key) =>
    settle(env, cap.g, cap.r, row.revision, failureCode, now, SYSTEM, { uid: cap.u, key: storageKey });
  // Bytes already at this attempt's key mean an earlier PUT stored them but did not get to mark the receipt READY.
  // They were verified before they were written; check they still are, then resume finalizing instead of refusing forever.
  const resume = async () => {
    const obj = await env.RECEIPTS.get(key);
    if (!obj || obj.size !== cap.s) return false;
    const stored = new Uint8Array(await obj.arrayBuffer());
    if (!looksLikeJpeg(stored) || await sha256Hex(stored) !== cap.h) return false;
    // Only the request that flips it wins; a concurrent duplicate of a PUT that is finishing still gets "already uploaded".
    return await settleUpload(null) === 'done';
  };
  // Recover uploads staged at the pending key by an earlier Worker version.
  if (await env.RECEIPTS.head(key)) {
    if (await resume()) return { ok: true };
    throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Receipt already uploaded.');
  }

  const declared = Number(request.headers.get('Content-Length'));
  if (!Number.isSafeInteger(declared) || declared !== cap.s || declared > RECEIPT_LIMITS.maxBytes) {
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Wrong size.');
  }
  const reject = async (failureCode: string) => {
    await settleUpload(failureCode);
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Receipt rejected.');
  };
  if (request.headers.get('Content-Type')?.split(';')[0].trim() !== RECEIPT_CONTENT_TYPE) return reject('TYPE');
  const bytes = await readCapped(request.body, cap.s);
  if (!bytes || bytes.length !== cap.s) return reject('SIZE');
  if (!looksLikeJpeg(bytes)) return reject('TYPE');
  if (await sha256Hex(bytes) !== cap.h) return reject('HASH');

  // Give each PUT its own staged object. A losing upload can remove its bytes without touching a concurrent winner.
  await requireNotLocked(env, cap.u);
  await requireAccess(env.DB, cap.u, cap.g, WRITE);
  const staged = receiptPath(cap.g, cap.r, randomToken(18));
  const put = await env.RECEIPTS.put(staged, bytes, { httpMetadata: { contentType: RECEIPT_CONTENT_TYPE }, onlyIf: { etagDoesNotMatch: '*' } });
  if (!put) throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Receipt already uploaded.');
  try {
    if (await settleUpload(null, staged) === 'skipped') {
      throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Receipt is not awaiting an upload.');
    }
  } catch (error) {
    // A failed response can hide a committed batch. Only remove the object if D1 confirms it isn't referenced.
    const current = await loadReceipt(env.DB, cap.g, cap.r);
    if (current?.r2_key !== staged) await env.RECEIPTS.delete(staged);
    throw error;
  }
  return { ok: true };
}

// `uid` is the authenticated requester (bearer or web session), never whoever fetched the URL.
export async function readReceipt(env: Env, uid: string, groupId: string, receiptId: string): Promise<Response> {
  await requireAccess(env.DB, uid, groupId, READ);
  const row = await loadReceipt(env.DB, groupId, receiptId);
  if (row?.status !== 'READY') throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Receipt not available.');
  const obj = await env.RECEIPTS.get(row.r2_key);
  if (!obj) throw commandError('failed-precondition', 'RECEIPT_UNAVAILABLE', 'Receipt not available.');
  return new Response(obj.body, { headers: {
    'Content-Type': RECEIPT_CONTENT_TYPE, 'Cache-Control': 'private, no-store', 'Vary': 'Authorization, Cookie', 'Content-Length': String(obj.size),
  } });
}

// ---- cleanup (cron) ---------------------------------------------------------------------------------------------
export interface CleanupReport { purged: number; expired: number; strays: number }

// Daily orphan reconciliation (spec 7.1). A full scan is fine at beta scale (spec 13.2).
export async function cleanupReceipts(env: Env, now: number): Promise<CleanupReport> {
  const db = env.DB;
  const report: CleanupReport = { purged: 0, expired: 0, strays: 0 };
  const keep = new Set<string>();
  type Joined = ReceiptRow & { e_receipt: string | null; e_deleted: number | null };
  const JOIN = `SELECT r.*, e.receipt_id AS e_receipt, e.deleted_at AS e_deleted FROM receipts r
    LEFT JOIN expenses e ON e.group_id = r.group_id AND e.expense_id = r.expense_id`;
  // Held = an expense names this receipt and is live or still inside its tombstone window. Such a receipt is never purged.
  const heldCutoff = now - RECEIPT_RETENTION.deletedExpenseMs;
  const purgeable = (r: Joined) => {
    const referenced = r.e_receipt === r.receipt_id;
    const tombstoneOver = r.e_deleted != null && r.e_deleted < heldCutoff;
    return (!referenced && now - r.updated_at > RECEIPT_RETENTION.unreferencedGraceMs) || (referenced && tombstoneOver);
  };
  const { results } = await db.prepare(JOIN).all<Joined>();

  for (const r of results) {
    const idle = now - r.updated_at;
    if (purgeable(r)) {
      const purged = await withRetry(async () => {
        // The snapshot is stale by now (an expense may have been restored), so decide again from live rows...
        const live = await db.prepare(`${JOIN} WHERE r.group_id = ? AND r.receipt_id = ?`).bind(r.group_id, r.receipt_id).first<Joined>();
        if (!live || live.revision !== r.revision || !purgeable(live)) return false;
        const seq = (await db.prepare('SELECT next_seq FROM groups WHERE group_id = ?').bind(r.group_id).first<{ next_seq: number }>())?.next_seq;
        if (seq === undefined) return false;
        const res = await db.batch([
          // ...and abort the batch if an expense takes the receipt back between that read and this write (the retry then sees it).
          db.prepare(`UPDATE receipts SET revision = CASE WHEN EXISTS (SELECT 1 FROM expenses e WHERE e.group_id = ?1 AND e.expense_id = receipts.expense_id
              AND e.receipt_id = ?2 AND (e.deleted_at IS NULL OR e.deleted_at >= ?3)) THEN NULL ELSE revision END WHERE group_id = ?1 AND receipt_id = ?2`)
            .bind(r.group_id, r.receipt_id, heldCutoff),
          db.prepare('DELETE FROM receipts WHERE group_id = ? AND receipt_id = ? AND revision = ?').bind(r.group_id, r.receipt_id, r.revision),
          ...changeStmts(db, r.group_id, seq, [{ entityType: 'receipt', entityId: r.receipt_id, revision: r.revision + 1 }]),
          auditStmt(db, { groupId: r.group_id, type: 'RECEIPT_PURGED', actorUid: SYSTEM, at: now, subjectId: r.receipt_id }, seq),
        ]);
        return res[1].meta.changes === 1;
      });
      if (purged) { report.purged++; await env.RECEIPTS.delete(r.r2_key); } else keep.add(r.r2_key);
    } else if (r.status === 'PENDING' && idle > RECEIPT_RETENTION.pendingTtlMs) {
      // Expire first, then delete: an upload that went READY since our snapshot wins, and its bytes stay.
      // A retry after this uploads under a new key, so the delete only ever hits this attempt's bytes.
      // Bytes this attempt lands after the delete are under a FAILED receipt, which the stray sweep removes.
      if (await settle(env, r.group_id, r.receipt_id, r.revision, 'EXPIRED', now, SYSTEM) === 'done') {
        report.expired++;
        await env.RECEIPTS.delete(r.r2_key);
      } else keep.add(r.r2_key);
    } else if (r.status !== 'FAILED') keep.add(r.r2_key);
  }

  // Bytes with no live metadata: an upload that landed after its receipt was purged.
  let cursor: string | undefined;
  do {
    const page = await env.RECEIPTS.list({ prefix: RECEIPTS_PREFIX, cursor });
    for (const o of page.objects) {
      if (keep.has(o.key) || now - o.uploaded.getTime() <= RECEIPT_RETENTION.unreferencedGraceMs) continue;
      const ids = parseReceiptPath(o.key);
      if (ids) {
        const cur = await loadReceipt(db, ids.groupId, ids.receiptId);
        if (cur && cur.status !== 'FAILED' && cur.r2_key === o.key) continue;
      }
      await env.RECEIPTS.delete(o.key);
      report.strays++;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return report;
}
