import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

// PRIVACY_POLICY.md and SUPPORT.md are the single sources; the build turns them into /privacy
// (privacy.html) and /support (support.html) so the store listings can link to them. They use only
// headings, paragraphs, "- " lists, **bold** and [links](/path), so a small converter is enough.
// Styles are a separate file because the CSP is style-src 'self'.

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const inline = (s: string) =>
  escape(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((\/[\w/-]*|https:\/\/[^\s()]+)\)/g, '<a href="$2">$1</a>')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, (m) => `<a href="mailto:${m}">${m}</a>`);

/** `canonical` is the page's public URL, so search engines index one address for it (not /privacy.html as well). */
export function renderPrivacyHtml(md: string, canonical?: string): string {
  const out: string[] = [];
  let title = 'Privacy Policy';
  let list = false;
  const closeList = () => {
    if (list) out.push('</ul>');
    list = false;
  };
  for (const block of md.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const text = block.trim();
    if (!text) continue;
    const heading = /^(#{1,3}) (.+)$/.exec(text);
    if (heading) {
      closeList();
      const level = heading[1].length;
      if (level === 1) title = heading[2];
      out.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (text.startsWith('- ')) {
      if (!list) out.push('<ul>');
      list = true;
      for (const item of text.split(/\n(?=- )/)) out.push(`<li>${inline(item.slice(2).replace(/\n\s*/g, ' '))}</li>`);
    } else {
      closeList();
      out.push(`<p>${inline(text.replace(/\n/g, ' '))}</p>`);
    }
  }
  closeList();
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
${canonical ? `<link rel="canonical" href="${escape(canonical)}">\n` : ''}<link rel="stylesheet" href="/privacy.css">
</head>
<body>
<main>
${out.join('\n')}
<p class="home"><a href="/">MoniSplit</a></p>
</main>
</body>
</html>
`;
}

export const PRIVACY_CSS = `:root { color-scheme: light dark; --bg: #ffffff; --fg: #1d2330; --muted: #5b6475; --link: #0b62c4; }
@media (prefers-color-scheme: dark) { :root { --bg: #11151c; --fg: #e8ebf1; --muted: #a3abba; --link: #7db4ff; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { max-width: 44rem; margin: 0 auto; padding: 2rem 16px 4rem; }
h1 { font-size: 1.8rem; line-height: 1.25; margin: 0 0 1rem; }
h2 { font-size: 1.25rem; margin: 2rem 0 0.5rem; }
a { color: var(--link); overflow-wrap: anywhere; }
ul { padding-left: 1.25rem; }
li { margin: 0.25rem 0; }
.home { margin-top: 3rem; color: var(--muted); }
`;

/** `pages` maps an output file (e.g. `privacy.html`) to its markdown source. */
export const privacyPage = (pages: Record<string, string>): Plugin => ({
  name: 'monisplit-privacy-page',
  apply: 'build',
  buildStart() {
    for (const source of Object.values(pages)) this.addWatchFile(source);
  },
  generateBundle() {
    for (const [fileName, source] of Object.entries(pages))
      this.emitFile({ type: 'asset', fileName, source: renderPrivacyHtml(readFileSync(source, 'utf8'), `https://monisplit.com/${fileName.replace(/\.html$/, '')}`) });
    this.emitFile({ type: 'asset', fileName: 'privacy.css', source: PRIVACY_CSS });
  },
});
