// Device side of receipts (ADR-003 §1, §4): shrink and re-encode the picked
// photo, keep it in app storage, hash it, and upload it with expo-file-system.
// Never `firebase/storage`: its uploads are unsupported on React Native
// (spec 7.1, AT-041; enforced by eslint and tests/architecture.test.ts).
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { RECEIPT_LIMITS } from '../domain/receipts';
import type { ReceiptFiles, UploadFile } from './receipts';
import type { LocalReceipt } from './repo';

// Long edge in px: keeps till slips legible at well under 1 MB.
const MAX_EDGE = 2000;
// Long scrolling screenshots (a ride receipt is ~1080x5500) would shrink to an unreadable width at
// MAX_EDGE, so they keep up to this short edge, up to MAX_LONG_EDGE. maxBytes still bounds the result.
const MIN_LEGIBLE_SHORT_EDGE = 1080;
const MAX_LONG_EDGE = 8000;
const QUALITIES = [0.7, 0.5, 0.35];

// The size to resize to, or null to keep the image as is.
export function receiptTargetSize(width: number, height: number): { width: number } | { height: number } | null {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  if (long <= MAX_EDGE) return null;
  const scale = Math.min(1, Math.max(MAX_EDGE / long, MIN_LEGIBLE_SHORT_EDGE / short), MAX_LONG_EDGE / long);
  if (scale >= 1) return null;
  return width >= height ? { width: Math.round(width * scale) } : { height: Math.round(height * scale) };
}

export class ReceiptTooLargeError extends Error {
  constructor() {
    super('Photo is too large even after compressing');
  }
}

const receiptsDir = () => new Directory(Paths.document, 'receipts');

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');

// Call before addExpense/updateExpense: the expense counts as saved only
// once this file is in app storage (spec 6.4). Re-encoding to JPEG drops
// EXIF, location included (spec 7.1).
export async function prepareReceipt(pickedUri: string, receiptId: string): Promise<LocalReceipt> {
  let image: ImageRef = await ImageManipulator.manipulate(pickedUri).renderAsync();
  const size = receiptTargetSize(image.width, image.height);
  if (size) image = await ImageManipulator.manipulate(image).resize(size).renderAsync();
  for (const compress of QUALITIES) {
    const saved = new File((await image.saveAsync({ format: SaveFormat.JPEG, compress })).uri);
    let bytes: Awaited<ReturnType<File["bytes"]>>;
    try {
      bytes = await saved.bytes();
      if (bytes.length > RECEIPT_LIMITS.maxBytes) {
        saved.delete();
        continue;
      }
      const dir = receiptsDir();
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const dest = new File(dir, `${receiptId}.jpg`);
      if (dest.exists) dest.delete();
      await saved.move(dest);
    } catch (e) {
      // Not moved into app storage, so the encoded copy (receipt content) is still in cache: remove it.
      try {
        if (saved.exists) saved.delete();
      } catch {
        // Already gone.
      }
      throw e;
    }
    const dest = saved; // move repointed it at the stored file
    return {
      receiptId,
      localUri: dest.uri,
      sha256: hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes)),
      byteSize: bytes.length,
    };
  }
  throw new ReceiptTooLargeError();
}

// The Worker builds the upload URL from the origin the client called, so it is reachable as given.
export const uploadReceiptFile: UploadFile = async (localUri, target) => {
  const file = new File(localUri);
  if (!file.exists) throw new Error(`Receipt file does not exist: ${file.name}`);
  const res = await file.upload(target.url, { httpMethod: target.method, headers: target.headers });
  return res.status;
};

export const nativeReceiptFiles: ReceiptFiles = {
  async list() {
    const dir = receiptsDir();
    if (!dir.exists) return [];
    return dir
      .list()
      .filter((f): f is File => f instanceof File)
      .map((f) => ({ uri: f.uri, modifiedAt: f.modificationTime ?? null }));
  },
  async remove(uri) {
    const f = new File(uri);
    if (f.exists) f.delete();
  },
};
