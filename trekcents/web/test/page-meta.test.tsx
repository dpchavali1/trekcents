import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PUBLIC_PAGES, usePageMeta } from '../src/components/usePageMeta';

const canonical = () => document.head.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null;
const robots = () => document.head.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;

it('public pages get a canonical URL and description; every other path is noindex, and back again', () => {
  const { rerender } = renderHook(({ path }) => usePageMeta(path), { initialProps: { path: '/help' } });
  expect(canonical()).toBe('https://monisplit.com/help');
  expect(robots()).toBeNull();
  expect(document.head.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(PUBLIC_PAGES['/help']);

  for (const path of ['/groups/abc', '/account', '/join/token', '/no-such-page']) {
    rerender({ path });
    expect(robots(), path).toBe('noindex');
    expect(canonical(), path).toBeNull();
  }

  rerender({ path: '/' });
  expect(canonical()).toBe('https://monisplit.com/');
  expect(robots()).toBeNull();
});

it('robots.txt and the sitemap agree with the public page list', () => {
  const pub = join(__dirname, '../public');
  const sitemap = readFileSync(join(pub, 'sitemap.xml'), 'utf8');
  const robotsTxt = readFileSync(join(pub, 'robots.txt'), 'utf8');
  for (const path of Object.keys(PUBLIC_PAGES)) expect(sitemap).toContain(`<loc>https://monisplit.com${path}</loc>`);
  for (const path of ['/get', '/privacy', '/support']) expect(sitemap).toContain(`<loc>https://monisplit.com${path}</loc>`);
  expect(robotsTxt).toContain('Sitemap: https://monisplit.com/sitemap.xml');
  expect(robotsTxt).toMatch(/^Disallow: \/join\/$/m);
  // Startup calls must stay crawlable, or the rendered Home is the "Could not reach MoniSplit" screen (soft 404).
  for (const call of ['/api/v1/auth/session', '/api/v1/config']) expect(robotsTxt).toMatch(new RegExp(`^Allow: ${call}$`, 'm'));
  const apiSrc = readFileSync(join(__dirname, '../src/auth/api.ts'), 'utf8');
  expect(apiSrc).toContain("request<SessionInfo>('GET', '/v1/auth/session')");
  expect(apiSrc).toContain("request<unknown>('GET', '/v1/config')");
  expect(robotsTxt).not.toMatch(/^Disallow: \/(help|get|privacy|support)?$/m);
});
