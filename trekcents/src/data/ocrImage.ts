// Device side of the OCR copy: a high-quality, full-resolution re-encode of the shared image that is read
// and thrown away. It is separate from the stored receipt (prepareReceipt), which is compressed for
// storage and only exists when the user keeps it.
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { receiptTargetSize } from './receiptFiles';
import { planTiles } from '../share/ocrTiles';

export interface OcrImage {
  uri: string;
  /** Bands for the fallback pass; empty unless the image is tall. Created on demand. */
  tiles: () => Promise<string[]>;
  cleanup: () => void;
}

const tmp = (name: string) => new File(Paths.cache, `ocr-${name}.jpg`);
let jobSeq = 0;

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
  const save = async (ref: typeof image, name: string) => {
    const saved = new File((await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 })).uri);
    const dest = tmp(name);
    if (dest.exists) dest.delete();
    await saved.move(dest);
    files.push(dest);
    return dest.uri;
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
