// One OCR job, start to finish: make the app-owned OCR copy, read it (whole image, then bands, within the job
// deadline and the native-read gate), and delete the copy afterwards. Every scan path goes through here so they
// share the same copy, deadline, cancel and cleanup behaviour. The recognized text is returned, never stored.
import { prepareOcrImage, type OcrImage } from './ocrImage';
import { recognizeWithFallback, type OcrProgress, type OcrResult, type RecognizedLine } from '../share/ocr';
import { nativeTextRecognizer } from '../share/ocrNative';

export interface OcrJobOptions {
  /** When a read is good enough; a rejected whole-image read is re-read in bands. */
  accept?: (text: string) => boolean;
  /** Joins positioned lines into text rows (for layouts where line order alone is wrong). */
  layoutRows?: (lines: RecognizedLine[]) => string[];
  /** Aborting starts no further read and resolves CANCELLED; the copy is still deleted once reads settle. */
  signal?: AbortSignal;
  onProgress?: (p: OcrProgress) => void;
}

/**
 * Reads the image at `uri`. `callerId` names the job's temp files so concurrent jobs never share them.
 * Never throws: a failure to make the copy or an unexpected error resolves ERROR.
 */
export async function runOcrJob(uri: string, callerId: string, opts: OcrJobOptions = {}): Promise<OcrResult> {
  const { accept, layoutRows, signal, onProgress } = opts;
  let copy: OcrImage | null = null;
  try {
    copy = await prepareOcrImage(uri, callerId);
    if (signal?.aborted) return { ok: false, reason: 'CANCELLED' };
    return await recognizeWithFallback(nativeTextRecognizer, copy.uri, { layoutRows, loadTiles: copy.tiles, accept, signal, onProgress });
  } catch {
    return { ok: false, reason: 'ERROR' };
  } finally {
    copy?.cleanup();
  }
}
