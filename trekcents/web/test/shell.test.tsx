import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { readFileSync } from 'node:fs';
import { RouterProvider } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dark, light } from '@shared/theme/tokens';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { setLanguage, t } from '../src/i18n';
import webResources from '../src/i18n/webResources.json';
import { SessionProvider } from '../src/auth/session';
import { createTestRouter } from '../src/routes/router';
import { paletteVars, tokensCss } from '../src/theme/cssVars';

const app = (path = '/') => render(<SessionProvider><RouterProvider router={createTestRouter(path)} /></SessionProvider>);
beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { details: { code: 'AUTH_REQUIRED' } } }), { status: 401 }))); // signed out
  setLanguage('en'); localStorage.clear(); document.documentElement.removeAttribute('data-theme'); });

describe('routes', () => {
  it.each([
    ['/', 'Stop entering expenses. Just share them.'], ['/sign-in', 'Sign in'], ['/join/abc123', 'Join a group'], ['/nope/x', 'Page not found'],
  ])('renders %s', async (path, heading) => {
    app(path);
    expect(await screen.findByRole('heading', { name: heading })).toBeInTheDocument();
  });
  it('puts Get the app beside sign-in in the hero, with platform availability', async () => {
    app('/');
    const hero = (await screen.findByRole('heading', { name: 'Stop entering expenses. Just share them.' })).closest('section')!;
    const links = [...hero.querySelectorAll('.hero-actions a')].map((a) => [a.textContent?.trim(), a.getAttribute('href')]);
    expect(links).toEqual([['Sign in to get started', '/sign-in'], ['Get the app', '/get']]);
    expect(hero.querySelector('a[href*="apps.apple.com"]')).toBeNull(); // never the placeholder listing
    expect(hero.querySelector('.hero-platforms')?.textContent).toMatch(/Android.*iPhone.*web/);
    expect(hero.querySelector('.hero-price')?.textContent).toBe('Free. No ads, no expense limits.');
    // Phone-share is not the only way in: the web paste path is named and linked to its Help answer.
    expect(hero.querySelector('.hero-paste')?.textContent).toMatch(/Paste the bank or UPI message into a group here on the web/);
    expect(hero.querySelector('.hero-paste a')?.getAttribute('href')).toBe('/help#help-paste-web');
  });
  it('never renders the invite token', () => {
    app('/join/SECRETTOKEN');
    expect(document.body.textContent).not.toContain('SECRETTOKEN');
    expect(document.title).not.toContain('SECRETTOKEN');
  });
});

describe('i18n', () => {
  it('switches language, sets <html lang>, and persists', async () => {
    app('/');
    await screen.findByRole('heading', { name: 'Stop entering expenses. Just share them.' });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Language' }), 'hi');
    expect(document.documentElement.lang).toBe('hi');
    expect(screen.getByRole('heading', { name: 'खर्च टाइप करना बंद करें। बस साझा करें।' })).toBeInTheDocument();
    expect(localStorage.getItem('trekcents.lang')).toBe('hi');
  });
  it('has hi and te for every web string, with no visible gaps', () => {
    for (const [key, v] of Object.entries(webResources)) {
      expect(v.hi.trim(), key).not.toBe('');
      expect(v.te.trim(), key).not.toBe('');
      for (const lang of ['hi', 'te'] as const) { setLanguage(lang); expect(t(key, ['X', 'X', 'X'])).toBe(v[lang].replace(/\{\d+\}/g, 'X')); }
    }
  });
  it('falls back to the shared mobile strings', () => {
    setLanguage('te');
    expect(t('Something went wrong. Please try again.')).not.toMatch(/^\[/);
  });
});

describe('offline banner', () => {
  it('appears offline and disappears online', () => {
    app('/');
    expect(screen.queryByRole('status')).toBeNull();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(screen.getByRole('status')).toHaveTextContent(/offline/i);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(screen.queryByRole('status')).toBeNull();
  });
});

describe('error boundary', () => {
  it('shows a generic alert without leaking the error text', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const Boom = () => { throw new Error('secret-payload'); };
    render(<ErrorBoundary><Boom /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('secret-payload');
  });
});

describe('theme tokens', () => {
  it('emits every palette colour as a CSS variable, light and dark', () => {
    for (const p of [light, dark]) {
      const vars = paletteVars(p);
      for (const [k, v] of Object.entries(p)) {
        if (typeof v === 'string') expect(vars).toContain(`--${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${v};`);
      }
    }
    const css = tokensCss();
    expect(css).toContain('prefers-color-scheme: dark');
    expect(css).toContain(':root[data-theme="dark"]');
    expect(css).toContain('--chart-6:');
  });
  it('stylesheet only uses defined variables', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    const defined = tokensCss();
    for (const m of css.matchAll(/var\((--[a-z0-9-]+)\)/g)) expect(defined, m[1]).toContain(`${m[1]}:`);
  });
});

describe('accessibility smoke (axe)', () => {
  it.each(['/', '/sign-in', '/join/abc', '/missing'])('no violations on %s', async (path) => {
    app(path);
    await screen.findByRole('heading', { level: 1 });
    // jsdom has no layout, so colour contrast is covered by the shared CONTRAST_PAIRS jest test instead.
    const res = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(res.violations.map((v) => v.id)).toEqual([]);
    cleanup();
  });
});
