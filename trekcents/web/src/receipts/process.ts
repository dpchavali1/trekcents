import { RECEIPT_LIMITS, looksLikeJpeg } from '../../../src/domain/receipts';

/** Longest edge after resizing, and the quality ladder, as on mobile (2000 px, 0.7 then 0.35). */
export const MAX_EDGE = 2000;
export const QUALITIES = [0.7, 0.5, 0.35] as const;
/** A file this large is refused before decoding so a huge image cannot exhaust memory. */
export const MAX_INPUT_BYTES = 40 * 1024 * 1024;

export type ReceiptProblem = 'NOT_IMAGE' | 'TOO_BIG_INPUT' | 'UNREADABLE' | 'TOO_BIG_OUTPUT';
export class ReceiptError extends Error {
  constructor(readonly problem: ReceiptProblem) { super(problem); }
}

export interface Processed { blob: Blob; sha256: string; byteSize: number }

/** The browser parts, injectable so the policy is testable without a canvas. */
export interface Codec {
  /** Decode with EXIF orientation applied; returns pixel size and a way to encode at a target size. */
  decode(file: Blob): Promise<{ width: number; height: number; encode(width: number, height: number, quality: number): Promise<Blob | null>; close(): void }>;
}

export const browserCodec: Codec = {
  async decode(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return {
      width: bitmap.width, height: bitmap.height,
      close: () => bitmap.close(),
      encode(width, height, quality) {
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return Promise.resolve(null);
        // JPEG has no alpha: paint white first so transparent PNGs do not turn black.
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height);
        ctx.drawImage(bitmap, 0, 0, width, height);
        return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      },
    };
  },
};

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Resize to 2000 px, re-encode as JPEG (which drops EXIF/GPS), keep it under the shared byte limit and hash it.
 * The canvas re-encode is the metadata strip: nothing from the original file is copied into the output.
 */
export async function processReceipt(file: Blob, codec: Codec = browserCodec): Promise<Processed> {
  if (!file.type.startsWith('image/')) throw new ReceiptError('NOT_IMAGE');
  if (file.size > MAX_INPUT_BYTES) throw new ReceiptError('TOO_BIG_INPUT');
  let img: Awaited<ReturnType<Codec['decode']>>;
  try { img = await codec.decode(file); } catch { throw new ReceiptError('UNREADABLE'); }
  try {
    if (!(img.width > 0 && img.height > 0)) throw new ReceiptError('UNREADABLE');
    const scale = Math.min(1, MAX_EDGE / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale)), h = Math.max(1, Math.round(img.height * scale));
    for (const q of QUALITIES) {
      const blob = await img.encode(w, h, q);
      if (!blob) throw new ReceiptError('UNREADABLE');
      if (blob.size === 0 || blob.size > RECEIPT_LIMITS.maxBytes) continue;
      const buf = await blob.arrayBuffer();
      if (!looksLikeJpeg(new Uint8Array(buf))) throw new ReceiptError('UNREADABLE');
      return { blob, sha256: await sha256Hex(buf), byteSize: buf.byteLength };
    }
    throw new ReceiptError('TOO_BIG_OUTPUT');
  } finally { img.close(); }
}

export const receiptProblemMessage: Record<ReceiptProblem, string> = {
  NOT_IMAGE: 'Choose a photo or an image file.',
  TOO_BIG_INPUT: 'That file is too large. Choose a smaller photo.',
  UNREADABLE: 'This image could not be read. Try a different photo.',
  TOO_BIG_OUTPUT: 'This photo is still too large after shrinking. Try a different one.',
};
