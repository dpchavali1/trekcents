// Copies the self-hosted OCR engine (worker, WASM cores, English data) into public/ocr so the
// CSP can stay connect-src/script-src 'self'. Output is git-ignored; run by predev/prebuild/pretest.
import { cpSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const out = new URL('../public/ocr/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const pkg = (name, req = require) => dirname(req.resolve(`${name}/package.json`));

const tesseract = pkg('tesseract.js');
// tesseract.js-core is tesseract.js's dependency, not ours: resolve it from there (pnpm does not hoist it).
const core = pkg('tesseract.js-core', createRequire(join(tesseract, 'package.json')));
cpSync(join(tesseract, 'dist/worker.min.js'), join(out, 'worker.min.js'));
for (const name of ['tesseract-core-lstm', 'tesseract-core-simd-lstm', 'tesseract-core-relaxedsimd-lstm']) {
  for (const ext of ['js', 'wasm']) cpSync(join(core, `${name}.${ext}`), join(out, `${name}.${ext}`));
}
cpSync(join(pkg('@tesseract.js-data/eng'), '4.0.0_best_int/eng.traineddata.gz'), join(out, 'eng.traineddata.gz'));
