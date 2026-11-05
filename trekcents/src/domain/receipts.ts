// Receipt contract shared by the app and Cloud Functions (spec 7.1, ADR-003).
// Bytes live in Cloud Storage at one opaque path per receipt; Firestore keeps
// only `groups/{g}/receipts/{r}` metadata with PENDING | READY | FAILED.
import { ValidationError, id, int, record } from './groupCommands';

export const RECEIPT_LIMITS = {
  // Spec 7.1 proposal: 5 MB after processing.
  maxBytes: 5 * 1024 * 1024,
  // Signed upload URLs live at most this long (ADR-003 §3). Reads need the requester's session, not a URL.
  urlTtlMs: 10 * 60_000,
} as const;

// Resize policy shared by the app and the web so a receipt is equally legible to every member.
// Long edge in px: keeps till slips legible at well under 1 MB.
export const RECEIPT_MAX_EDGE = 2000;
// Long scrolling screenshots (a ride receipt is ~1080x5500) would shrink to an unreadable width at
// RECEIPT_MAX_EDGE, so they keep up to this short edge, up to RECEIPT_MAX_LONG_EDGE. maxBytes still bounds the result.
const MIN_LEGIBLE_SHORT_EDGE = 1080;
export const RECEIPT_MAX_LONG_EDGE = 8000;

// The size to resize to (the other edge follows the aspect ratio), or null to keep the image as is.
export function receiptTargetSize(width: number, height: number): { width: number } | { height: number } | null {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  if (long <= RECEIPT_MAX_EDGE) return null;
  const scale = Math.min(1, Math.max(RECEIPT_MAX_EDGE / long, MIN_LEGIBLE_SHORT_EDGE / short), RECEIPT_MAX_LONG_EDGE / long);
  if (scale >= 1) return null;
  return width >= height ? { width: Math.round(width * scale) } : { height: Math.round(height * scale) };
}

// Retention (spec 9.2 asks for a schedule before production; these are the
// proposed values, owner to confirm). Cleanup runs daily.
export const RECEIPT_RETENTION = {
  // A receipt never finished uploading: give up, delete bytes, mark FAILED.
  pendingTtlMs: 7 * 24 * 3600_000,
  // Replaced/removed photo, or a stray object with no metadata: grace period
  // so an in-flight upload or a just-issued URL isn't cut off.
  unreferencedGraceMs: 24 * 3600_000,
  // A deleted expense keeps its photo while the tombstone is restorable.
  deletedExpenseMs: 30 * 24 * 3600_000,
} as const;

export const RECEIPT_CONTENT_TYPE = 'image/jpeg';
export const RECEIPTS_PREFIX = 'receipts/';

// Each upload attempt gets its own key, so clearing a dead attempt's bytes never touches a later one's.
// Keys without an attempt are from before that and stay valid.
export const receiptPath = (groupId: string, receiptId: string, attempt?: string) =>
  `${RECEIPTS_PREFIX}${groupId}/${receiptId}${attempt ? `.${attempt}` : ''}.jpg`;

export function parseReceiptPath(path: string): { groupId: string; receiptId: string } | null {
  const m = /^receipts\/([A-Za-z0-9_-]{1,64})\/([A-Za-z0-9_-]{1,64})(?:\.[A-Za-z0-9_-]{1,32})?\.jpg$/.exec(path);
  return m ? { groupId: m[1], receiptId: m[2] } : null;
}

const SHA256 = /^[0-9a-f]{64}$/;

export interface IssueReceiptUploadRequest {
  groupId: string;
  expenseId: string;
  receiptId: string;
  sha256: string; // lowercase hex of the exact bytes to upload
  byteSize: number;
}

export function parseIssueReceiptUpload(v: unknown): IssueReceiptUploadRequest {
  const r = record(v, ['groupId', 'expenseId', 'receiptId', 'sha256', 'byteSize']);
  const sha256 = r.sha256;
  if (typeof sha256 !== 'string' || !SHA256.test(sha256)) throw new ValidationError('sha256');
  return {
    groupId: id(r, 'groupId'),
    expenseId: id(r, 'expenseId'),
    receiptId: id(r, 'receiptId'),
    sha256,
    byteSize: int(r, 'byteSize', 1, RECEIPT_LIMITS.maxBytes),
  };
}

export function parseGetReceiptUrl(v: unknown): { groupId: string; receiptId: string } {
  const r = record(v, ['groupId', 'receiptId']);
  return { groupId: id(r, 'groupId'), receiptId: id(r, 'receiptId') };
}

// How the phone must send the bytes. Production: a V4 signed PUT. The
// emulator can't sign, so it gets its own endpoint (functions/src/receipts.ts).
export interface UploadTarget {
  url: string;
  method: 'PUT' | 'POST';
  headers: Record<string, string>;
  expiresAt: number;
}

export type IssueReceiptUploadResult =
  | { status: 'UPLOAD'; revision: number; target: UploadTarget }
  // Already verified: nothing to send (a retry after a lost response).
  | { status: 'READY'; revision: number };

// JPEG files start with SOI + a marker (FF D8 FF).
export const looksLikeJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
