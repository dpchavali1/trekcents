// AT-032 (dark mode half) and spec 2.5: every text/background token pair
// reaches 4.5:1 in both themes.
import { CONTRAST_PAIRS, NON_TEXT_PAIRS, dark, light, type Palette } from '../../src/theme/tokens';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('the contrast formula matches known values', () => {
  expect(contrast('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
  expect(contrast('#767676', '#FFFFFF')).toBeCloseTo(4.54, 1);
});

test.each([
  ['light', light],
  ['dark', dark],
] as const)('%s theme text pairs are at least 4.5:1', (_name, p: Palette) => {
  const failing = CONTRAST_PAIRS.map(([fg, bg]) => ({ pair: `${fg}/${bg}`, ratio: contrast(p[fg] as string, p[bg] as string) }))
    .filter((x) => x.ratio < 4.5)
    .map((x) => `${x.pair} ${x.ratio.toFixed(2)}`);
  expect(failing).toEqual([]);
});

test.each([
  ['light', light],
  ['dark', dark],
] as const)('%s theme control borders are at least 3:1', (_name, p: Palette) => {
  const failing = NON_TEXT_PAIRS.map(([fg, bg]) => ({ pair: `${fg}/${bg}`, ratio: contrast(p[fg] as string, p[bg] as string) }))
    .filter((x) => x.ratio < 3)
    .map((x) => `${x.pair} ${x.ratio.toFixed(2)}`);
  expect(failing).toEqual([]);
});
