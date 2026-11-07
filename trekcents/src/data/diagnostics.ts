// AT-045: errors can contain request bodies, signed URLs and user text.
// Diagnostics retain only fixed event names and recognized error codes.
import { Platform } from 'react-native';
import { isCommandErrorCode } from '../domain/commandErrors';

export type DiagnosticEvent = 'sync_failed' | 'receipt_sync_failed' | 'expense_preferences_failed' | 'receipt_cleanup_failed' | 'listener_failed' | 'push_register_failed' | 'capture_cleanup_failed' | 'capture_reconcile_failed' | 'expense_draft_failed';
const SDK_CODES = new Set([
  'permission-denied', 'unauthenticated', 'unavailable', 'deadline-exceeded',
  'resource-exhausted', 'failed-precondition', 'not-found', 'already-exists',
  'aborted', 'cancelled', 'internal', 'unknown', 'invalid-argument',
  'network-request-failed', 'too-many-requests',
]);

export function diagnosticCode(error: unknown): string {
  try {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    if (isCommandErrorCode(code)) return code;
    if (typeof code === 'string') {
      const normalized = code.replace(/^(?:auth|firestore|functions)\//, '');
      if (SDK_CODES.has(normalized)) return normalized;
    }
  } catch {
    // A throwing getter must not turn error reporting into another failure.
  }
  return 'unknown';
}

// Share to MoniSplit (spec 13): fixed events and fixed dimensions only. Never the shared
// content, amounts, merchants, references or file paths.
export const SHARE_EVENTS = [
  'share_received_text', 'share_received_image', 'share_parse_success', 'share_parse_ambiguous',
  'share_cancelled', 'share_candidate_expired', 'share_import_failed', 'share_added_expense',
  'share_ocr_started', 'share_ocr_success', 'share_ocr_empty', 'share_ocr_failed', 'share_ocr_cancelled',
  // Scan bill in the expense form. Success = the scanned amount saved unedited (scan_added_expense amountEdited NO),
  // not merely a total being found.
  'scan_ocr_started', 'scan_ocr_success', 'scan_ocr_empty', 'scan_ocr_failed', 'scan_ocr_cancelled',
  'scan_kept', 'scan_discarded', 'scan_added_expense',
] as const;
export type ShareEvent = (typeof SHARE_EVENTS)[number];
export interface ShareDimensions {
  sourceKind?: 'TEXT' | 'IMAGE' | 'URL';
  parserVersion?: string;
  confidenceBucket?: 'HIGH' | 'MEDIUM' | 'LOW' | 'NONE';
  // share_added_expense only: whether the saved amount differs from the one we read. The key accuracy metric.
  amountEdited?: 'YES' | 'NO' | 'NA';
  failureCode?: 'NONE' | 'MULTIPLE' | 'UNSUPPORTED' | 'TOO_LARGE' | 'UNSAFE' | 'IMAGE_UNREADABLE' | 'IMAGE_TOO_LARGE' | 'OCR_TIMEOUT' | 'OCR_ERROR' | 'OCR_UNAVAILABLE' | 'OCR_BUSY' | 'OCR_CANCELLED';
  // OCR job outcome (from runOcrJob's stats): how long it took, which engine read it, whether it re-read in bands.
  durationBucket?: 'LT_2S' | '2_5S' | '5_10S' | '10_30S' | 'DEADLINE';
  engine?: OcrEngine;
  usedBands?: 'YES' | 'NO';
  // Scan bill: a printed total that adds up, the reader's guess, or nothing.
  finalTotal?: 'PRINTED' | 'GUESSED' | 'NONE';
}
const SHARE_DIMENSION_KEYS = ['sourceKind', 'parserVersion', 'confidenceBucket', 'failureCode', 'amountEdited', 'durationBucket', 'engine', 'usedBands', 'finalTotal'] as const;

export type OcrEngine = 'MLKIT' | 'VISION' | 'NONE';
/** Content-free facts about one OCR job. */
export interface OcrJobStats {
  durationMs: number;
  usedBands: boolean;
  engine: OcrEngine;
}
type OcrReason = 'EMPTY' | 'TIMEOUT' | 'ERROR' | 'UNAVAILABLE' | 'BUSY' | 'CANCELLED';
const OCR_FAILURE: Record<Exclude<OcrReason, 'EMPTY'>, NonNullable<ShareDimensions['failureCode']>> = {
  TIMEOUT: 'OCR_TIMEOUT', ERROR: 'OCR_ERROR', UNAVAILABLE: 'OCR_UNAVAILABLE', BUSY: 'OCR_BUSY', CANCELLED: 'OCR_CANCELLED',
};

/** The failure code for an OCR outcome; undefined for EMPTY (reported as an `_empty` event, not a failure). */
export function ocrFailureCode(reason: OcrReason): ShareDimensions['failureCode'] {
  return reason === 'EMPTY' ? undefined : OCR_FAILURE[reason];
}

/** The job dimensions for an OCR event. `deadlineMs`: the job's budget; a job that used it all is DEADLINE. */
export function ocrJobDims(stats: OcrJobStats | undefined, timedOut: boolean, deadlineMs: number): Pick<ShareDimensions, 'durationBucket' | 'engine' | 'usedBands'> {
  if (!stats) return {};
  const ms = stats.durationMs;
  const durationBucket = timedOut || ms >= deadlineMs ? 'DEADLINE' : ms < 2_000 ? 'LT_2S' : ms < 5_000 ? '2_5S' : ms < 10_000 ? '5_10S' : '10_30S';
  return { durationBucket, engine: stats.engine, usedBands: stats.usedBands ? 'YES' : 'NO' };
}

// Read once: a read stopped by leaving the screen reports after the screen is gone, and a lazy
// Platform lookup at that point can outlive its module environment (seen as Jest teardown errors).
const PLATFORM = Platform.OS;

export function reportShareEvent(event: ShareEvent, dims: ShareDimensions = {}): void {
  if (!(SHARE_EVENTS as readonly string[]).includes(event)) return;
  const safe: Record<string, string> = { platform: PLATFORM };
  for (const k of SHARE_DIMENSION_KEYS) {
    const v = dims[k];
    // Dimension values are short fixed tokens; anything else is dropped rather than logged.
    if (typeof v === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(v)) safe[k] = v;
  }
  console.warn('[trekcents]', event, JSON.stringify(safe));
}

// Six or more digits in a row (single spaces allowed, as on a card number) that are not part of an amount:
// account, card, phone, UTR and transaction-reference numbers.
const LONG_NUMBER = /(?<![\d.,])\d(?: ?\d){5,}(?!\d|[.,]\d)/g;
// UPI handles and email addresses. OCR often splits one around the @ ("vyapar.100000000001 @hdfcbank"), so
// spaces or tabs (not line breaks) may sit on either side of it.
const HANDLE = /[\w.+-]+[ \t]*@[ \t]*[\w-]+(?:\.[\w-]+)*/g;

/**
 * Removes identifiers from recognized text while keeping what parser debugging needs: amounts, dates, times,
 * short numbers and words. Long numbers keep their last two digits, so lines stay distinguishable.
 */
export function redactOcrText(text: string): string {
  return text
    .replace(HANDLE, '[handle]')
    .replace(LONG_NUMBER, (run) => {
      let keep = 2;
      return [...run].reverse().map((c) => (/\d/.test(c) ? (keep-- > 0 ? c : '•') : c)).reverse().join('');
    });
}

// Opt-in, development builds only: start Metro with EXPO_PUBLIC_DEBUG_OCR_TEXT=1 to log the recognized text of
// a shared image, for matching a failing screenshot against the parser fixtures. Off by default even in __DEV__,
// because tester and developer logs get shared; never on in release builds.
const OCR_TEXT_OPT_IN = __DEV__ && process.env.EXPO_PUBLIC_DEBUG_OCR_TEXT === '1';

export function debugOcrText(text: string, enabled: boolean = OCR_TEXT_OPT_IN): void {
  if (enabled) console.log('[trekcents] share_ocr_text (redacted)\n' + redactOcrText(text));
}

export function reportDiagnostic(event: DiagnosticEvent, error: unknown): void {
  console.warn('[trekcents]', event, diagnosticCode(error));
}

export type ShareAppStep = 'share_text';
// Which step of Share MoniSplit failed. Fixed step names and error codes only, never the raw message.
export function reportShareAppFailure(step: ShareAppStep, error: unknown): void {
  console.warn('[trekcents] share_app_failed', step, diagnosticCode(error));
}
