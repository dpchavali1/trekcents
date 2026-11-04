// On-device text recognition for shared images (spec 7, Phase 5). The native call sits behind a
// tiny interface so tests can mock it. OCR output is untrusted input: it is length-capped here,
// parsed by the same parseSharedText as any shared text, and never stored or logged.
import { mergeTileLines } from './ocrTiles';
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
// UPI apps show whole rupees ("₹139"). A misread sign before a whole number is fixed only when that number
// ends the line (PhonePe's amount closes its row), so ordinary words and codes mid-line are left alone.
// The number must look like an amount (2-7 digits, or comma-grouped): PhonePe transaction IDs are "T" plus
// 21 digits on a line of their own and must stay IDs. "F" is how ML Kit read PhonePe's ₹ on a Samsung S948U1.
const RUPEE_MISREAD_WHOLE = /(^|\s)[₴₨₱₮₺₼₸·•?%ZTF]\s?(?=(?:\d{2,7}|\d{1,3}(?:,\d{2,3})+)$)/gm;
const UPI_CONTEXT = /\b(?:UPI|PhonePe|Paytm|BHIM)\b/i;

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
  if (UPI_CONTEXT.test(out) && !RAND_CONTEXT.test(out)) out = out.replace(RUPEE_MISREAD_WHOLE, '$1₹');
  return out;
}

export type OcrResult =
  // currencyInferred: a ₹ was put in by repairOcrText, so the currency is a guess the user should confirm.
  | { ok: true; text: string; currencyInferred?: boolean }
  // BUSY: too many earlier native reads timed out and are still running, so no new one was started.
  // CANCELLED: the caller aborted (the user pressed Cancel, picked another image or left the screen).
  | { ok: false; reason: 'EMPTY' | 'TIMEOUT' | 'ERROR' | 'UNAVAILABLE' | 'BUSY' | 'CANCELLED' };

/** Which read a job is on, for the "Reading… part 2 of 5" text. `index` counts from 1. */
export type OcrProgress = { phase: 'whole' } | { phase: 'band'; index: number; count: number };

/** Resolves when `signal` aborts (never, without one). `off` drops the listener. */
function whenAborted(signal?: AbortSignal): { promise: Promise<'CANCELLED'>; off: () => void } {
  if (!signal) return { promise: new Promise(() => undefined), off: () => undefined };
  let off = () => undefined as void;
  const promise = new Promise<'CANCELLED'>((resolve) => {
    const on = () => resolve('CANCELLED');
    if (signal.aborted) return on();
    signal.addEventListener('abort', on, { once: true });
    off = () => signal.removeEventListener('abort', on);
  });
  return { promise, off };
}

// Native reads that timed out but have not settled, across every job. They cannot be cancelled and keep the
// recognizer busy, so once this many are outstanding new reads fail fast (BUSY) instead of piling up behind them.
export const MAX_ABANDONED_READS = 2;
const abandoned = new Set<Promise<unknown>>();

// One native read at a time across all jobs (the user can start a scan while a share is still reading). A read
// holds the turn until it returns or times out; a timed-out read is then counted in `abandoned` instead.
let turnHeld = false;
const turnQueue: (() => void)[] = [];

function passTurn(): void {
  const next = turnQueue.shift();
  if (next) next();
  else turnHeld = false;
}

/** Waits for the single native-read turn. `leave` must always be called: it gives the turn back, or stops waiting. */
function takeTurn(): { ready: Promise<void>; leave: () => void } {
  if (!turnHeld) {
    turnHeld = true;
    let left = false;
    return { ready: Promise.resolve(), leave: () => { if (!left) { left = true; passTurn(); } } };
  }
  let granted = false;
  let left = false;
  let grant!: () => void;
  const ready = new Promise<void>((resolve) => {
    grant = () => { granted = true; resolve(); };
  });
  turnQueue.push(grant);
  return {
    ready,
    leave: () => {
      if (left) return;
      left = true;
      const i = turnQueue.indexOf(grant);
      if (i >= 0) turnQueue.splice(i, 1);
      else if (granted) passTurn();
    },
  };
}

/** Tests only: module state outlives a test whose native reads never settle. */
export function resetOcrGateForTests(): void {
  abandoned.clear();
  turnQueue.length = 0;
  turnHeld = false;
}

export async function recognizeImageText(
  recognizer: TextRecognizer | null,
  imageUri: string,
  timeoutMs: number = OCR_TIMEOUT_MS,
  // Receipts only: when the recognizer has positions, read them and join each visual row (mergeLayoutRows) so a
  // name and its price stay on one line.
  layoutRows?: (lines: RecognizedLine[]) => string[],
  // Native reads that outlived the timeout are added here until they settle (see recognizeWithFallback).
  stale?: Set<Promise<unknown>>,
  // Aborting stops waiting: a read not yet started never starts, a running one is dropped like a timed-out one.
  signal?: AbortSignal,
): Promise<OcrResult> {
  if (!recognizer) return { ok: false, reason: 'UNAVAILABLE' };
  if (signal?.aborted) return { ok: false, reason: 'CANCELLED' };
  if (abandoned.size >= MAX_ABANDONED_READS) return { ok: false, reason: 'BUSY' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'TIMEOUT'>((resolve) => {
    timer = setTimeout(() => resolve('TIMEOUT'), timeoutMs);
  });
  // Waiting for the turn counts against this read's timeout, so a queued job still ends on time.
  const turn = takeTurn();
  const aborted = whenAborted(signal);
  try {
    const waited = await Promise.race([turn.ready, timeout, aborted.promise]);
    if (waited) return { ok: false, reason: waited };
    // A free turn is already resolved, so it can win the race against an abort made right after the call.
    if (signal?.aborted) return { ok: false, reason: 'CANCELLED' };
    if (abandoned.size >= MAX_ABANDONED_READS) return { ok: false, reason: 'BUSY' };
    const read = layoutRows && recognizer.recognizeLayout
      ? recognizer.recognizeLayout(imageUri).then(layoutRows)
      : recognizer.recognizeLines(imageUri);
    const out = await Promise.race([read, timeout, aborted.promise]);
    if (out === 'TIMEOUT' || out === 'CANCELLED') {
      // The native read cannot be cancelled. Keep track of it until it settles; its late result (or rejection)
      // is dropped.
      const done = () => {
        abandoned.delete(read);
        stale?.delete(read);
      };
      abandoned.add(read);
      stale?.add(read);
      read.then(done, done);
      return { ok: false, reason: out };
    }
    const raw = (Array.isArray(out) ? out : []).filter((l): l is string => typeof l === 'string').join('\n');
    const text = repairOcrText(raw).slice(0, MAX_SEGMENT_TEXT).trim();
    const count = (t: string) => (t.match(/₹/g) ?? []).length;
    return text ? { ok: true, text, ...(count(text) > count(raw) ? { currencyInferred: true } : {}) } : { ok: false, reason: 'EMPTY' };
  } catch {
    // Never surface the native error: it could echo a path or content.
    return { ok: false, reason: 'ERROR' };
  } finally {
    if (timer) clearTimeout(timer);
    aborted.off();
    turn.leave();
  }
}

// Native reads cannot be cancelled. A read stuck longer than this has its temp files deleted under it; the
// resulting native error is discarded, so the cost is a failed read nobody is waiting on.
const MAX_SETTLE_WAIT_MS = 3_000;
// One OCR job (whole image plus bands) never runs longer than this, so a stuck read cannot hold the user for
// a whole-image timeout plus eight band timeouts (about two minutes).
export const OCR_JOB_DEADLINE_MS = 30_000;
const MIN_BAND_READ_MS = 2_000;

/** `p`, or null once `ms` has passed. `p` keeps running: only its result is dropped. */
function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), Math.max(0, ms)); });
  return Promise.race([p, bound]).finally(() => { if (timer) clearTimeout(timer); });
}

// Resolves when every tracked read has settled, or after `ms`, whichever is first.
function settled(stale: Set<Promise<unknown>>, ms: number): Promise<void> {
  if (!stale.size) return Promise.resolve();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bound = new Promise<void>((resolve) => { timer = setTimeout(resolve, ms); });
  return Promise.race([Promise.allSettled([...stale]).then(() => undefined), bound]).finally(() => { if (timer) clearTimeout(timer); });
}

/**
 * Reads the whole image; if that times out, errors, reads nothing, or reads text the caller rejects
 * (`accept`), reads it again in overlapping bands (`loadTiles`, empty for images that are not tall) and
 * returns the first outcome that is accepted. Bands run one after another so the device is not asked to do
 * several native reads at once. A timed-out native read cannot be cancelled: its result is never used, and
 * before each band starts and before this resolves we wait (at most `settleWaitMs`, default the timeout up to
 * 3s) for it to finish, so at most one stale read overlaps a band and the caller does not delete the image
 * files under a read that is still running. A read that never returns is abandoned after that bound
 * (documented limitation: no native cancellation).
 *
 * `signal`: aborting starts no further read or band and resolves CANCELLED, still after the same bounded wait
 * for a read that was running, so the caller's cleanup never deletes files under it. `onProgress` is called as
 * each read starts.
 */
export async function recognizeWithFallback(
  recognizer: TextRecognizer | null,
  imageUri: string,
  opts: {
    layoutRows?: (lines: RecognizedLine[]) => string[];
    loadTiles?: () => Promise<string[]>;
    accept?: (text: string) => boolean;
    timeoutMs?: number;
    settleWaitMs?: number;
    /** Budget for the whole job: preparing bands, every read and every settle wait. */
    deadlineMs?: number;
    signal?: AbortSignal;
    onProgress?: (p: OcrProgress) => void;
  } = {},
): Promise<OcrResult> {
  const stale = new Set<Promise<unknown>>();
  const wait = opts.settleWaitMs ?? Math.min(opts.timeoutMs ?? OCR_TIMEOUT_MS, MAX_SETTLE_WAIT_MS);
  const end = Date.now() + (opts.deadlineMs ?? OCR_JOB_DEADLINE_MS);
  try {
    return await readWithBands(recognizer, imageUri, opts, stale, wait, end);
  } finally {
    // The last wait for abandoned reads is inside the job's budget too.
    await settled(stale, Math.max(0, Math.min(wait, end - Date.now())));
  }
}

async function readWithBands(
  recognizer: TextRecognizer | null,
  imageUri: string,
  opts: {
    layoutRows?: (lines: RecognizedLine[]) => string[];
    loadTiles?: () => Promise<string[]>;
    accept?: (text: string) => boolean;
    timeoutMs?: number;
    signal?: AbortSignal;
    onProgress?: (p: OcrProgress) => void;
  },
  stale: Set<Promise<unknown>>,
  wait: number,
  end: number,
): Promise<OcrResult> {
  const left = () => end - Date.now();
  const timeout = opts.timeoutMs ?? OCR_TIMEOUT_MS;
  // A band read with less time than this left would only time out; stop and use what was read.
  const minRead = Math.min(timeout, MIN_BAND_READ_MS);
  const { signal } = opts;
  const cancelled: OcrResult = { ok: false, reason: 'CANCELLED' };
  if (signal?.aborted) return cancelled;
  opts.onProgress?.({ phase: 'whole' });
  const whole = await recognizeImageText(recognizer, imageUri, Math.max(1, Math.min(timeout, left())), opts.layoutRows, stale, signal);
  if (signal?.aborted) return cancelled;
  const good = whole.ok && (!opts.accept || opts.accept(whole.text));
  if (good || !opts.loadTiles || (!whole.ok && (whole.reason === 'UNAVAILABLE' || whole.reason === 'BUSY'))) return whole;
  let uris: string[] | null | 'CANCELLED';
  const aborted = whenAborted(signal);
  try {
    // An abort stops waiting for the crops; the caller's cleanup then stops making them.
    uris = await within(Promise.race([opts.loadTiles(), aborted.promise]), left());
  } catch {
    return whole;
  } finally {
    aborted.off();
  }
  if (uris === 'CANCELLED' || signal?.aborted) return cancelled;
  if (!uris?.length) return whole;
  const bands: string[][] = [];
  let inferred = false;
  for (const [i, uri] of uris.entries()) {
    if (left() < minRead) break;
    await settled(stale, Math.min(wait, left()));
    if (signal?.aborted) return cancelled;
    if (left() < minRead) break;
    opts.onProgress?.({ phase: 'band', index: i + 1, count: uris.length });
    const r = await recognizeImageText(recognizer, uri, Math.min(timeout, left()), opts.layoutRows, stale, signal);
    if (signal?.aborted) return cancelled;
    if (!r.ok && r.reason === 'BUSY') break; // the recognizer is backed up: more bands would fail the same way
    if (r.ok) {
      bands.push(r.text.split('\n'));
      inferred ||= !!r.currencyInferred;
    }
  }
  const text = mergeTileLines(bands).join('\n').slice(0, MAX_SEGMENT_TEXT).trim();
  if (!text || (opts.accept && !opts.accept(text))) return whole; // keep the first outcome (and its reason)
  return { ok: true, text, ...(inferred ? { currencyInferred: true } : {}) };
}
