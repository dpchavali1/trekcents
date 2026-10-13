// On-device text recognition for shared images (spec 7, Phase 5). The native call sits behind a
// tiny interface so tests can mock it. OCR output is untrusted input: it is length-capped here,
// parsed by the same parseSharedText as any shared text, and never stored or logged.
import { MAX_SHARED_TEXT } from './parser';

/**
 * One visual line with its position. Coordinates are fractions (0..1) of the image with a TOP-LEFT
 * origin: `top` grows downward, so `top + height` is the line's bottom edge. Lines are ordered top to
 * bottom, then left to right. Only iOS (Apple Vision) provides this today.
 */
export interface RecognizedLine {
  text: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface TextRecognizer {
  /** Recognized text lines in reading order. `imageUri` must be the sanitized, app-owned copy. */
  recognizeLines(imageUri: string): Promise<string[]>;
  /**
   * OPTIONAL extra: the same lines (same order and text as `recognizeLines`) with positions. Absent on
   * Android. Callers must feature-check; `recognizeImageText` does not use it.
   */
  recognizeLayout?(imageUri: string): Promise<RecognizedLine[]>;
}

export const OCR_TIMEOUT_MS = 10_000;

export type OcrResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'EMPTY' | 'TIMEOUT' | 'ERROR' | 'UNAVAILABLE' };

export async function recognizeImageText(
  recognizer: TextRecognizer | null,
  imageUri: string,
  timeoutMs: number = OCR_TIMEOUT_MS,
): Promise<OcrResult> {
  if (!recognizer) return { ok: false, reason: 'UNAVAILABLE' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'TIMEOUT'>((resolve) => {
    timer = setTimeout(() => resolve('TIMEOUT'), timeoutMs);
  });
  try {
    const out = await Promise.race([recognizer.recognizeLines(imageUri), timeout]);
    if (out === 'TIMEOUT') return { ok: false, reason: 'TIMEOUT' };
    const text = (Array.isArray(out) ? out : [])
      .filter((l): l is string => typeof l === 'string')
      .join('\n')
      .slice(0, MAX_SHARED_TEXT)
      .trim();
    return text ? { ok: true, text } : { ok: false, reason: 'EMPTY' };
  } catch {
    // Never surface the native error: it could echo a path or content.
    return { ok: false, reason: 'ERROR' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
