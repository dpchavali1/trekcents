// Jest-only stand-in for node-fetch (ESM-only, so Jest's CJS runtime can't
// load it). @google-cloud/storage reaches it through teeny-request; see
// jest.emulator.config.js. Node's own fetch, with node-fetch's Node-stream
// bodies in both directions.
const { Readable } = require('node:stream');

async function fetch(url, opts = {}) {
  const init = { ...opts };
  if (init.body instanceof Readable) {
    init.body = Readable.toWeb(init.body);
    init.duplex = 'half';
  }
  delete init.agent;
  delete init.compress;
  const res = await globalThis.fetch(url, init);
  // Buffered (test payloads are small) so `body` and text()/json() can both be used.
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
    url: res.url,
    body: Readable.from(buf.length ? [buf] : []),
    text: async () => buf.toString('utf8'),
    json: async () => JSON.parse(buf.toString('utf8')),
    arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length),
  };
}

module.exports = fetch;
module.exports.default = fetch;
