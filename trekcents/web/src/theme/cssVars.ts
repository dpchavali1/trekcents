import { dark, light, radius, space, type Palette } from '../../../src/theme/tokens';

const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export function paletteVars(p: Palette): string {
  const lines = Object.entries(p).flatMap(([key, value]) => {
    if (key === 'dark') return [];
    if (key === 'chart') return (value as readonly string[]).map((c, i) => `--chart-${i}:${c};`);
    return [`--${kebab(key)}:${value};`];
  });
  return `color-scheme:${p.dark ? 'dark' : 'light'};${lines.join('')}`;
}

const scale = (name: string, values: Record<string, number>) =>
  Object.entries(values).map(([k, v]) => `--${name}-${k}:${v}px;`).join('');

/** Control borders (inputs, secondary buttons) need 3:1 against bg, surface and surface2 (WCAG 1.4.11); --line stays for decorative rules.
 *  Shared with native: `paletteVars` emits it as --line-strong from the palette's `lineStrong`. */
export const LINE_STRONG = { light: light.lineStrong, dark: dark.lineStrong } as const;

/** Web type scale (rem, so it follows the browser text size). Form controls stay at 16px or more:
 *  iOS Safari zooms the page when a focused field is smaller. */
export const TEXT = {
  xs: '.8rem', sm: '.875rem', md: '.9375rem', base: '1rem', lg: '1.15rem', xl: '1.25rem', '2xl': '1.5rem', '3xl': '2rem',
  input: 'max(16px, 1.125rem)',
} as const;

const textVars = Object.entries(TEXT).map(([k, v]) => `--text-${k}:${v};`).join('');

export function tokensCss(): string {
  return [
    `:root{${paletteVars(light)}${scale('space', space)}${scale('radius', radius)}${textVars}}`,
    `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${paletteVars(dark)}}}`,
    `:root[data-theme="dark"]{${paletteVars(dark)}}`,
  ].join('\n');
}
