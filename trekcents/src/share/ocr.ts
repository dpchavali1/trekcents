// On-device text recognition for shared images (spec 7, Phase 5). The native call sits behind a
// tiny interface so tests can mock it. OCR output is untrusted input: it is length-capped here,
// parsed by the same parseSharedText as any shared text, and never stored or logged.
import { MAX_SEGMENT_TEXT } from './segment';

/**
 * One visual line with its position in a consistent image coordinate system with a TOP-LEFT origin.
 * iOS Vision returns normalized fractions; Android ML Kit returns pixels. Consumers must use relative
 * geometry only (for example vertical overlap / left-to-right ordering), never compare coordinates across images.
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
   * OPTIONAL extra: the same lines with positions. Callers must feature-check; `recognizeImageText`
   * uses it only when a row-merging callback is supplied.
   */
  recognizeLayout?(imageUri: string): Promise<RecognizedLine[]>;
}

export const OCR_TIMEOUT_MS = 10_000;

// Cues that the screen is an Indian payment, so a leading "R" before an amount is a misread rupee sign
// and not South African rand.
const INDIAN_CONTEXT = /\b(?:UPI|PhonePe|Paytm|Google Pay|GPay|BHIM|HDFC|ICICI|SBI|Axis|Kotak|Rs\.?|INR|paid to|(?:payment|transaction) successful)\b|₹/i;
const RAND_CONTEXT = /\b(?:ZAR|rand|South Africa)\b/i;
const INDIA_PLACE = /\b(?:India|GST|GSTIN|Telangana|Karnataka|Maharashtra|Tamil Nadu|Delhi|Mumbai|Hyderabad|Bengaluru|Bangalore)\b/;
const RUPEE_MISREAD = /(^|\s)[₴₨₱₮₺₼₸·•?ZT]\s?(?=\d[\d,]*\.\d{2}(?!\d))/gm;

/**
 * Fixes the two common recognizer misreads that stop a parse: a slash read as a pipe or backslash
 * between date digits ("10/12|2026"), and the rupee sign read as "R" ("R1,850.00"). Applied to OCR
 * output only, never to text the user typed or shared.
 */
export function repairOcrText(text: string): string {
  let out = text.replace(/(?<=\d)[|\\](?=\d)/g, '/');
  if (INDIAN_CONTEXT.test(out) && !RAND_CONTEXT.test(out)) out = out.replace(/(?<![A-Za-z0-9])R\s?(?=\d[\d,]*(?:\.\d{1,2})?(?![\d]))/g, '₹');
  // Uber's stylised ₹ is often read as another currency glyph, a dot, or a letter: fix those in front of a
  // two-decimal amount when the receipt is plainly Indian (rupee sign, Rs, GST, an Indian place).
  if ((INDIAN_CONTEXT.test(out) || INDIA_PLACE.test(out)) && !RAND_CONTEXT.test(out)) out = out.replace(RUPEE_MISREAD, '$1₹');
  return out;
}

export type OcrResult =
  // currencyInferred: a ₹ was put in by repairOcrText, so the currency is a guess the user should confirm.
  | { ok: true; text: string; currencyInferred?: boolean }
  | { ok: false; reason: 'EMPTY' | 'TIMEOUT' | 'ERROR' | 'UNAVAILABLE' };

export async function recognizeImageText(
  recognizer: TextRecognizer | null,
  imageUri: string,
  timeoutMs: number = OCR_TIMEOUT_MS,
  // Receipts only: when the recognizer has positions, read them and join each visual row (mergeLayoutRows) so a
  // name and its price stay on one line.
  layoutRows?: (lines: RecognizedLine[]) => string[],
): Promise<OcrResult> {
  if (!recognizer) return { ok: false, reason: 'UNAVAILABLE' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'TIMEOUT'>((resolve) => {
    timer = setTimeout(() => resolve('TIMEOUT'), timeoutMs);
  });
  try {
    const read = layoutRows && recognizer.recognizeLayout
      ? recognizer.recognizeLayout(imageUri).then(layoutRows)
      : recognizer.recognizeLines(imageUri);
    const out = await Promise.race([read, timeout]);
    if (out === 'TIMEOUT') return { ok: false, reason: 'TIMEOUT' };
    const raw = (Array.isArray(out) ? out : []).filter((l): l is string => typeof l === 'string').join('\n');
    const text = repairOcrText(raw).slice(0, MAX_SEGMENT_TEXT).trim();
    const count = (t: string) => (t.match(/₹/g) ?? []).length;
    return text ? { ok: true, text, ...(count(text) > count(raw) ? { currencyInferred: true } : {}) } : { ok: false, reason: 'EMPTY' };
  } catch {
    // Never surface the native error: it could echo a path or content.
    return { ok: false, reason: 'ERROR' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
