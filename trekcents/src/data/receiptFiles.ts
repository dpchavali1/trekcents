// Device side of receipts (ADR-003 §1, §4): shrink and re-encode the picked
// photo, keep it in app storage, hash it, and upload it with expo-file-system.
// Never `firebase/storage`: its uploads are unsupported on React Native
// (spec 7.1, AT-041; enforced by eslint and tests/architecture.test.ts).
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import { RECEIPT_LIMITS } from '../domain/receipts';
import { emulatorHost, selectedEnv } from './cloud';
import type { ReceiptFiles, UploadFile } from './receipts';
import type { LocalReceipt } from './repo';

// Long edge in px: keeps till slips legible at well under 1 MB.
const MAX_EDGE = 2000;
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
  if (Math.max(image.width, image.height) > MAX_EDGE) {
    const size = image.width >= image.height ? { width: MAX_EDGE } : { height: MAX_EDGE };
    image = await ImageManipulator.manipulate(image).resize(size).renderAsync();
  }
  for (const compress of QUALITIES) {
    const saved = new File((await image.saveAsync({ format: SaveFormat.JPEG, compress })).uri);
    const bytes = await saved.bytes();
    if (bytes.length > RECEIPT_LIMITS.maxBytes) {
      saved.delete();
      continue;
    }
    const dir = receiptsDir();
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const dest = new File(dir, `${receiptId}.jpg`);
    if (dest.exists) dest.delete();
    await saved.move(dest);
    return {
      receiptId,
      localUri: dest.uri,
      sha256: hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes)),
      byteSize: bytes.length,
    };
  }
  throw new ReceiptTooLargeError();
}

// Emulator upload targets name the dev machine as 127.0.0.1; a phone or
// Android emulator reaches it at EXPO_PUBLIC_FIREBASE_EMULATOR_HOST.
function reachable(url: string): string {
  if (selectedEnv() !== 'emulator') return url;
  return url.replace(/^http:\/\/(127\.0\.0\.1|localhost)(?=:)/, `http://${emulatorHost()}`);
}

export const uploadReceiptFile: UploadFile = async (localUri, target) => {
  const file = new File(localUri);
  if (!file.exists) throw new Error(`Receipt file does not exist: ${file.name}`);
  const res = await file.upload(reachable(target.url), { httpMethod: target.method, headers: target.headers });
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
