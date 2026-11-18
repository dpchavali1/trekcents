// The items on a scanned bill, so the user can tick the ones being shared (ScanResult). Found from the scan's own
// lines when they add up; otherwise the photo is read once more with its rows joined (the same read as "Read items
// from the receipt photo"). Like the total, the items live only in this component's state: never stored or sent.
import { useEffect, useMemo, useState } from 'react';
import { runOcrJob } from '../../data/ocrJob';
import { nativeTextRecognizer } from '../../share/ocrNative';
import { mergeLayoutRows, parseReceiptItems, type ParsedReceipt } from '../../share/receiptItems';

export type BillItems = { state: 'reading' } | { state: 'found'; receipt: ParsedReceipt } | { state: 'none' };

// One item leaves nothing to pick.
const usable = (r: ParsedReceipt | null) => (r && r.items.length >= 2 ? r : null);
const addsUp = (r: ParsedReceipt) => r.mismatchMinor === 0 && r.subtotalMismatchMinor === 0;

export function useBillItems(uri: string | undefined, lines: readonly string[] | undefined, currency: string): BillItems {
  const [found, setFound] = useState<{ uri: string; lines: readonly string[]; receipt: ParsedReceipt | null } | null>(null);
  // From the scan's own lines; enough when they add up, or when there is no recognizer to read the rows.
  const quick = useMemo(() => (lines ? usable(parseReceiptItems(lines, currency)) : null), [lines, currency]);
  const quickDone = (quick !== null && addsUp(quick)) || !nativeTextRecognizer;

  useEffect(() => {
    if (!uri || !lines || quickDone) return;
    const ac = new AbortController();
    const read = (text: string) => usable(parseReceiptItems(text.split('\n'), currency));
    void runOcrJob(uri, 'itemize', { layoutRows: mergeLayoutRows, accept: (text) => read(text) !== null, signal: ac.signal }).then((r) => {
      if (ac.signal.aborted) return;
      const rows = r.ok ? read(r.text) : null;
      // The row read wins unless only the scan's lines add up.
      setFound({ uri, lines, receipt: rows && (addsUp(rows) || !quick || !addsUp(quick)) ? rows : quick });
    });
    return () => ac.abort();
  }, [uri, lines, currency, quick, quickDone]);

  if (!uri || !lines) return { state: 'none' };
  const receipt = quickDone ? quick : found?.uri === uri && found.lines === lines ? found.receipt : undefined;
  if (receipt === undefined) return { state: 'reading' };
  return receipt ? { state: 'found', receipt } : { state: 'none' };
}
