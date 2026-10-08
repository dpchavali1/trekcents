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
  ['accentInk', 'accent'], ['accent', 'surface'], ['accent', 'bg'], ['ink', 'accentSoft'],
  ['violetInk', 'violet'], ['violet', 'surface'], ['violet', 'violetSoft'],
  ['good', 'goodBg'], ['warn', 'warnBg'], ['bad', 'badBg'], ['bad', 'surface'], ['badInk', 'bad'],
];

export const type = {
  // Spec 2.5: body ~17–18, form ~18, headings 24–32. All scale with the OS setting.
  title: 30,
  heading: 24,
  subheading: 19,
  body: 17,
  input: 18,
  small: 15,
} as const;

// Spec 2.5: ≥44 dp hit targets; 48 suits Android.
export const TOUCH = 48;
export const RADIUS = 14;
export const GUTTER = 16;
