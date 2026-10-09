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

export function tokensCss(): string {
  return [
    `:root{${paletteVars(light)}${scale('space', space)}${scale('radius', radius)}}`,
    `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${paletteVars(dark)}}}`,
    `:root[data-theme="dark"]{${paletteVars(dark)}}`,
  ].join('\n');
}
