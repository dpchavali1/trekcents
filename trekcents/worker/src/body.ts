import { commandError } from './errors';

// Reads at most `max` bytes; null when the stream is longer.
export async function readCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  if (!body) return new Uint8Array();
  const chunks: Uint8Array[] = []; let n = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(n); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}


export const MAX_JSON_BYTES = 256 * 1024;
export async function readJson(request: Request): Promise<unknown> {
  const tooLarge = () => commandError('invalid-argument', 'INVALID_ARGUMENT', 'Request is too large.');
  if (Number(request.headers.get('Content-Length') ?? 0) > MAX_JSON_BYTES) throw tooLarge();
  let bytes: Uint8Array | null;
  try { bytes = await readCapped(request.body, MAX_JSON_BYTES); }
  catch { throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Body must be JSON.'); }
  if (bytes === null) throw tooLarge();
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Body must be JSON.'); }
}
