// Device side of receipts (ADR-003 §1, §4): shrink and re-encode the picked
// photo, keep it in app storage, hash it, and upload it with expo-file-system.
// Never `firebase/storage`: its uploads are unsupported on React Native
// (spec 7.1, AT-041; enforced by eslint and tests/architecture.test.ts).
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { RECEIPT_LIMITS, receiptTargetSize } from '../domain/receipts';
import type { ReceiptFiles, UploadFile } from './receipts';
import type { LocalReceipt } from './repo';

// The resize policy lives in the domain so the web applies the same one.
export { receiptTargetSize };
const QUALITIES = [0.7, 0.5, 0.35];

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
