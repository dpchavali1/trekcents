// Reads the bill on this device with Tesseract.js, self-hosted under /ocr (see scripts/copy-ocr.mjs).
// The engine is imported lazily so the bundle is unaffected until a photo is attached. Nothing is
// uploaded, stored or logged: the recognized text lives only in the returned array.
export const OCR_TIMEOUT_MS = 30_000; // generous: the first run also downloads the engine and data

export async function readReceiptLines(photo: Blob, timeoutMs: number = OCR_TIMEOUT_MS): Promise<string[] | null> {
  if (typeof Worker === 'undefined') return null;
  let worker: import('tesseract.js').Worker | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const run = async (): Promise<string[]> => {
    const { createWorker, OEM } = await import('tesseract.js');
    // No blob: worker (the CSP has no blob: script source), and no CDN defaults.
    worker = await createWorker('eng', OEM.LSTM_ONLY, { workerPath: '/ocr/worker.min.js', corePath: '/ocr', langPath: '/ocr', workerBlobURL: false });
    const { data } = await worker.recognize(photo);
    return data.text.split('\n').map((l) => l.trim()).filter(Boolean);
  };
  try {
    return await Promise.race([run(), new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    void (worker as import('tesseract.js').Worker | null)?.terminate().catch(() => undefined);
  }
}
