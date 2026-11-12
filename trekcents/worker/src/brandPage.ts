// Brand pieces for the server-rendered pages (the /join page and the guest report): the app's own palette tokens as
// CSS variables, the MoniSplit mark as inline SVG and the same mark as a data: favicon. Nothing is fetched, so the
// pages stay one response; the only CSP addition they need is img-src data: for the favicon (BRAND_CSP_IMG).
import { MONISPLIT_BRAND } from '../../src/brand';
import { dark, light, type Palette } from '../../src/theme/tokens';

// The mark from src/components/BrandMark.tsx, drawn on the same 1024 grid as the app icon.
const figure = (mirror: boolean, fill: string, clip: string) => {
  const m = (x: number) => (mirror ? 1024 - x : x);
  return `<g clip-path="url(#${clip})"><circle cx="${m(335)}" cy="318" r="73" fill="${fill}"/>`
    + `<line x1="${m(322)}" y1="470" x2="${m(322)}" y2="718" stroke="${fill}" stroke-width="120" stroke-linecap="round"/>`
    + `<line x1="${m(335)}" y1="468" x2="512" y2="598" stroke="${fill}" stroke-width="110" stroke-linecap="round"/></g>`;
};

// `id` keeps the gradient and clip ids unique when the mark appears more than once in a document.
export function brandMarkSvg(size: number, id = 'ms'): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 1024 1024" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">`
    + `<defs><linearGradient id="${id}T" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${MONISPLIT_BRAND.blueTop}"/><stop offset="1" stop-color="${MONISPLIT_BRAND.blueDeep}"/></linearGradient>`
    + `<clipPath id="${id}L"><polygon points="0,0 659,0 363,1024 0,1024"/></clipPath><clipPath id="${id}R"><polygon points="687,0 1024,0 1024,1024 391,1024"/></clipPath></defs>`
    + `<rect width="1024" height="1024" rx="230" fill="url(#${id}T)"/>${figure(false, MONISPLIT_BRAND.white, `${id}L`)}${figure(true, MONISPLIT_BRAND.cyan, `${id}R`)}</svg>`;
}

export const FAVICON_LINK = `<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(brandMarkSvg(64, 'f'))}">`;

// The favicon is a data: URL; nothing else on these pages loads an image.
export const BRAND_CSP_IMG = 'img-src data:';

// The wordmark row at the top of a page: the mark and "MoniSplit" (the brand name is never translated).
export const BRAND_HEADER = `<div class="brand">${brandMarkSvg(32, 'h')}<span>MoniSplit</span></div>`;

const vars = (p: Palette) => [
  `--bg: ${p.bg}`, `--card: ${p.surface}`, `--tile: ${p.surface2}`, `--fg: ${p.ink}`, `--muted: ${p.ink3}`, `--line: ${p.line}`,
  `--accent: ${p.accent}`, `--accent-ink: ${p.accentInk}`, `--accent-soft: ${p.accentSoft}`,
  `--good: ${p.good}`, `--bad: ${p.bad}`,
  ...p.chart.map((c, i) => `--c${i}: ${c}`),
].join('; ');

// :root variables in light and dark, plus the shared brand row and the blue action button.
export const BRAND_CSS = `:root { color-scheme: light dark; ${vars(light)}; }
  @media (prefers-color-scheme: dark) { :root { ${vars(dark)}; } }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 800; font-size: 1.1rem; color: var(--fg); }
  .brand svg { flex: none; border-radius: 8px; }
  a.button { display: block; text-align: center; background: var(--accent); color: var(--accent-ink); padding: 14px; border-radius: 12px; text-decoration: none; font-weight: 600; }
  a.button.secondary { background: var(--accent-soft); color: var(--fg); }`;
