import type { IssueReceiptUploadResult } from '../../../src/domain/receipts';
import { accountHeaders, call } from '../auth/api';
import type { Processed } from './process';
import { defaultVault, type ReceiptVault } from './vault';

/** Fired when the server has the bytes, so open groups re-read receipt status now instead of showing "unavailable" until the next poll. */
export const RECEIPT_UPLOADED = 'trekcents:receipt-uploaded';

export type UploadState = 'UPLOADING' | 'FAILED';
export interface LocalReceipt { groupId: string; expenseId: string; receiptId: string; processed: Processed; state: UploadState }

// A stalled byte transfer must fail (and show Retry) instead of leaving the photo "uploading" forever.
const BYTES_TIMEOUT_MS = 60_000;

// Bytes the server lacks are mirrored to the account's on-device vault, so a reload or a closed tab resumes them
// instead of leaving the expense "photo unavailable" (review finding 8). Memory stays the source of truth for this page.
let vault: ReceiptVault = defaultVault();
/** Tests swap in a vault that outlives a module reload. */
export const setReceiptVault = (v: ReceiptVault) => { vault = v; };
const quietly = (p: Promise<void>) => { void p.catch(() => {}); };
// The uid whose vault records this page restored; writes are filed under it. Bumped generation voids a restore in flight.
let owner: string | null = null;
let generation = 0;
const keep = (uid: string | null, kind: 'pending' | 'held', r: { groupId: string; expenseId: string; receiptId: string; requestId?: string; processed: Processed }) => {
  if (uid) quietly(vault.put({ uid, kind, savedAt: Date.now(), groupId: r.groupId, expenseId: r.expenseId, receiptId: r.receiptId, requestId: r.requestId, processed: r.processed }));
};

const items = new Map<string, LocalReceipt>();
let snapshot: LocalReceipt[] = [];
const listeners = new Set<() => void>();
const publish = () => { snapshot = [...items.values()]; listeners.forEach((l) => l()); };
export const subscribeReceipts = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const localReceipts = () => snapshot;
/**
 * Drops this page's photos. `keepVault` (an expired session, not a sign-out) leaves the on-device copies: they are
 * filed by uid, so the same account resumes them after signing back in, and another account's first restore deletes them.
 */
export const clearLocalReceipts = (opts: { keepVault?: boolean } = {}) => {
  generation++; owner = null; items.clear(); held.clear();
  if (!opts.keepVault) quietly(vault.clear());
  publish();
};

/** After sign-in: resume this account's unsent photos (once per uid) and re-hold photos still waiting for approval. */
export async function restoreLocalReceipts(uid: string) {
  if (owner === uid) return;
  owner = uid;
  const g = ++generation;
  const saved = await vault.load(uid, Date.now()).catch(() => []);
  if (g !== generation) return;
  for (const r of saved) {
    if (r.kind === 'held' && r.requestId && !held.has(r.receiptId)) held.set(r.receiptId, { groupId: r.groupId, expenseId: r.expenseId, receiptId: r.receiptId, requestId: r.requestId, processed: r.processed });
    else if (r.kind === 'pending' && !items.has(r.receiptId)) void uploadReceipt(r.groupId, r.expenseId, r.receiptId, r.processed);
  }
}

// Photos sent with an approval request. The bytes wait here (and in the vault) until the approved expense
// names the receipt; rejection, cancellation, expiry, staleness and sign-out drop them.
export interface HeldReceipt { groupId: string; expenseId: string; receiptId: string; requestId: string; processed: Processed }
const held = new Map<string, HeldReceipt>();
export const heldReceipts = () => [...held.values()];
/** `uid` is the account that sent the request; another account's photo is never held or filed here (review 11-07 #1). */
export const holdForApproval = (h: HeldReceipt, uid: string | null = owner) => { if (uid !== owner) return; held.set(h.receiptId, h); keep(uid, 'held', h); };
export function settleHeldReceipts(groupId: string, requests: { requestId: string; status: string; payload?: { expense?: { receiptId?: string } } }[]) {
  for (const h of [...held.values()]) {
    if (h.groupId !== groupId) continue;
    const r = requests.find((x) => x.requestId === h.requestId);
    if (!r || r.status === 'pending') continue;
    held.delete(h.receiptId);
    // Approved: uploadReceipt re-files the vault record as pending. Otherwise the bytes are dropped for good.
    if (r.status === 'approved' && r.payload?.expense?.receiptId === h.receiptId) void uploadReceipt(h.groupId, h.expenseId, h.receiptId, h.processed);
    else quietly(vault.remove(h.receiptId));
  }
}

/** Capability URLs are fetched without cookies or referrer and never stored, logged or put in the DOM. */
async function put(url: string, headers: Record<string, string>, blob: Blob): Promise<number> {
  const res = await fetch(url, { method: 'PUT', headers, body: blob, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(BYTES_TIMEOUT_MS) });
  return res.status;
}

/** Ask the Worker for an upload capability and send the bytes. Returns true once the server has them (or already had them). */
async function attempt(r: LocalReceipt): Promise<boolean> {
  const current = () => items.get(r.receiptId) === r;
  const issue = () => call<IssueReceiptUploadResult>('v2IssueReceiptUpload', {
    groupId: r.groupId, expenseId: r.expenseId, receiptId: r.receiptId, sha256: r.processed.sha256, byteSize: r.processed.byteSize,
  });
  const issued = await issue();
  if (!current()) return false;
  if (issued.status === 'READY') return true;
  const status = await put(issued.target.url, issued.target.headers, r.processed.blob);
  if (status >= 200 && status < 300) return true;
  if (status !== 412) return false;
  // 412 also means "not awaiting an upload" (failed, replaced, swept), which does not mean the server has the photo.
  // Ask again, and let the caller delete the only local copy only when the server says READY.
  const verified = await issue();
  return current() && verified.status === 'READY';
}

/**
 * Start (or retry) the upload for an already-saved expense. The expense is never rolled back if this fails.
 * `uid` is the account that saved it: when this page now shows another account, the photo is neither kept nor sent.
 */
export async function uploadReceipt(groupId: string, expenseId: string, receiptId: string, processed: Processed, uid: string | null = owner): Promise<boolean> {
  if (uid !== owner) return false;
  const r: LocalReceipt = { groupId, expenseId, receiptId, processed, state: 'UPLOADING' };
  items.set(receiptId, r); keep(uid, 'pending', r); publish();
  let ok = false;
  try { ok = await attempt(r); } catch { ok = false; }
  // Logout, discard, or a newer retry owns the entry now. Never resurrect its private bytes.
  if (items.get(receiptId) !== r) return false;
  if (ok) { items.delete(receiptId); quietly(vault.remove(receiptId)); window.dispatchEvent(new Event(RECEIPT_UPLOADED)); } else items.set(receiptId, { ...r, state: 'FAILED' });
  publish();
  return ok;
}

export const retryUpload = (receiptId: string) => {
  const r = items.get(receiptId);
  return r ? uploadReceipt(r.groupId, r.expenseId, r.receiptId, r.processed) : Promise.resolve(false);
};
export const discardLocalReceipt = (receiptId: string) => { items.delete(receiptId); quietly(vault.remove(receiptId)); publish(); };

/**
 * Fetch the bytes with this browser's own session and hand back an object URL for an <img>. The caller must revoke it.
 * The URL is not a capability (identity isolation item 11): the server checks the session and live access on every read.
 */
export async function viewReceipt(groupId: string, receiptId: string): Promise<string> {
  const target = await call<{ url: string }>('v2GetReceiptUrl', { groupId, receiptId });
  const res = await fetch(target.url, { headers: accountHeaders(), credentials: 'same-origin', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(BYTES_TIMEOUT_MS) });
  if (!res.ok) throw { status: res.status, code: 'RECEIPT_UNAVAILABLE' };
  return URL.createObjectURL(await res.blob());
}
