import { describe, expect, it } from 'vitest';
import { MAX_JSON_BYTES, readCapped, readJson } from '../src/body';

describe('bounded request bodies', () => {
  it('counts UTF-8 bytes rather than characters even without Content-Length', async () => {
    const request = new Request('https://api.test', { method: 'POST', body: JSON.stringify({ value: 'ర'.repeat(100000) }) });
    request.headers.delete('Content-Length');
    await expect(readJson(request)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT', message: 'Request is too large.' });
  });
  it('cancels a stream at the limit without consuming the rest', async () => {
    let sent = 0, cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) { sent++; controller.enqueue(new Uint8Array(MAX_JSON_BYTES)); },
      cancel() { cancelled = true; },
    }, { highWaterMark: 0 });
    expect(await readCapped(stream, MAX_JSON_BYTES)).toBeNull();
    expect(sent).toBe(2); expect(cancelled).toBe(true);
  });
  it('accepts valid JSON and rejects malformed JSON', async () => {
    await expect(readJson(new Request('https://api.test', { method: 'POST', body: '{"name":"రవి"}' }))).resolves.toEqual({ name: 'రవి' });
    await expect(readJson(new Request('https://api.test', { method: 'POST', body: '{' }))).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });
});
