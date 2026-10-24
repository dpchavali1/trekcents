// Builds store-assets/share-card.png (1080x1350) from store-assets/src/share-card.svg.
//
//   node scripts/make-share-card.mjs
//
// Dev-time only (nothing here ships in the app). Needs, all offline:
//   - toqr        QR encoder, present in node_modules via expo (not a direct dependency)
//   - zxing-wasm  QR decoder, present via expo-camera; used to verify the finished PNG scans
//   - pngjs       PNG reader for that check
//   - Brave/Chrome (CHROME env var overrides the path) to rasterise the SVG headless
//   - python3 + Pillow to palette-quantise the PNG (~1 MB -> ~100 KB)
// Text uses Helvetica Neue (macOS); regenerate on a Mac for identical output.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const URL_ = 'https://monisplit.com/get'; // keep in sync with GET_APP_URL in src/brand.ts
const out = join(root, 'store-assets/share-card.png');
const chrome = process.env.CHROME ?? '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';

const { toQR } = await import('toqr');
const modules = toQR(URL_, 0 /* ECLevel.M */);
const n = Math.round(Math.sqrt(modules.length));
let qr = '';
for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules[y * n + x]) qr += `<rect x="${x * 10}" y="${y * 10}" width="10" height="10"/>`;

const wordmark = readFileSync(join(root, 'assets/brand/monisplit-wordmark-reversed.svg'), 'utf8')
  .replace(/^<svg[^>]*>/, '').replace(/<title[^>]*>.*?<\/title>/, '').replace(/<\/svg>\s*$/, '');
const svg = readFileSync(join(root, 'store-assets/src/share-card.svg'), 'utf8').replace('@WORDMARK@', () => wordmark).replace('@QR@', () => qr);

const dir = mkdtempSync(join(tmpdir(), 'share-card-'));
const html = join(dir, 'card.html'), raw = join(dir, 'raw.png');
writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:#0E24B0}svg{display:block}</style>${svg}`);
execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1080,1350', `--screenshot=${raw}`, `file://${html}`], { stdio: 'ignore' });

execFileSync('python3', ['-c', `
from PIL import Image
im = Image.open(${JSON.stringify(raw)}).convert('RGB')
assert im.size == (1080, 1350), im.size
im.quantize(colors=128, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE).save(${JSON.stringify(out)}, optimize=True)
`]);

// Verify: decode the QR from the final PNG.
const { PNG } = require('pngjs');
const { readBarcodes } = await import('zxing-wasm/reader');
const png = PNG.sync.read(readFileSync(out));
const [res] = await readBarcodes({ data: new Uint8ClampedArray(png.data), width: png.width, height: png.height, colorSpace: 'srgb' }, { formats: ['QRCode'] });
if (!res || res.text !== URL_) throw new Error(`QR check failed: ${res?.text}`);
console.log(`ok ${out} ${png.width}x${png.height} ${(statSync(out).size / 1024).toFixed(0)} KB, QR decodes to ${res.text}`);
