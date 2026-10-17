// Reads the total off an attached bill on this device (ML Kit / Apple Vision) so the form can warn when the typed
// amount differs. The recognized lines live only in this component's state: never stored, logged or sent.
import { useEffect, useState } from 'react';
import { findReceiptTotal } from '../../domain/receiptTotal';
import { recognizeImageText } from '../../share/ocr';
import { nativeTextRecognizer } from '../../share/ocrNative';

export interface BillCheck {
  checking: boolean;
  /** Bill total in minor units of `currency`, or null when none was found (or no recognizer on this device). */
  minor: number | null;
  onKeep: () => void;
}

export function useBillTotal(receiptUri: string | undefined, currency: string): BillCheck | undefined {
  const [read, setRead] = useState<{ uri: string; lines: string[] } | null>(null);
  const [kept, setKept] = useState<string | null>(null);

  useEffect(() => {
    if (!receiptUri) return;
    let live = true;
    void recognizeImageText(nativeTextRecognizer, receiptUri).then((r) => {
      if (live) setRead({ uri: receiptUri, lines: r.ok ? r.text.split('\n') : [] });
    });
    return () => { live = false; };
  }, [receiptUri]);

  if (!receiptUri || kept === receiptUri) return undefined;
  const done = read?.uri === receiptUri;
  // Re-evaluated on a currency change; the photo is never read twice.
  const minor = done ? findReceiptTotal(read.lines, currency)?.amountMinor ?? null : null;
  return { checking: !done, minor, onKeep: () => setKept(receiptUri) };
}
