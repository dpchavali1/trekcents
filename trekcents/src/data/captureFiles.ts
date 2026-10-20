// Device side of the Capture Inbox file store (PR 02a): a bounded, validated copy of a shared image in the app's
// private document directory (never external storage, never the sender's content:// URI, whose lifetime we don't own).
import * as Crypto from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { MAX_SHARED_IMAGE_BYTES, sniffImageMime } from '../share/sanitize';
import { CaptureFileError, type CaptureFiles } from './captureDrafts';
import { receiptTargetSize } from './receiptFiles';

const dir = () => new Directory(Paths.document, 'captures');
// The only shape a reference can have, so a stored value can never point outside the directory.
const REF = /^[A-Za-z0-9-]{8,64}\.(?:jpg|png|part)$/;

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
const looksFull = (e: unknown) => /ENOSPC|no space|space left|disk full|quota/i.test(e instanceof Error ? e.message : String(e));

const looksUndecodable = (e: unknown) => /decode|corrupt|unsupported|not an image|invalid image/i.test(e instanceof Error ? e.message : String(e));

function fileFor(ref: string): File {
  if (!REF.test(ref)) throw new CaptureFileError('INVALID');
  return new File(dir(), ref);
}

// The kept copy is decoded and re-encoded, which drops EXIF (GPS, camera, timestamps) the sender's file carried. The
// original bytes only feed the replay digest; they are not kept. Returns the clean temp file, or throws INVALID when
// the bytes are not a decodable image.
async function stripMetadata(mime: 'image/png' | 'image/jpeg', from: File): Promise<File> {
  try {
    let image = await ImageManipulator.manipulate(from.uri).renderAsync();
    const size = receiptTargetSize(image.width, image.height);
    if (size) image = await ImageManipulator.manipulate(image).resize(size).renderAsync();
    const out = await image.saveAsync(mime === 'image/png' ? { format: SaveFormat.PNG } : { format: SaveFormat.JPEG, compress: 0.9 });
    return new File(out.uri);
  } catch (e) {
    // Only a bad image is INVALID (the caller discards the share); anything else (out of memory, a native hiccup) is retryable.
    throw new CaptureFileError(looksFull(e) ? 'DISK_FULL' : looksUndecodable(e) ? 'INVALID' : 'ERROR');
  }
}

export const nativeCaptureFiles: CaptureFiles = {
  async store(captureId, sourceUri) {
    if (!/^[A-Za-z0-9-]{8,64}$/.test(captureId)) throw new CaptureFileError('INVALID');
    const folder = dir();
    let dest: File | null = null;
    try {
      const source = new File(sourceUri);
      // A content:// URI may not expose its size; the check on the copy below is the one that always applies.
      let announced: number | null = null;
      try {
        announced = source.exists ? source.size : null;
      } catch {
        announced = null;
      }
      if (announced !== null && announced > MAX_SHARED_IMAGE_BYTES) throw new CaptureFileError('TOO_LARGE');
      if (!folder.exists) folder.create({ intermediates: true, idempotent: true });
      const tmp = new File(folder, `${captureId}.part`);
      if (tmp.exists) tmp.delete();
      dest = tmp;
      await source.copy(tmp);
      const bytes = await tmp.bytes();
      if (bytes.length === 0) throw new CaptureFileError('INVALID');
      if (bytes.length > MAX_SHARED_IMAGE_BYTES) throw new CaptureFileError('TOO_LARGE');
      const mime = sniffImageMime(bytes.subarray(0, 12)); // the sender's MIME type is only a claim
      if (!mime) throw new CaptureFileError('INVALID');
      const digest = hex(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, bytes)); // of what was shared, so a re-share still matches
      const clean = await stripMetadata(mime, tmp);
      const cleanBytes = await clean.bytes();
      if (cleanBytes.length === 0 || sniffImageMime(cleanBytes.subarray(0, 12)) !== mime) {
        clean.delete();
        throw new CaptureFileError('INVALID');
      }
      if (cleanBytes.length > MAX_SHARED_IMAGE_BYTES) {
        clean.delete();
        throw new CaptureFileError('TOO_LARGE');
      }
      tmp.delete(); // the unstripped copy goes as soon as the clean one exists
      const ref = `${captureId}.${mime === 'image/png' ? 'png' : 'jpg'}`;
      const final = new File(folder, ref);
      if (final.exists) final.delete();
      await clean.move(final);
      dest = null;
      return { ref, bytes: cleanBytes.length, digest };
    } catch (e) {
      try {
        if (dest?.exists) dest.delete();
      } catch {
        // The sweep removes a leftover .part file.
      }
      if (e instanceof CaptureFileError) throw e;
      throw new CaptureFileError(looksFull(e) ? 'DISK_FULL' : 'ERROR');
    }
  },

  async remove(ref) {
    const f = fileFor(ref);
    if (f.exists) f.delete();
  },

  async list() {
    const folder = dir();
    if (!folder.exists) return [];
    // Includes interrupted .part files, which the orphan sweep deletes like any other unreferenced file.
    return folder.list().filter((f): f is File => f instanceof File).map((f) => ({ ref: f.name, modifiedAt: f.modificationTime ?? null }));
  },

  async exists(ref) {
    return fileFor(ref).exists;
  },

  uri: (ref) => fileFor(ref).uri,
};
