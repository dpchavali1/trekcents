// The items on a scanned bill, so the user can tick the ones being shared (ScanResult). Found from the scan's own
// lines when they add up; otherwise the photo is read once more with its rows joined (the same read as "Read items
// from the receipt photo"). Like the total, the items live only in this component's state: never stored or sent.
//
// Items are only offered when they and the charges add up to the bill total exactly: a list that misses lines
// (a grocery bill's weight lines, an item the reader skipped) would make every ticked amount wrong.
import { useEffect, useMemo, useState } from 'react';
import { runOcrJob } from '../../data/ocrJob';
import { nativeTextRecognizer } from '../../share/ocrNative';
import { mergeLayoutRows, parseReceiptItems, type ParsedReceipt } from '../../share/receiptItems';

/** `partial`: items were found but they don't add up to the bill, so only the total is offered. */
export type BillItems = { state: 'reading' } | { state: 'found'; receipt: ParsedReceipt } | { state: 'none' } | { state: 'partial' };

const parse = (lines: readonly string[], currency: string) => {
  const r = parseReceiptItems(lines, currency);
  // One item leaves nothing to pick.
  return r && r.items.length >= 2 ? r : null;
};

/** Items plus charges reach the bill total read by the scan, to the minor unit. */
export function addsUpTo(r: ParsedReceipt, billMinor: number): boolean {
  const sum = r.items.reduce((s, i) => s + i.amountMinor, 0) + r.extras.reduce((s, x) => s + x.amountMinor, 0);
  return sum === billMinor && r.subtotalMismatchMinor === 0;
}

export function useBillItems(uri: string | undefined, lines: readonly string[] | undefined, billMinor: number | null, currency: string): BillItems {
  // Keyed by everything the read depends on: a cached list in another currency (cents read as fils) or for another
  // bill total must not be offered while the new read runs.
  const [found, setFound] = useState<{ uri: string; lines: readonly string[]; currency: string; billMinor: number; receipt: ParsedReceipt | null; partial: boolean } | null>(null);
  const quick = useMemo(() => (lines ? parse(lines, currency) : null), [lines, currency]);
  const quickOk = quick !== null && billMinor !== null && addsUpTo(quick, billMinor);
  // From the scan's own lines when they add up, or when there is no recognizer to read the rows.
  const quickDone = quickOk || !nativeTextRecognizer;

  useEffect(() => {
    if (!uri || !lines || billMinor === null || quickDone) return;
    const ac = new AbortController();
    const read = (text: string) => parse(text.split('\n'), currency);
    void runOcrJob(uri, 'itemize', { layoutRows: mergeLayoutRows, accept: (text) => read(text) !== null, signal: ac.signal }).then((r) => {
      if (ac.signal.aborted) return;
      const rows = r.ok ? read(r.text) : null;
      const ok = rows !== null && addsUpTo(rows, billMinor);
      setFound({ uri, lines, currency, billMinor, receipt: ok ? rows : null, partial: !ok && (rows !== null || quick !== null) });
    });
    return () => ac.abort();
  }, [uri, lines, billMinor, currency, quick, quickDone]);

  if (!uri || !lines || billMinor === null) return { state: 'none' };
  if (quickDone) return quickOk ? { state: 'found', receipt: quick } : quick ? { state: 'partial' } : { state: 'none' };
  if (found?.uri !== uri || found.lines !== lines || found.currency !== currency || found.billMinor !== billMinor) return { state: 'reading' };
  return found.receipt ? { state: 'found', receipt: found.receipt } : found.partial ? { state: 'partial' } : { state: 'none' };
}
