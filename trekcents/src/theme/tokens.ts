// V2 visual tokens (spec 2.5): warm paper surface, burnt-orange accent,
// muted violet secondary. Text pairs meet 4.5:1 in both themes
// (tests/ui/theme.test.ts checks every pair listed in CONTRAST_PAIRS).
export interface Palette {
  dark: boolean;
  bg: string;
  surface: string;
  surface2: string;
  ink: string;
  ink2: string;
  ink3: string;
  line: string;
  accent: string;
  accentInk: string;
  accentSoft: string;
  violet: string;
  violetInk: string;
  violetSoft: string;
  good: string;
  goodBg: string;
  warn: string;
  warnBg: string;
  bad: string;
  badBg: string;
  badInk: string;
  focus: string;
  chart: readonly string[];
}

export const light: Palette = {
  dark: false,
  bg: '#FAF6EF',
  surface: '#FFFFFF',
  surface2: '#F3ECE1',
  ink: '#1F1A14',
  ink2: '#4D453B',
  ink3: '#675E52',
  line: '#DDD2C2',
  accent: '#A84B00',
  accentInk: '#FFFFFF',
  accentSoft: '#FBE9D8',
  violet: '#5B4B9A',
  violetInk: '#FFFFFF',
  violetSoft: '#ECE8F7',
  good: '#1E6B2E',
  goodBg: '#E3F2E5',
  warn: '#7A4F00',
  warnBg: '#FDF1D6',
  bad: '#A3261D',
  badBg: '#FBE6E3',
  badInk: '#FFFFFF',
  focus: '#5B4B9A',
  chart: ['#A84B00', '#5B4B9A', '#1E6B2E', '#B5338A', '#2D6A9F', '#8A6D00', '#6B6256'],
};

export const dark: Palette = {
  dark: true,
  bg: '#15120E',
  surface: '#1F1B16',
  surface2: '#2A251F',
  ink: '#F5EFE6',
  ink2: '#D2C9BB',
  ink3: '#ABA294',
  line: '#3D362D',
  accent: '#F0A35E',
  accentInk: '#1F1100',
  accentSoft: '#3A2A1A',
  violet: '#B4A8F0',
  violetInk: '#17122E',
  violetSoft: '#2B2645',
  good: '#7FD38F',
  goodBg: '#173320',
  warn: '#F2C46B',
  warnBg: '#3A2E14',
  bad: '#FF9A8F',
  badBg: '#3D1D1A',
  badInk: '#2A0905',
  focus: '#B4A8F0',
  chart: ['#F0A35E', '#B4A8F0', '#7FD38F', '#F08CCB', '#86B8E8', '#E3C55A', '#ABA294'],
};

// [foreground, background] token pairs used for text.
export const CONTRAST_PAIRS: readonly [keyof Palette, keyof Palette][] = [
  ['ink', 'bg'], ['ink2', 'bg'], ['ink3', 'bg'],
  ['ink', 'surface'], ['ink2', 'surface'], ['ink3', 'surface'],
  ['ink', 'surface2'], ['ink2', 'surface2'],
  ['accentInk', 'accent'], ['accent', 'surface'], ['accent', 'bg'], ['ink', 'accentSoft'], ['accent', 'accentSoft'],
  ['violetInk', 'violet'], ['violet', 'surface'], ['violet', 'violetSoft'],
  ['good', 'goodBg'], ['warn', 'warnBg'], ['bad', 'badBg'], ['bad', 'surface'], ['badInk', 'bad'],
];

// Text size chosen in Settings (1 = default). `type` and `leading` read it on
// every access, so components re-rendered by the theme context pick it up.
let fontScale = 1;
export const setFontScale = (value: number) => { fontScale = value; };
const scaled = <T extends Record<string, number>>(base: T): T =>
  Object.defineProperties({} as T, Object.fromEntries(Object.entries(base).map(([key, value]) => [key, { enumerable: true, get: () => Math.round(value * fontScale) }])));

export const type = scaled({
  // Spec 2.5: body ~17–18, form ~18, headings 24–32. All scale with the OS setting.
  display: 40,
  hero: 34,
  title: 30,
  heading: 24,
  subheading: 19,
  body: 17,
  input: 18,
  small: 15,
});

// Line heights (~1.2 for big numbers and headings, ~1.4 for reading text).
export const leading = scaled({
  display: 46,
  hero: 40,
  title: 36,
  heading: 30,
  subheading: 25,
  body: 24,
  input: 24,
  small: 20,
});

// Headings 700, labels and buttons 600, body 400; 800 is kept for hero numbers.
export const weight = { hero: '800', bold: '700', semibold: '600', medium: '500', regular: '400' } as const;

// Money lines up in columns and doesn't jiggle as digits change.
export const tabularNums: { fontVariant: 'tabular-nums'[] } = { fontVariant: ['tabular-nums'] };

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 10, md: 14, lg: 20, sheet: 24, pill: 999 } as const;

// Warm, soft elevation (shadow tinted toward ink, not pure black). Android
// uses `elevation`; dark mode relies on a hairline border instead (shadows
// barely show on dark surfaces), see `surfaceStyle`.
export function shadow(level: 1 | 2 | 3) {
  const [height, blur, opacity, elevation] = ({ 1: [1, 3, 0.08, 1], 2: [3, 10, 0.1, 3], 3: [8, 24, 0.14, 8] } as const)[level];
  return { shadowColor: '#3B2A17', shadowOffset: { width: 0, height }, shadowRadius: blur, shadowOpacity: opacity, elevation };
}

// A raised surface: shadow in light mode, hairline border in dark mode.
export function surfaceStyle(t: Palette, level: 1 | 2 | 3 = 1) {
  return t.dark
    ? { backgroundColor: t.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: t.line }
    : { backgroundColor: t.surface, borderRadius: radius.lg, ...shadow(level) };
}

// Spec 2.5: ≥44 dp hit targets; 48 suits Android.
export const TOUCH = 48;
export const RADIUS = radius.md;
export const GUTTER = space.lg;
