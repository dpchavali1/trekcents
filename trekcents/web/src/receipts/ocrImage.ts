// OCR works from the original file at its own resolution, not from the compressed attachment (2000 px, q0.7):
// a tall ride receipt keeps a readable width and is read in bands (planTiles, shared with mobile). The working
// images live only inside this call and are never uploaded, stored or logged.
import { mergeTileLines, planTiles } from '../../../src/share/ocrTiles';
import { ReceiptError, assertSafeImage, browserCodec, tooManyPixels, type Codec } from './process';
import { createReceiptReader } from './ocr';

/** Longest edge of an ordinary (not tall) photo, and the width a tall one is read at. */
export const OCR_MAX_EDGE = 3200;
export const OCR_TALL_WIDTH = 2000;
const OCR_QUALITY = 0.92;

export interface OcrBand { top: number; height: number }
export interface OcrPlan { width: number; height: number; bands: OcrBand[] }

/** Working size and bands for an image of this size; one band covering everything when it is not tall. */
export function planOcrImage(srcWidth: number, srcHeight: number): OcrPlan {
  const tall = planTiles(srcWidth, srcHeight).length > 0;
  const scale = Math.min(1, tall ? OCR_TALL_WIDTH / srcWidth : OCR_MAX_EDGE / Math.max(srcWidth, srcHeight));
  const width = Math.max(1, Math.round(srcWidth * scale)), height = Math.max(1, Math.round(srcHeight * scale));
  const tiles = planTiles(width, height);
  return { width, height, bands: tiles.length ? tiles.map((r) => ({ top: r.originY, height: r.height })) : [{ top: 0, height }] };
}

/** The lines on the bill, or null when it could not be read. Throws ReceiptError for a file that must be refused. */
export async function readReceiptFile(
  file: Blob,
  codec: Codec = browserCodec,
  read?: (photo: Blob) => Promise<string[] | null>,
): Promise<string[] | null> {
  await assertSafeImage(file);
  let img: Awaited<ReturnType<Codec['decode']>>;
  try { img = await codec.decode(file); } catch { throw new ReceiptError('UNREADABLE'); }
  // Without an injected reader, one engine serves every band of the receipt.
  const reader = read ? null : createReceiptReader();
  const readBand = read ?? reader!.read;
  try {
    if (!(img.width > 0 && img.height > 0)) throw new ReceiptError('UNREADABLE');
    if (tooManyPixels(img.width, img.height)) throw new ReceiptError('TOO_MANY_PIXELS');
    const plan = planOcrImage(img.width, img.height);
    const bands: string[][] = [];
    for (const band of plan.bands) {
      const whole = band.height === plan.height || !img.encodeBand;
      const blob = whole ? await img.encode(plan.width, plan.height, OCR_QUALITY) : await img.encodeBand!(plan.width, plan.height, band.top, band.height, OCR_QUALITY);
      // A band that cannot be encoded or read costs only its own lines; the rest of the receipt is kept.
      const lines = blob ? await readBand(blob) : null;
      if (lines) bands.push(lines);
      else if (whole) return null;
      if (whole) break;
    }
    return bands.length ? mergeTileLines(bands) : null;
  } finally { img.close(); reader?.close(); }
}
