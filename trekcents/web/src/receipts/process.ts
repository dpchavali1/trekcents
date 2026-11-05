import { RECEIPT_LIMITS, RECEIPT_MAX_EDGE, looksLikeJpeg, receiptTargetSize } from '../../../src/domain/receipts';

/** Usual longest edge after resizing (tall receipts keep a legible width, see receiptTargetSize), and the quality ladder, as on mobile. */
export const MAX_EDGE = RECEIPT_MAX_EDGE;
export const QUALITIES = [0.7, 0.5, 0.35] as const;
/** A file this large is refused before decoding so a huge image cannot exhaust memory. */
export const MAX_INPUT_BYTES = 40 * 1024 * 1024;

/** Decompression-bomb guard: a small file can still decode to a huge bitmap, so the pixel count and edge are capped too. */
export const MAX_PIXELS = 50_000_000;
export const MAX_SOURCE_EDGE = 12_000;
export const tooManyPixels = (w: number, h: number) => w * h > MAX_PIXELS || Math.max(w, h) > MAX_SOURCE_EDGE;

export type ReceiptProblem = 'NOT_IMAGE' | 'TOO_BIG_INPUT' | 'TOO_MANY_PIXELS' | 'UNREADABLE' | 'TOO_BIG_OUTPUT';
export class ReceiptError extends Error {
  constructor(readonly problem: ReceiptProblem) { super(problem); }
}

export interface Processed { blob: Blob; sha256: string; byteSize: number }

/** The browser parts, injectable so the policy is testable without a canvas. */
export interface Codec {
  /** Decode with EXIF orientation applied; returns pixel size and a way to encode at a target size. */
  decode(file: Blob): Promise<{
    width: number; height: number; encode(width: number, height: number, quality: number): Promise<Blob | null>; close(): void;
    /** Full-width band [top, top + bandHeight) of the image as scaled to `width` x `height`; used for tiled OCR. */
    encodeBand?(width: number, height: number, top: number, bandHeight: number, quality: number): Promise<Blob | null>;
  }>;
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
      encodeBand(width, height, top, bandHeight, quality) {
        const canvas = document.createElement('canvas');
        canvas.width = width; canvas.height = bandHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return Promise.resolve(null);
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, bandHeight);
        const k = bitmap.height / height; // source pixels per scaled pixel
        ctx.drawImage(bitmap, 0, top * k, bitmap.width, bandHeight * k, 0, 0, width, bandHeight);
        return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      },
    };
  },
};

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Pixel size read from the file header (PNG, GIF, WebP, JPEG) without decoding, or null when it is not recognised.
 * It lets a decompression bomb be refused before createImageBitmap allocates the bitmap.
 */
export async function sniffDimensions(file: Blob): Promise<{ width: number; height: number } | null> {
  const b = new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer());
  const u16 = (i: number) => (b[i] << 8) | b[i + 1], u32 = (i: number) => u16(i) * 65536 + u16(i + 2);
  const l16 = (i: number) => b[i] | (b[i + 1] << 8), l24 = (i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
  const tag = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length >= 24 && b[0] === 0x89 && tag(1, 'PNG')) return { width: u32(16), height: u32(20) };
  if (b.length >= 10 && tag(0, 'GIF8')) return { width: l16(6), height: l16(8) };
  if (b.length >= 30 && tag(0, 'RIFF') && tag(8, 'WEBP')) {
    if (tag(12, 'VP8X')) return { width: l24(24) + 1, height: l24(27) + 1 };
    if (tag(12, 'VP8L')) { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] * 2 ** 24); return { width: (v & 0x3fff) + 1, height: ((v >> 14) & 0x3fff) + 1 }; }
    if (tag(12, 'VP8 ')) return { width: l16(26) & 0x3fff, height: l16(28) & 0x3fff };
    return null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 9 < b.length;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: u16(i + 7), height: u16(i + 5) };
      i += 2 + u16(i + 2);
    }
  }
  return null;
}

/** Refuses an oversize image from its header alone; decode-time dimensions are checked again by the caller. */
export async function assertSafeImage(file: Blob): Promise<void> {
  if (!file.type.startsWith('image/')) throw new ReceiptError('NOT_IMAGE');
  if (file.size > MAX_INPUT_BYTES) throw new ReceiptError('TOO_BIG_INPUT');
  const dim = await sniffDimensions(file).catch(() => null);
  if (dim && tooManyPixels(dim.width, dim.height)) throw new ReceiptError('TOO_MANY_PIXELS');
}

/**
 * Resize with the shared policy (2000 px long edge; tall receipts keep a legible width), re-encode as JPEG (which drops EXIF/GPS), keep it under the shared byte limit and hash it.
 * The canvas re-encode is the metadata strip: nothing from the original file is copied into the output.
 */
export async function processReceipt(file: Blob, codec: Codec = browserCodec): Promise<Processed> {
  await assertSafeImage(file);
  let img: Awaited<ReturnType<Codec['decode']>>;
  try { img = await codec.decode(file); } catch { throw new ReceiptError('UNREADABLE'); }
  try {
    if (!(img.width > 0 && img.height > 0)) throw new ReceiptError('UNREADABLE');
    if (tooManyPixels(img.width, img.height)) throw new ReceiptError('TOO_MANY_PIXELS');
    // Mobile's policy: a tall scrolling receipt keeps a ~1080 px width instead of shrinking to ~393 px.
    const target = receiptTargetSize(img.width, img.height);
    const scale = !target ? 1 : 'width' in target ? target.width / img.width : target.height / img.height;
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
  TOO_MANY_PIXELS: 'This image is too large to read safely (over 50 megapixels or 12,000 pixels on a side). Choose a smaller photo.',
  UNREADABLE: 'This image could not be read. Try a different photo.',
  TOO_BIG_OUTPUT: 'This photo is still too large after shrinking. Try a different one.',
};
