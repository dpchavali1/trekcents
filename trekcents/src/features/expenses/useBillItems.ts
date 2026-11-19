// The items on a scanned bill, so the user can tick the ones being shared (ScanResult). Found from the scan's own
// lines when they add up; otherwise the photo is read once more with its rows joined (the same read as "Read items
// from the receipt photo"). Like the total, the items live only in this component's state: never stored or sent.
//
// Bills differ by country and shop, so the bill total is the anchor, not the format. Items are offered when they and
// the charges add up to the total, or when they cover at least half of it: what they leave unexplained is shown as
// one "Rest of the bill" line (ScanResult), so every ticked amount stays exact. Items that come to more than the
// total were misread, and a few lines covering under half of it are not worth picking from: only the total then.
import { useEffect, useMemo, useState } from 'react';
import { runOcrJob } from '../../data/ocrJob';
import { nativeTextRecognizer } from '../../share/ocrNative';
import { mergeLayoutRows, parseReceiptItems, type ParsedReceipt } from '../../share/receiptItems';

/** `partial`: items were found but they can't be squared with the bill, so only the total is offered. */
export type BillItems = { state: 'reading' } | { state: 'found'; receipt: ParsedReceipt } | { state: 'none' } | { state: 'partial' };

const parse = (lines: readonly string[], currency: string) => {
  const r = parseReceiptItems(lines, currency);
  // One item leaves nothing to pick.
  return r && r.items.length >= 2 ? r : null;
};

/**
 * What the bill total leaves unexplained by the items and charges read: 0 when they add up exactly, null when the
 * items can't be offered (they come to more than the total, or cover less than half of it).
 */
export function restOf(r: ParsedReceipt, billMinor: number): number | null {
  const items = r.items.reduce((s, i) => s + i.amountMinor, 0);
  const rest = billMinor - items - r.extras.reduce((s, x) => s + x.amountMinor, 0);
  if (rest < 0) return null;
  return rest === 0 || items * 2 >= billMinor ? rest : null;
}

// The read that explains more of the bill; an exact one wins.
function better(a: ParsedReceipt | null, b: ParsedReceipt | null, billMinor: number): ParsedReceipt | null {
  const ra = a ? restOf(a, billMinor) : null;
  const rb = b ? restOf(b, billMinor) : null;
  if (ra === null) return rb === null ? null : b;
  return rb === null || ra <= rb ? a : b;
}

export function useBillItems(uri: string | undefined, lines: readonly string[] | undefined, billMinor: number | null, currency: string): BillItems {
  // Keyed by everything the read depends on: a cached list in another currency (cents read as fils) or for another
  // bill total must not be offered while the new read runs.
  const [found, setFound] = useState<{ uri: string; lines: readonly string[]; currency: string; billMinor: number; receipt: ParsedReceipt | null; partial: boolean } | null>(null);
  const quick = useMemo(() => (lines ? parse(lines, currency) : null), [lines, currency]);
  const quickOk = quick !== null && billMinor !== null && restOf(quick, billMinor) === 0;
  // From the scan's own lines when they add up exactly, or when there is no recognizer to read the rows.
  const quickDone = quickOk || !nativeTextRecognizer;

  useEffect(() => {
    if (!uri || !lines || billMinor === null || quickDone) return;
    const ac = new AbortController();
    const read = (text: string) => parse(text.split('\n'), currency);
    void runOcrJob(uri, 'itemize', { layoutRows: mergeLayoutRows, accept: (text) => read(text) !== null, signal: ac.signal }).then((r) => {
      if (ac.signal.aborted) return;
      const rows = r.ok ? read(r.text) : null;
      const best = better(rows, quick, billMinor);
      setFound({ uri, lines, currency, billMinor, receipt: best, partial: !best && (rows !== null || quick !== null) });
    });
    return () => ac.abort();
  }, [uri, lines, billMinor, currency, quick, quickDone]);

  if (!uri || !lines || billMinor === null) return { state: 'none' };
  if (quickDone) {
    if (!quick) return { state: 'none' };
    return restOf(quick, billMinor) !== null ? { state: 'found', receipt: quick } : { state: 'partial' };
  }
  if (found?.uri !== uri || found.lines !== lines || found.currency !== currency || found.billMinor !== billMinor) return { state: 'reading' };
  return found.receipt ? { state: 'found', receipt: found.receipt } : found.partial ? { state: 'partial' } : { state: 'none' };
}
