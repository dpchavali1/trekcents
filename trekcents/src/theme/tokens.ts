import { MONISPLIT_BRAND } from '../brand';

// Brand tokens (from the app icon): cool paper surface, royal-blue accent,
// cyan secondary. Cyan is for info, status and decoration; selection is blue.
// Text pairs meet 4.5:1 in both themes (tests/ui/theme.test.ts checks every pair listed in CONTRAST_PAIRS).
export interface Palette {
  dark: boolean;
  bg: string;
  surface: string;
  surface2: string;
  ink: string;
  ink2: string;
  ink3: string;
  line: string;
  /** Control borders (inputs, chips, off toggles, checkboxes): 3:1 on bg, surface and surface2 (WCAG 1.4.11). `line` stays for dividers and cards. */
  lineStrong: string;
  accent: string;
  accentInk: string;
  accentSoft: string;
  cyan: string;
  cyanInk: string;
  cyanSoft: string;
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
  bg: MONISPLIT_BRAND.paper,
  surface: '#FFFFFF',
  surface2: '#E6ECFA',
  ink: MONISPLIT_BRAND.ink,
  ink2: '#38406E',
  ink3: '#4F5A8A',
  line: '#D3DBF0',
  lineStrong: '#7480B0',
  accent: MONISPLIT_BRAND.blue,
  accentInk: '#FFFFFF',
  accentSoft: '#E0E7FF',
  cyan: '#0B7480',
  cyanInk: '#FFFFFF',
  cyanSoft: '#D9F2F4',
  good: '#1E6B2E',
  goodBg: '#E3F2E5',
  warn: '#7A4F00',
  warnBg: '#FDF1D6',
  bad: '#A3261D',
  badBg: '#FBE6E3',
  badInk: '#FFFFFF',
  focus: MONISPLIT_BRAND.blue,
  chart: [MONISPLIT_BRAND.blue, '#0B7480', '#1E6B2E', '#5B3FC4', '#2D6A9F', '#8A6D00', '#5A6492'],
};

export const dark: Palette = {
  dark: true,
  bg: '#0A0E24',
  surface: '#121A3A',
  surface2: '#1B2550',
  ink: '#EEF2FF',
  ink2: '#C4CCEE',
  ink3: '#9AA5D6',
  line: '#2C376B',
  lineStrong: '#7580B0',
  accent: '#8AA4FF',
  accentInk: '#0A1240',
  accentSoft: '#1C2A6B',
  cyan: '#5ED6DE',
  cyanInk: '#06232A',
  cyanSoft: '#12363F',
  good: '#7FD38F',
  goodBg: '#173320',
  warn: '#F2C46B',
  warnBg: '#3A2E14',
  bad: '#FF9A8F',
  badBg: '#3D1D1A',
  badInk: '#2A0905',
  focus: '#5ED6DE',
  chart: ['#8AA4FF', '#5ED6DE', '#7FD38F', '#B4A0FF', '#86B8E8', '#E3C55A', '#9AA5D6'],
};

// [foreground, background] token pairs used for text.
export const CONTRAST_PAIRS: readonly [keyof Palette, keyof Palette][] = [
  ['ink', 'bg'], ['ink2', 'bg'], ['ink3', 'bg'],
  ['ink', 'surface'], ['ink2', 'surface'], ['ink3', 'surface'],
  ['ink', 'surface2'], ['ink2', 'surface2'],
  ['accentInk', 'accent'], ['accent', 'surface'], ['accent', 'bg'], ['ink', 'accentSoft'], ['accent', 'accentSoft'],
  ['cyanInk', 'cyan'], ['cyan', 'surface'], ['cyan', 'cyanSoft'],
  ['good', 'goodBg'], ['warn', 'warnBg'], ['bad', 'badBg'], ['bad', 'surface'], ['badInk', 'bad'],
];

// [control border, background] pairs that must reach 3:1 (WCAG 1.4.11 non-text contrast).
export const NON_TEXT_PAIRS: readonly [keyof Palette, keyof Palette][] = [
  ['lineStrong', 'bg'], ['lineStrong', 'surface'], ['lineStrong', 'surface2'],
];

// Effective app text scale (Settings choice, see `effectiveFontScale`). `type` and `leading` read it on
// every access, so components re-rendered by the theme context pick it up.
let fontScale = 1;
export const setFontScale = (value: number) => { fontScale = value; };
// `floor`: the smallest value a key may scale down to (the OS text setting still applies on top).
const scaled = <T extends Record<string, number>>(base: T, floor: Partial<Record<keyof T, number>> = {}): T =>
  Object.defineProperties({} as T, Object.fromEntries(Object.entries(base).map(([key, value]) => [key, { enumerable: true, get: () => Math.max(floor[key as keyof T] ?? 0, Math.round(value * fontScale)) }])));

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
}, { small: 14 }); // Labels, hints and errors stay readable at the Small text size (accessibility review 11-12).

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
}, { small: 19 });

// Headings 700, labels and buttons 600, body 400; 800 is kept for hero numbers.
export const weight = { hero: '800', bold: '700', semibold: '600', medium: '500', regular: '400' } as const;

// Money lines up in columns and doesn't jiggle as digits change.
export const tabularNums: { fontVariant: 'tabular-nums'[] } = { fontVariant: ['tabular-nums'] };

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 10, md: 14, lg: 20, sheet: 24, pill: 999 } as const;

// Soft elevation (shadow tinted toward ink, not pure black). Android
// uses `elevation`; dark mode relies on a hairline border instead (shadows
// barely show on dark surfaces), see `surfaceStyle`.
export function shadow(level: 1 | 2 | 3) {
  const [height, blur, opacity, elevation] = ({ 1: [1, 3, 0.08, 1], 2: [3, 10, 0.1, 3], 3: [8, 24, 0.14, 8] } as const)[level];
  return { shadowColor: '#0F1A4A', shadowOffset: { width: 0, height }, shadowRadius: blur, shadowOpacity: opacity, elevation };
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
