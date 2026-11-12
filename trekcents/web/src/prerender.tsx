import { renderToString } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { SignedOutSession } from './auth/session';
import { Layout } from './components/Layout';
import { MONISPLIT_COPY } from '../../src/brand';
import { PUBLIC_PAGES } from './components/usePageMeta';
import { Help } from './routes/Help';
import { Home } from './routes/Home';

// Build-time only (scripts/prerender.mjs): the public pages as signed-out English HTML, so search engines and link
// previews that run no JavaScript still read the page. The browser app does not hydrate this markup; createRoot
// replaces it, and public/prerender-gate.js drops it first when it is not what the app will show.
export const PRERENDERED: Record<string, { file: string; title: string }> = {
  '/': { file: 'index.html', title: `MoniSplit: ${MONISPLIT_COPY.hero}` },
  '/help': { file: 'help.html', title: 'Help · MoniSplit' },
};

export function renderPage(path: string): string {
  return renderToString(
    <SignedOutSession>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<Home />} />
            <Route path="/help" element={<Help />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </SignedOutSession>,
  );
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** The built index.html with one page's markup in #root, plus that page's title, description and canonical URL. */
export function injectPage(template: string, path: string, body: string): string {
  const page = PRERENDERED[path];
  const description = PUBLIC_PAGES[path];
  if (!page || description === undefined) throw new Error(`not a pre-rendered public page: ${path}`);
  const swap = (html: string, re: RegExp, to: string) => {
    if ((html.match(re) ?? []).length !== 1) throw new Error(`prerender: expected exactly one ${re} in index.html`);
    return html.replace(re, () => to);
  };
  let html = swap(template, /<div id="root"><\/div>/g, `<div id="root" data-prerendered="${esc(path)}">${body}</div>`);
  html = swap(html, /<title>[^<]*<\/title>/g, `<title>${esc(page.title)}</title>`);
  html = swap(html, /<meta name="description" content="[^"]*" \/>/g, `<meta name="description" content="${esc(description)}" />`);
  return swap(html, /<\/head>/g, `  <link rel="canonical" href="https://monisplit.com${esc(path)}" />\n  </head>`);
}
