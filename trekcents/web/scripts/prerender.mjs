// After `vite build`: renders the public pages (src/prerender.tsx) into dist/index.html and dist/help.html.
// Loads the app source through Vite so the same aliases and virtual modules apply as in the browser build.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = new URL('../dist/', import.meta.url);

const server = await createServer({
  root,
  configLoader: 'runner',
  logLevel: 'warn',
  appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false },
});
try {
  const { PRERENDERED, renderPage, injectPage } = await server.ssrLoadModule('/src/prerender.tsx');
  const template = readFileSync(new URL('index.html', dist), 'utf8');
  for (const [path, { file }] of Object.entries(PRERENDERED)) {
    const html = injectPage(template, path, renderPage(path));
    writeFileSync(new URL(file, dist), html);
    console.log(`prerendered ${path} -> dist/${file} (${html.length} bytes)`);
  }
} finally {
  await server.close();
}
