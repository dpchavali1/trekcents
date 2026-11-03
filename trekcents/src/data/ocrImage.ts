// Device side of the OCR copy: a high-quality, full-resolution re-encode of the shared image that is read
// and thrown away. It is separate from the stored receipt (prepareReceipt), which is compressed for
// storage and only exists when the user keeps it.
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { receiptTargetSize } from './receiptFiles';
import { planTiles } from '../share/ocrTiles';

export interface OcrImage {
  uri: string;
  /** Bands for the fallback pass; empty unless the image is tall. Created on demand. */
  tiles: () => Promise<string[]>;
  cleanup: () => void;
}

// Every OCR copy lives in this folder, so a launch can remove whatever a killed or crashed job left behind.
const ocrDir = () => new Directory(Paths.cache, 'ocr');
let jobSeq = 0;

/** Call once at launch, before any scan starts: no job is running yet, so everything in the folder is abandoned. */
export function sweepOcrTemps(): void {
  try {
    const dir = ocrDir();
    if (dir.exists) dir.delete();
  } catch {
    // Best effort; it is app-private cache the OS may purge anyway.
  }
}

/**
 * Every call is its own job with its own file names, so a scan started while an earlier one is still reading
 * (the user switched images) never replaces or deletes the earlier job's files, nor they its.
 */
export async function prepareOcrImage(pickedUri: string, callerId: string): Promise<OcrImage> {
  const id = `${callerId}-${Date.now().toString(36)}${(jobSeq++).toString(36)}`;
  let image = await ImageManipulator.manipulate(pickedUri).renderAsync();
  const size = receiptTargetSize(image.width, image.height);
  if (size) image = await ImageManipulator.manipulate(image).resize(size).renderAsync();
  const { width, height } = image;
  const files: File[] = [];
  const dir = ocrDir();
  const save = async (ref: typeof image, name: string) => {
    const saved = new File((await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 })).uri);
    // Owned from the moment it exists: if the move fails, cleanup still finds the encoded source. A successful
    // move repoints `saved` at the destination, so the same entry then covers the moved file.
    files.push(saved);
    if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
    const dest = new File(dir, `ocr-${name}.jpg`);
    if (dest.exists) dest.delete();
    await saved.move(dest);
    return saved.uri;
  };
  const cleanup = () => {
    for (const f of files) {
      try {
        if (f.exists) f.delete();
      } catch {
        // Already gone.
      }
    }
  };
  let uri: string;
  try {
    uri = await save(image, id);
  } catch (e) {
    cleanup();
    throw e;
  }
  return {
    uri,
    tiles: async () => {
      const out: string[] = [];
      for (const [i, rect] of planTiles(width, height).entries()) {
        out.push(await save(await ImageManipulator.manipulate(image).crop(rect).renderAsync(), `${id}-t${i}`));
      }
      return out;
    },
    cleanup,
  };
}
