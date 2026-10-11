import { useLanguage, restoreLanguage } from '../i18n';
import React, { createContext, useContext, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { dark, light, type Palette } from './tokens';
import { readThemeChoice, writeThemeChoice, type ThemeChoice } from './preference';

export * from './tokens';
export type { ThemeChoice } from './preference';

const Ctx = createContext<Palette>(light);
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
  const system = useColorScheme();
  const mode = scheme ?? (choice === 'system' ? system : choice);
  return <ChoiceCtx.Provider value={{ choice, setChoice }}><Ctx.Provider value={mode === 'dark' ? dark : light}>{children}</Ctx.Provider></ChoiceCtx.Provider>;
}

export const useTheme = () => { useLanguage(); return useContext(Ctx); };
export const useThemeChoice = () => useContext(ChoiceCtx);
