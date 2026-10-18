// Reads the total off an attached bill on this device (ML Kit / Apple Vision) so the form can warn when the typed
// amount differs. The recognized lines live only in this component's state: never stored, logged or sent.
import { useEffect, useState } from 'react';
import { prepareOcrImage } from '../../data/ocrImage';
import { parseAmountToMinor } from '../../domain/money';
import { findReceiptTotal } from '../../domain/receiptTotal';
import { recognizeImageText, recognizeWithFallback } from '../../share/ocr';
import { nativeTextRecognizer } from '../../share/ocrNative';
import { parseSharedText } from '../../share/parser';

export interface BillCheck {
  checking: boolean;
  /** Bill total in minor units of `currency`, or null when none was found (or no recognizer on this device). */
  minor: number | null;
  onKeep: () => void;
}

const readsAmount = (text: string) => !!parseSharedText(text, 'scan', undefined, { sourceKind: 'IMAGE' }).amountText;

/** Same read as a shared screenshot: a high-quality OCR copy, re-read in bands if the first pass finds no amount. */
async function recognizeLikeShare(uri: string): Promise<string[]> {
  let copy: Awaited<ReturnType<typeof prepareOcrImage>> | null = null;
  try {
    copy = await prepareOcrImage(uri, 'scan');
    const r = await recognizeWithFallback(nativeTextRecognizer, copy.uri, { loadTiles: copy.tiles, accept: readsAmount });
    return r.ok ? r.text.split('\n') : [];
  } catch {
    return [];
  } finally {
    copy?.cleanup();
  }
}

/**
 * `scan`: the user asked to read this bill, so read it as thoroughly as a shared screenshot and, when no line says
 * "Total", fall back to the share parser's best amount. The attach-time warning keeps the strict reader: a wrong
 * warning costs more trust than a missed one.
 */
export function useBillTotal(receiptUri: string | undefined, currency: string, scan = false): BillCheck | undefined {
  const [read, setRead] = useState<{ uri: string; lines: string[] } | null>(null);
  const [kept, setKept] = useState<string | null>(null);

  useEffect(() => {
    if (!receiptUri) return;
    let live = true;
    const lines = scan
      ? recognizeLikeShare(receiptUri)
      : recognizeImageText(nativeTextRecognizer, receiptUri).then((r) => (r.ok ? r.text.split('\n') : []));
    void lines.then((l) => {
      if (live) setRead({ uri: receiptUri, lines: l });
    });
    return () => { live = false; };
  }, [receiptUri, scan]);

  if (!receiptUri || kept === receiptUri) return undefined;
  const done = read?.uri === receiptUri;
  // Re-evaluated on a currency change; the photo is never read twice.
  const minor = done ? findReceiptTotal(read.lines, currency)?.amountMinor ?? (scan ? lenientMinor(read.lines, currency) : null) : null;
  return { checking: !done, minor, onKeep: () => setKept(receiptUri) };
}

function lenientMinor(lines: string[], currency: string): number | null {
  const amountText = parseSharedText(lines.join('\n'), 'scan', undefined, { sourceKind: 'IMAGE' }).amountText;
  const parsed = amountText ? parseAmountToMinor(amountText, currency) : null;
  return parsed?.ok ? parsed.value : null;
}
