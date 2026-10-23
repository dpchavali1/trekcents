// Reads the bill on this device with Tesseract.js, self-hosted under /ocr (see scripts/copy-ocr.mjs).
// The engine is imported lazily so the bundle is unaffected until a photo is attached. Nothing is
// uploaded, stored or logged: the recognized text lives only in the returned array.
export const OCR_TIMEOUT_MS = 30_000; // generous: the first run also downloads the engine and data

type TesseractWorker = import('tesseract.js').Worker;

export interface ReceiptReader {
  read(photo: Blob): Promise<string[] | null>;
  close(): void;
}

/** One engine for several images (the bands of a tall receipt), so its start-up cost is paid once. A timed-out or failed read drops the engine; the next read starts a fresh one. */
export function createReceiptReader(timeoutMs: number = OCR_TIMEOUT_MS): ReceiptReader {
  let starting: Promise<TesseractWorker> | null = null;
  const drop = () => {
    const w = starting;
    starting = null;
    void w?.then((x) => x.terminate()).catch(() => undefined);
  };
  const start = (): Promise<TesseractWorker> => starting ??= import('tesseract.js').then(({ createWorker, OEM }) =>
    // No blob: worker (the CSP has no blob: script source), and no CDN defaults.
    createWorker('eng', OEM.LSTM_ONLY, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', workerBlobURL: false }));
  return {
    async read(photo) {
      if (typeof Worker === 'undefined') return null;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const run = async (): Promise<string[]> => {
          const { data } = await (await start()).recognize(photo);
          return data.text.split('\n').map((l) => l.trim()).filter(Boolean);
        };
        const lines = await Promise.race([run(), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
        if (!lines) drop();
        return lines;
      } catch {
        drop();
        return null;
      } finally {
        clearTimeout(timer);
      }
    },
    close: drop,
  };
}

export async function readReceiptLines(photo: Blob, timeoutMs: number = OCR_TIMEOUT_MS): Promise<string[] | null> {
  const reader = createReceiptReader(timeoutMs);
  try { return await reader.read(photo); } finally { reader.close(); }
}
