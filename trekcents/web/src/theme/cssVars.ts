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

/** Web-only: control borders (inputs, secondary buttons) need 3:1 against bg, surface and surface2 (WCAG 1.4.11); --line stays for decorative rules. */
export const LINE_STRONG = { light: '#7480B0', dark: '#7580B0' } as const;

export function tokensCss(): string {
  return [
    `:root{${paletteVars(light)}--line-strong:${LINE_STRONG.light};${scale('space', space)}${scale('radius', radius)}--text-xs:.8rem;--text-sm:.875rem;}`,
    `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${paletteVars(dark)}--line-strong:${LINE_STRONG.dark};}}`,
    `:root[data-theme="dark"]{${paletteVars(dark)}--line-strong:${LINE_STRONG.dark};}`,
  ].join('\n');
}
