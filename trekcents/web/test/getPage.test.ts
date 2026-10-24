// @vitest-environment node
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import { APP_STORE_URL, PLAY_STORE_URL } from '../../src/brand';
import { APP_STORE_LIVE, GET_JS, renderGetHtml } from '../build/getPage';

const run = (nav: Record<string, unknown>) => {
  const seen: string[] = [];
  runInNewContext(GET_JS, { navigator: nav, location: { replace: (u: string) => seen.push(u) } });
  return seen;
};

test('the /get script sends Android to Google Play and iPhone/iPad to the App Store once it is live, anything else stays', () => {
  const ios = APP_STORE_LIVE ? [APP_STORE_URL] : [];
  expect(run({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile', platform: 'Linux armv8l', maxTouchPoints: 5 })).toEqual([PLAY_STORE_URL]);
  expect(run({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari', platform: 'iPhone', maxTouchPoints: 5 })).toEqual(ios);
  expect(run({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)', platform: 'iPad', maxTouchPoints: 5 })).toEqual(ios);
  expect(run({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari', platform: 'MacIntel', maxTouchPoints: 5 })).toEqual(ios); // iPadOS posing as a Mac
  expect(run({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome', platform: 'MacIntel', maxTouchPoints: 0 })).toEqual([]);
  expect(run({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome', platform: 'Win32', maxTouchPoints: 0 })).toEqual([]);
});

test('the /get page lists both stores, loads only same-origin script and style, and has no inline code', () => {
  const html = renderGetHtml();
  expect(html).toContain(`href="${PLAY_STORE_URL}"`);
  if (APP_STORE_LIVE) expect(html).toContain(`href="${APP_STORE_URL}"`);
  else expect(html).toContain('iPhone app coming soon');
  expect(html).toContain('<script src="/get.js"></script>');
  expect(html).toContain('<link rel="stylesheet" href="/get.css">');
  expect(html).not.toMatch(/style=|<style|\son\w+=|<script(?![^>]*\bsrc=)/);
});

test('the /get page carries absolute preview tags for chat apps, and a QR of the link for computers', () => {
  const html = renderGetHtml();
  expect(html).toContain('<meta property="og:image" content="https://monisplit.com/og-image.png">');
  expect(html).toContain('<meta property="og:url" content="https://monisplit.com/get">');
  expect(html).toMatch(/<svg class="qr"[^>]*aria-label="QR code for https:\/\/monisplit.com\/get"/);
});

test('/get is a static asset: the Worker is not run first for it', () => {
  const toml = readFileSync(new URL('../../worker/wrangler.toml', import.meta.url), 'utf8');
  const first = JSON.parse(/run_worker_first = (\[.*\])/.exec(toml)![1]) as string[];
  expect(first.filter((p) => p === '/*' || p === '/get' || p.startsWith('/get'))).toEqual([]);
});
