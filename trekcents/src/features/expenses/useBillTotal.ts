// Reads the total off an attached bill on this device (ML Kit / Apple Vision) so the form can warn when the typed
// amount differs. The recognized lines live only in this component's state: never stored, logged or sent.
import { useEffect, useRef, useState } from 'react';
import { ocrFailureCode, ocrJobDims, reportShareEvent } from '../../data/diagnostics';
import { runOcrJob, type OcrJobResult } from '../../data/ocrJob';
import { parseAmountToMinor } from '../../domain/money';
import { findReceiptTotal } from '../../domain/receiptTotal';
import { OCR_JOB_DEADLINE_MS, type OcrProgress, type OcrResult } from '../../share/ocr';
import { scanReadsAmount } from '../../share/ocrAccept';
import { billArithmeticOff } from '../../share/receipt';
import { parseSharedText } from '../../share/parser';

export interface BillCheck {
  checking: boolean;
  /** Bill total in minor units of `currency`, or null when none was found (or no recognizer on this device). */
  minor: number | null;
  /** `minor` is the reader's best guess, not a printed total that adds up: show it as a possible amount. */
  guessed: boolean;
  onKeep: () => void;
  /** Scan only: which part of the bill is being read while `checking`. */
  progress?: OcrProgress | null;
  /** Scan only, while `checking`: stop reading. The result is then `cancelled`, with no total. */
  onCancel?: () => void;
  cancelled?: boolean;
  /** Scan only: not read because earlier reads are still finishing; pick the photo again in a moment. */
  busy?: boolean;
  /** Scan only, once read: the recognized lines, for finding the bill's items (useBillItems). */
  lines?: readonly string[];
}

/**
 * Same read as a shared screenshot: a high-quality OCR copy, re-read in bands if the first pass finds no amount
 * or shows a bill without its total.
 */
async function recognizeLikeShare(uri: string, signal: AbortSignal, onProgress: (p: OcrProgress) => void, currency: () => string): Promise<BillRead> {
  reportShareEvent('scan_ocr_started', { sourceKind: 'IMAGE' });
  const r = await runOcrJob(uri, 'scan', { accept: scanReadsAmount, signal, onProgress });
  const read = linesOf(r);
  reportScanRead(r, signal.aborted ? null : billFromLines(read.lines, currency(), true));
  return read;
}

/** One scan_ocr_* event per job, content-free. `bill` null: stopped, by the user or by leaving. */
function reportScanRead(r: OcrJobResult, bill: { minor: number | null; guessed: boolean } | null): void {
  const dims = { sourceKind: 'IMAGE' as const, ...ocrJobDims(r.stats, !r.ok && r.reason === 'TIMEOUT', OCR_JOB_DEADLINE_MS) };
  if (!bill || (!r.ok && r.reason === 'CANCELLED')) reportShareEvent('scan_ocr_cancelled', { ...dims, failureCode: 'OCR_CANCELLED' });
  else if (!r.ok && r.reason !== 'EMPTY') reportShareEvent('scan_ocr_failed', { ...dims, failureCode: ocrFailureCode(r.reason) });
  else if (bill.minor === null) reportShareEvent('scan_ocr_empty', { ...dims, finalTotal: 'NONE' });
  else reportShareEvent('scan_ocr_success', { ...dims, finalTotal: finalTotalOf(bill) });
}

/** PRINTED: a printed total that adds up; GUESSED: the reader's best guess; NONE: no amount. */
export function finalTotalOf(bill: { minor: number | null; guessed: boolean }): 'PRINTED' | 'GUESSED' | 'NONE' {
  return bill.minor === null ? 'NONE' : bill.guessed ? 'GUESSED' : 'PRINTED';
}

/**
 * The attach-time read: the same OCR copy and bands, but only a printed total that `findReceiptTotal` finds counts
 * (no share-parser fallback), so the warning stays strict.
 */
async function recognizeStrict(uri: string, currency: () => string, signal: AbortSignal): Promise<BillRead> {
  return linesOf(await runOcrJob(uri, 'attach', { accept: (text) => findReceiptTotal(text.split('\n'), currency()) !== null, signal }));
}

interface BillRead {
  lines: string[];
  /** Refused because earlier reads are still finishing (OCR BUSY): worth trying again shortly. */
  busy?: boolean;
}

function linesOf(r: OcrResult): BillRead {
  return r.ok ? { lines: r.text.split('\n') } : { lines: [], busy: r.reason === 'BUSY' };
}

/**
 * `scan`: the user asked to read this bill, so read it as thoroughly as a shared screenshot and, when no line says
 * "Total", fall back to the share parser's best amount. The attach-time warning keeps the strict reader: a wrong
 * warning costs more trust than a missed one.
 */
export function useBillTotal(receiptUri: string | undefined, currency: string, scan = false): BillCheck | undefined {
  const [read, setRead] = useState<({ uri: string; cancelled?: boolean } & BillRead) | null>(null);
  const [kept, setKept] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ uri: string; p: OcrProgress } | null>(null);
  const job = useRef<AbortController | null>(null);
  // Read by the strict check's `accept` while it runs; a currency change does not start a new read.
  const currencyRef = useRef(currency);
  useEffect(() => { currencyRef.current = currency; });

  useEffect(() => {
    if (!receiptUri) return;
    // A new photo, or leaving, aborts this read: no further native read or band starts for it.
    const ac = new AbortController();
    job.current = ac;
    const result = scan
      ? recognizeLikeShare(receiptUri, ac.signal, (p) => { if (!ac.signal.aborted) setProgress({ uri: receiptUri, p }); }, () => currencyRef.current)
      : recognizeStrict(receiptUri, () => currencyRef.current, ac.signal);
    void result.then((r) => {
      if (!ac.signal.aborted) setRead({ uri: receiptUri, ...r });
    });
    return () => { ac.abort(); };
  }, [receiptUri, scan]);

  if (!receiptUri || kept === receiptUri) return undefined;
  const done = read?.uri === receiptUri;
  const cancel = () => {
    job.current?.abort();
    setRead({ uri: receiptUri, lines: [], cancelled: true });
  };
  // Re-evaluated on a currency change; the photo is never read twice.
  const bill = done ? billFromLines(read.lines, currency, scan) : { minor: null, guessed: false };
  return {
    checking: !done,
    ...bill,
    onKeep: () => setKept(receiptUri),
    ...(scan ? { progress: progress?.uri === receiptUri ? progress.p : null, onCancel: cancel, cancelled: done && !!read.cancelled, busy: done && !!read.busy, lines: done ? read.lines : undefined } : {}),
  };
}

/**
 * The bill's amount from its recognized lines. A labelled total wins; when scanning, the share parser's best amount
 * stands in for a missing one. Either is `guessed` unless a total was printed and the bill's parts add up to it.
 */
export function billFromLines(lines: string[], currency: string, scan: boolean): { minor: number | null; guessed: boolean } {
  const printed = findReceiptTotal(lines, currency)?.amountMinor ?? null;
  const minor = printed ?? (scan ? lenientMinor(lines, currency) : null);
  return { minor, guessed: minor !== null && (printed === null || billArithmeticOff(lines)) };
}

function lenientMinor(lines: string[], currency: string): number | null {
  const amountText = parseSharedText(lines.join('\n'), 'scan', undefined, { sourceKind: 'IMAGE' }).amountText;
  const parsed = amountText ? parseAmountToMinor(amountText, currency) : null;
  return parsed?.ok ? parsed.value : null;
}
