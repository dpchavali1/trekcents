import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { SIGNED_IN_KEY } from '../src/auth/session';
import { setLanguage } from '../src/i18n';
import { PUBLIC_PAGES } from '../src/components/usePageMeta';
import { injectPage, PRERENDERED, renderPage } from '../src/prerender';

const template = readFileSync(join(__dirname, '../index.html'), 'utf8');
const gate = readFileSync(join(__dirname, '../public/prerender-gate.js'), 'utf8');

describe('pre-rendered public pages', () => {
  afterEach(() => { setLanguage('en'); });

  it('render the signed-out Home and Help as English HTML with no inline styles', () => {
    setLanguage('en');
    const home = renderPage('/');
    expect(home).toContain('<h1>Stop entering expenses. Just share them.</h1>');
    expect(home).toContain('href="/sign-in"');
    expect(home).not.toContain('Loading…');
    const help = renderPage('/help');
    expect(help).toContain('<h1>Help</h1>');
    expect(help).toContain('Browse by topic');
    for (const html of [home, help]) expect(html).not.toMatch(/style="|<script/);
  });

  it('every pre-rendered page is a public page in the sitemap, and only those', () => {
    const sitemap = readFileSync(join(__dirname, '../public/sitemap.xml'), 'utf8');
    for (const path of Object.keys(PRERENDERED)) {
      expect(PUBLIC_PAGES[path], path).toBeDefined();
      expect(sitemap).toContain(`<loc>https://monisplit.com${path}</loc>`);
    }
    expect(() => injectPage(template, '/account', '')).toThrow();
  });

  it('injects the markup, title, description and canonical URL into the built page', () => {
    const html = injectPage(template, '/help', '<p>body</p>');
    expect(html).toContain('<div id="root" data-prerendered="/help"><p>body</p></div>');
    expect(html).toContain('<title>Help · MoniSplit</title>');
    expect(html).toContain(`<meta name="description" content="${PUBLIC_PAGES['/help']}" />`);
    expect(html).toContain('<link rel="canonical" href="https://monisplit.com/help" />');
    expect(html.indexOf('data-prerendered')).toBeLessThan(html.indexOf('src="/prerender-gate.js"'));
    expect(() => injectPage(html, '/help', '')).toThrow(); // no empty #root left to fill
  });
});

describe('prerender gate', () => {
  // Runs the real script against a stand-in page: what is left in #root, and the theme it applied.
  function run({ prerendered = '/', path = '/', storage = {} as Record<string, string>, browserLang = 'en-US', storageThrows = false }) {
    const root = { innerHTML: '<h1>pre</h1>', getAttribute: (n: string) => (n === 'data-prerendered' ? prerendered : null) };
    const attrs: Record<string, string> = {};
    const localStorage = { getItem: (k: string) => { if (storageThrows) throw new Error('blocked'); return storage[k] ?? null; } };
    runInNewContext(gate, {
      document: { getElementById: () => root, documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; } } },
      location: { pathname: path },
      navigator: { language: browserLang },
      localStorage,
    });
    return { kept: root.innerHTML !== '', theme: attrs['data-theme'] };
  }

  it('keeps the page for a signed-out English visitor on its own path', () => {
    expect(run({}).kept).toBe(true);
    expect(run({ prerendered: '/help', path: '/help' }).kept).toBe(true);
    expect(run({ storageThrows: true }).kept).toBe(true);
  });

  it('drops it on the app paths index.html also answers for', () => {
    for (const path of ['/groups/g1', '/join/abc', '/account', '/nope']) expect(run({ path }).kept, path).toBe(false);
  });

  it('drops it for a browser signed in last time', () => {
    expect(run({ storage: { [SIGNED_IN_KEY]: '1' } }).kept).toBe(false);
  });

  it('drops it for Hindi or Telugu, saved or from the browser, but a saved English choice wins', () => {
    expect(run({ storage: { 'trekcents.lang': 'hi' } }).kept).toBe(false);
    expect(run({ browserLang: 'te-IN' }).kept).toBe(false);
    expect(run({ browserLang: 'hi-IN', storage: { 'trekcents.lang': 'en' } }).kept).toBe(true);
  });

  it('applies a saved light or dark theme before the first paint', () => {
    expect(run({ storage: { 'trekcents.theme': 'dark' } }).theme).toBe('dark');
    expect(run({}).theme).toBeUndefined();
  });
});
