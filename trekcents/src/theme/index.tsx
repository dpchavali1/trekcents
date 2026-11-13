import { useLanguage, restoreLanguage } from '../i18n';
import React, { createContext, useContext, type ReactNode } from 'react';
import { useColorScheme, useWindowDimensions } from 'react-native';
import { dark, light, setFontScale, type Palette } from './tokens';
import { DEFAULT_FONT_SCALE, effectiveFontScale, readFontScale, readThemeChoice, writeFontScale, writeThemeChoice, type ThemeChoice } from './preference';

export * from './tokens';
export type { ThemeChoice } from './preference';
export { DEFAULT_FONT_SCALE, effectiveFontScale, FONT_SCALES } from './preference';

const Ctx = createContext<Palette>(light);
// `scale`: the size chosen in Settings; `effective`: what is applied (see effectiveFontScale).
// `cap`: the `maxFontSizeMultiplier` for the phone's own text size, so the app size times the phone size never passes
// MAX_TEXT_SCALE (a 150% app size on a 200% phone would be 3x and overflow every row; a11y #6).
export const MAX_TEXT_SCALE = 2.5;
export const textCap = (effective: number) => Math.max(1, MAX_TEXT_SCALE / effective);
const FontCtx = createContext<{ scale: number; effective: number; cap: number; setScale: (value: number) => Promise<void> }>({ scale: 1, effective: 1, cap: MAX_TEXT_SCALE, setScale: async () => undefined });
const ChoiceCtx = createContext<{ choice: ThemeChoice; setChoice: (value: ThemeChoice) => Promise<void> }>({ choice: 'system', setChoice: async () => undefined });

// Follows the phone's light/dark setting (spec 2.5 "automatic").
export function ThemeProvider({ children, scheme }: { children: ReactNode; scheme?: 'light' | 'dark' }) {
  React.useEffect(() => { void restoreLanguage().catch(() => undefined); }, []);
  const [choice, setChoiceState] = React.useState<ThemeChoice>('system');
  React.useEffect(() => {
    let active = true;
    void readThemeChoice().then((stored) => { if (active) setChoiceState(stored); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const setChoice = React.useCallback(async (value: ThemeChoice) => {
    await writeThemeChoice(value);
    setChoiceState(value);
  }, []);
  // Start at the default so a phone without a stored choice doesn't flash the larger size first.
  const [scale, setScaleState] = React.useState(DEFAULT_FONT_SCALE);
  const { fontScale: osFontScale } = useWindowDimensions();
  const effective = effectiveFontScale(scale, osFontScale);
  setFontScale(effective);
  React.useEffect(() => {
    let active = true;
    void readFontScale().then((stored) => { if (active) setScaleState(stored); }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const setScale = React.useCallback(async (value: number) => {
    await writeFontScale(value);
    setScaleState(value);
  }, []);
  const system = useColorScheme();
  const mode = scheme ?? (choice === 'system' ? system : choice);
  const fontValue = React.useMemo(() => ({ scale, effective, cap: textCap(effective), setScale }), [scale, effective, setScale]);
  return <ChoiceCtx.Provider value={{ choice, setChoice }}><FontCtx.Provider value={fontValue}><Ctx.Provider value={mode === 'dark' ? dark : light}>{children}</Ctx.Provider></FontCtx.Provider></ChoiceCtx.Provider>;
}

export const useTheme = () => { useLanguage(); useContext(FontCtx); return useContext(Ctx); };
export const useFontScale = () => useContext(FontCtx);
export const useThemeChoice = () => useContext(ChoiceCtx);
