import type { Plugin } from 'vite';
import { APP_STORE_LIVE, APP_STORE_URL, GET_APP_URL, PLAY_STORE_URL } from '../../src/brand';
import { qrMatrix, qrPath } from '../../src/qrMatrix';

// monisplit.com/get: the link people share. Android phones go to Google Play, iPhone/iPad to the App Store, anything
// else sees both buttons. The redirect is an external script and the styles an external sheet because the CSP is
// script-src 'self' and style-src 'self'; with JavaScript off the buttons are all there is. It is a static asset
// (get.html), so the Worker never runs for it: run_worker_first only lists /v1, /join, /g and /api.
// Link-preview bots run no script, so they read the absolute Open Graph tags and chat apps draw the MoniSplit card.
// A computer also gets a QR of this link to scan with a phone.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Until the App Store listing is live, APP_STORE_URL is a placeholder: an iPhone stays here instead of landing on a dead page.
export { APP_STORE_LIVE };

export const GET_JS = `(function () {
  var ua = navigator.userAgent || '';
  var ipadOs = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  var url = /android/i.test(ua) ? ${JSON.stringify(PLAY_STORE_URL)}
    : ${APP_STORE_LIVE} && (/iphone|ipad|ipod/i.test(ua) || ipadOs) ? ${JSON.stringify(APP_STORE_URL)} : null;
  if (url) location.replace(url);
})();
`;

const QR_SVG = (() => {
  const m = qrMatrix(GET_APP_URL);
  const size = m.length + 8;
  return `<svg class="qr" viewBox="0 0 ${size} ${size}" role="img" aria-label="QR code for ${esc(GET_APP_URL)}" shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#ffffff"/><path fill="#0e1436" d="${qrPath(m)}"/></svg>`;
})();

export function renderGetHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Get MoniSplit</title>
<meta name="description" content="MoniSplit: shared expenses, without the work. Get it on Google Play or the App Store.">
<link rel="canonical" href="${esc(GET_APP_URL)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="MoniSplit">
<meta property="og:title" content="Try MoniSplit, shared expenses without the work">
<meta property="og:description" content="Scan a bill, or share a payment or screenshot, in the MoniSplit app. MoniSplit prepares the expense, and you decide what gets added.">
<meta property="og:url" content="${esc(GET_APP_URL)}">
<meta property="og:image" content="https://monisplit.com/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://monisplit.com/og-image.png">
<link rel="stylesheet" href="/get.css">
</head>
<body>
<main>
<h1>Get MoniSplit</h1>
<p>Shared expenses, without the work.</p>
<div class="scan">${QR_SVG}<p>On a computer? Scan this with your phone's camera.</p></div>
<p class="buttons">
<a class="store" href="${esc(PLAY_STORE_URL)}">Get it on Google Play</a>
${APP_STORE_LIVE ? `<a class="store" href="${esc(APP_STORE_URL)}">Download on the App Store</a>` : '<span class="soon">iPhone app coming soon. Until then, <a href="/">use MoniSplit on the web</a>.</span>'}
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
.home, .soon { color: var(--muted); }
.scan { display: none; margin: 1.5rem 0 0; color: var(--muted); }
.qr { display: block; width: 200px; height: 200px; margin: 0 auto 0.5rem; border-radius: 8px; }
@media (hover: hover) and (pointer: fine) { .scan { display: block; } }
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
