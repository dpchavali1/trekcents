// Copies the self-hosted OCR engine (worker, WASM cores, English data) into public/ocr so the
// CSP can stay connect-src/script-src 'self'. Output is git-ignored; run by predev/prebuild/pretest.
import { cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const out = new URL('../public/ocr/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const pkg = (name) => dirname(require.resolve(`${name}/package.json`));

cpSync(join(pkg('tesseract.js'), 'dist/worker.min.js'), join(out, 'worker.min.js'));
for (const core of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
  for (const ext of ['js', 'wasm']) cpSync(join(pkg('tesseract.js-core'), `${core}.${ext}`), join(out, `${core}.${ext}`));
}
cpSync(join(pkg('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz'), join(out, 'eng.traineddata.gz'));
