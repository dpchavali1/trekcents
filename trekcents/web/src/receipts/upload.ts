import type { IssueReceiptUploadResult } from '../../../src/domain/receipts';
import { accountHeaders, call } from '../auth/api';
import type { Processed } from './process';

/** Fired when the server has the bytes, so open groups re-read receipt status now instead of showing "unavailable" until the next poll. */
export const RECEIPT_UPLOADED = 'trekcents:receipt-uploaded';

export type UploadState = 'UPLOADING' | 'FAILED';
export interface LocalReceipt { groupId: string; expenseId: string; receiptId: string; processed: Processed; state: UploadState }

// A stalled byte transfer must fail (and show Retry) instead of leaving the photo "uploading" forever.
const BYTES_TIMEOUT_MS = 60_000;

// Bytes live in memory only: a reload drops them, and the expense shows "photo unavailable" until a new one is added.
const items = new Map<string, LocalReceipt>();
let snapshot: LocalReceipt[] = [];
const listeners = new Set<() => void>();
const publish = () => { snapshot = [...items.values()]; listeners.forEach((l) => l()); };
export const subscribeReceipts = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const localReceipts = () => snapshot;
export const clearLocalReceipts = () => { items.clear(); held.clear(); publish(); };

// Photos sent with an approval request. The bytes wait here (memory only, like the rest) until the approved expense
// names the receipt; rejection, cancellation, expiry, staleness and sign-out drop them.
export interface HeldReceipt { groupId: string; expenseId: string; receiptId: string; requestId: string; processed: Processed }
const held = new Map<string, HeldReceipt>();
export const heldReceipts = () => [...held.values()];
export const holdForApproval = (h: HeldReceipt) => { held.set(h.receiptId, h); };
export function settleHeldReceipts(groupId: string, requests: { requestId: string; status: string; payload?: { expense?: { receiptId?: string } } }[]) {
  for (const h of [...held.values()]) {
    if (h.groupId !== groupId) continue;
    const r = requests.find((x) => x.requestId === h.requestId);
    if (!r || r.status === 'pending') continue;
    held.delete(h.receiptId);
    if (r.status === 'approved' && r.payload?.expense?.receiptId === h.receiptId) void uploadReceipt(h.groupId, h.expenseId, h.receiptId, h.processed);
  }
}

/** Capability URLs are fetched without cookies or referrer and never stored, logged or put in the DOM. */
async function put(url: string, headers: Record<string, string>, blob: Blob): Promise<number> {
  const res = await fetch(url, { method: 'PUT', headers, body: blob, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(BYTES_TIMEOUT_MS) });
  return res.status;
}

/** Ask the Worker for an upload capability and send the bytes. Returns true once the server has them (or already had them). */
async function attempt(r: LocalReceipt): Promise<boolean> {
  const issued = await call<IssueReceiptUploadResult>('v2IssueReceiptUpload', {
    groupId: r.groupId, expenseId: r.expenseId, receiptId: r.receiptId, sha256: r.processed.sha256, byteSize: r.processed.byteSize,
  });
  if (items.get(r.receiptId) !== r) return false;
  if (issued.status === 'READY') return true;
  const status = await put(issued.target.url, issued.target.headers, r.processed.blob);
  return (status >= 200 && status < 300) || status === 412; // 412: an earlier upload landed; the server's verdict decides
}

/** Start (or retry) the upload for an already-saved expense. The expense is never rolled back if this fails. */
export async function uploadReceipt(groupId: string, expenseId: string, receiptId: string, processed: Processed): Promise<boolean> {
  const r: LocalReceipt = { groupId, expenseId, receiptId, processed, state: 'UPLOADING' };
  items.set(receiptId, r); publish();
  let ok = false;
  try { ok = await attempt(r); } catch { ok = false; }
  // Logout, discard, or a newer retry owns the entry now. Never resurrect its private bytes.
  if (items.get(receiptId) !== r) return false;
  if (ok) { items.delete(receiptId); window.dispatchEvent(new Event(RECEIPT_UPLOADED)); } else items.set(receiptId, { ...r, state: 'FAILED' });
  publish();
  return ok;
}

export const retryUpload = (receiptId: string) => {
  const r = items.get(receiptId);
  return r ? uploadReceipt(r.groupId, r.expenseId, r.receiptId, r.processed) : Promise.resolve(false);
};
export const discardLocalReceipt = (receiptId: string) => { items.delete(receiptId); publish(); };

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
