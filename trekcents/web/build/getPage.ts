import type { Plugin } from 'vite';
import { APP_STORE_URL, GET_APP_URL, PLAY_STORE_URL } from '../../src/brand';

// monisplit.com/get: the link people share. Android phones go to Google Play, iPhone/iPad to the App Store, anything
// else sees both buttons. The redirect is an external script and the styles an external sheet because the CSP is
// script-src 'self' and style-src 'self'; with JavaScript off the buttons are all there is. It is a static asset
// (get.html), so the Worker never runs for it: run_worker_first only lists /v1, /join, /g and /api.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export const GET_JS = `(function () {
  var ua = navigator.userAgent || '';
  var ipadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  var url = /android/i.test(ua) ? ${JSON.stringify(PLAY_STORE_URL)}
    : /iphone|ipad|ipod/i.test(ua) || ipadOs ? ${JSON.stringify(APP_STORE_URL)} : null;
  if (url) location.replace(url);
})();
`;

export function renderGetHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Get MoniSplit</title>
<meta name="description" content="MoniSplit: shared expenses, without the work. Get it on Google Play or the App Store.">
<link rel="canonical" href="${esc(GET_APP_URL)}">
<link rel="stylesheet" href="/get.css">
</head>
<body>
<main>
<h1>Get MoniSplit</h1>
<p>Shared expenses, without the work.</p>
<p class="buttons">
<a class="store" href="${esc(PLAY_STORE_URL)}">Get it on Google Play</a>
<a class="store" href="${esc(APP_STORE_URL)}">Download on the App Store</a>
</p>
<p class="home"><a href="/">MoniSplit</a></p>
</main>
<script src="/get.js"></script>
</body>
</html>
`;
}

export const GET_CSS = `:root { color-scheme: light dark; --bg: #ffffff; --fg: #1d2330; --muted: #5b6475; --link: #0b62c4; --btn: #1330d4; }
@media (prefers-color-scheme: dark) { :root { --bg: #11151c; --fg: #e8ebf1; --muted: #a3abba; --link: #7db4ff; --btn: #2648e2; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 28rem; margin: 0 auto; padding: 3rem 16px 4rem; text-align: center; }
h1 { font-size: 1.8rem; line-height: 1.25; margin: 0 0 0.5rem; }
.buttons { display: grid; gap: 12px; margin: 2rem 0; }
.store { display: block; padding: 14px 16px; border-radius: 12px; background: var(--btn); color: #ffffff; font-weight: 700; text-decoration: none; }
.store:focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
.home { color: var(--muted); }
a { color: var(--link); }
.store { color: #ffffff; }
`;

export const getPage = (): Plugin => ({
  name: 'monisplit-get-page',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'get.html', source: renderGetHtml() });
    this.emitFile({ type: 'asset', fileName: 'get.css', source: GET_CSS });
    this.emitFile({ type: 'asset', fileName: 'get.js', source: GET_JS });
  },
});
