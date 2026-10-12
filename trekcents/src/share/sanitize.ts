// Incoming share data is hostile input (spec 8). Everything here is pure so it
// can be tested without a device: the screen supplies bytes and path roots.
export const MAX_SHARED_TEXT_INPUT = 64_000; // longer than any message; the parser still reads only the first 8,000
export const MAX_SHARED_IMAGE_BYTES = 25 * 1024 * 1024;
export const MAX_URI_LENGTH = 2048;

export type ShareFailure = 'NONE' | 'MULTIPLE' | 'UNSUPPORTED' | 'TOO_LARGE' | 'UNSAFE';

export interface IncomingPayload { value?: unknown; shareType?: unknown; mimeType?: unknown }

export type ValidatedShare =
  | { ok: true; kind: 'text'; text: string; isUrl: boolean }
  | { ok: true; kind: 'image'; uri: string }
  | { ok: false; failure: ShareFailure };

const fail = (failure: ShareFailure): ValidatedShare => ({ ok: false, failure });
const IMAGE_MIMES = new Set(['image/jpeg', 'image/png']);

// Shared links are text hints only; they are never opened or fetched. A scheme that
// can run code or reach local files is refused outright rather than shown.
const SAFE_URL = /^https?:\/\//i;
const UNSAFE_SCHEME = /^\s*(?:javascript|data|file|content|vbscript|intent|blob):/i;

export function isSafeImageUri(uri: string, fileRoots: readonly string[]): boolean {
  if (!uri || uri.length > MAX_URI_LENGTH) return false;
  if (/[\u0000-\u001f\u007f\\]/.test(uri)) return false;
  let decoded = uri;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      return false;
    }
  }
  if (/[\u0000-\u001f\u007f\\]/.test(decoded)) return false;
  if (decoded.split(/[/?#]/).some((seg) => seg === '..')) return false;
  if (/^content:\/\/[^/]+\/./i.test(decoded)) return true;
  if (/^file:\/\//i.test(decoded)) return fileRoots.some((root) => uri.startsWith(root) && uri.length > root.length);
  return false;
}

export function validateSharedPayloads(payloads: readonly IncomingPayload[], fileRoots: readonly string[]): ValidatedShare {
  if (payloads.length === 0) return fail('NONE');
  if (payloads.length > 1) return fail('MULTIPLE');
  const p = payloads[0];
  const value = typeof p.value === 'string' ? p.value : '';
  const mime = typeof p.mimeType === 'string' ? p.mimeType.toLowerCase().split(';')[0].trim() : '';
  if (!value) return fail('UNSUPPORTED');
  if (p.shareType === 'text' || p.shareType === 'url') {
    if (value.length > MAX_SHARED_TEXT_INPUT) return fail('TOO_LARGE');
    const isUrl = SAFE_URL.test(value.trim());
    if (UNSAFE_SCHEME.test(value)) return fail('UNSAFE');
    return { ok: true, kind: 'text', text: value, isUrl };
  }
  if (p.shareType === 'image' || IMAGE_MIMES.has(mime)) {
    if (mime && !IMAGE_MIMES.has(mime)) return fail('UNSUPPORTED');
    return isSafeImageUri(value, fileRoots) ? { ok: true, kind: 'image', uri: value } : fail('UNSAFE');
  }
  return fail('UNSUPPORTED');
}

// The sender's MIME type is only a claim; the first bytes decide.
export function sniffImageMime(head: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (head.length >= 8 && png.every((b, i) => head[i] === b)) return 'image/png';
  return null;
}
