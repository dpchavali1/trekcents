import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { PromoVideo } from '../src/components/PromoVideo';
import { LANGUAGES, setLanguage } from '../src/i18n';

afterEach(async () => { cleanup(); await act(() => setLanguage('en')); });

const PUBLIC = join(__dirname, '../public');

it('downloads nothing until played, and follows the page language', async () => {
  const { container } = render(<PromoVideo />);
  const video = () => container.querySelector('video')!;
  expect(video().getAttribute('preload')).toBe('none');
  expect(video().getAttribute('poster')).toBe('/promo/monisplit-v1-en.jpg');
  expect(container.querySelector('source')!.getAttribute('src')).toBe('/promo/monisplit-v1-en.mp4');
  await act(() => setLanguage('te'));
  expect(container.querySelector('source')!.getAttribute('src')).toBe('/promo/monisplit-v1-te.mp4');
  expect(video().getAttribute('poster')).toBe('/promo/monisplit-v1-te.jpg');
});

it('ships a video and poster for every language, cached under /promo/*', () => {
  for (const { code } of LANGUAGES) {
    expect(existsSync(join(PUBLIC, `promo/monisplit-v1-${code}.mp4`)), code).toBe(true);
    expect(existsSync(join(PUBLIC, `promo/monisplit-v1-${code}.jpg`)), code).toBe(true);
  }
  expect(readFileSync(join(PUBLIC, '_headers'), 'utf8')).toMatch(/\/promo\/\*\n\s+Cache-Control: public, max-age=604800/);
});

it('has a translated text alternative listing every slide (the video has no sound)', async () => {
  await act(() => setLanguage('hi'));
  render(<PromoVideo />);
  expect(screen.getByText('वीडियो में क्या दिखाया गया है')).toBeInTheDocument();
  expect(screen.getAllByRole('listitem')).toHaveLength(9);
  expect(screen.getByText('बस भुगतान शेयर करें')).toBeInTheDocument();
  expect(document.body.textContent).not.toMatch(/\[hi:/);
});

