// One OCR job, start to finish: make the app-owned OCR copy, read it (whole image, then bands, within the job
// deadline and the native-read gate), and delete the copy afterwards. Every scan path goes through here so they
// share the same copy, deadline, cancel and cleanup behaviour. The recognized text is returned, never stored.
import { Platform } from 'react-native';
import type { OcrEngine, OcrJobStats } from './diagnostics';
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

/** The outcome plus content-free stats for diagnostics (see `ocrJobDims`). */
export type OcrJobResult = OcrResult & { stats: OcrJobStats };

// Fixed for the process; read once so a job finishing after its screen is gone does no lazy module lookup.
const ENGINE: OcrEngine = !nativeTextRecognizer ? 'NONE' : Platform.OS === 'ios' ? 'VISION' : 'MLKIT';
const engine = (): OcrEngine => ENGINE;

/**
 * Reads the image at `uri`. `callerId` names the job's temp files so concurrent jobs never share them.
 * Never throws: a failure to make the copy or an unexpected error resolves ERROR.
 */
export async function runOcrJob(uri: string, callerId: string, opts: OcrJobOptions = {}): Promise<OcrJobResult> {
  const { accept, layoutRows, signal, onProgress } = opts;
  const started = Date.now();
  let usedBands = false;
  const progress = (p: OcrProgress) => {
    if (p.phase === 'band') usedBands = true;
    onProgress?.(p);
  };
  const done = (r: OcrResult): OcrJobResult => ({ ...r, stats: { durationMs: Date.now() - started, usedBands, engine: engine() } });
  let copy: OcrImage | null = null;
  try {
    copy = await prepareOcrImage(uri, callerId);
    if (signal?.aborted) return done({ ok: false, reason: 'CANCELLED' });
    return done(await recognizeWithFallback(nativeTextRecognizer, copy.uri, { layoutRows, loadTiles: copy.tiles, accept, signal, onProgress: progress }));
  } catch {
    return done({ ok: false, reason: 'ERROR' });
  } finally {
    copy?.cleanup();
  }
}
