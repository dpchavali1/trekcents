import { useLanguage, restoreLanguage } from '../i18n';
import React, { createContext, useContext, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { dark, light, type Palette } from './tokens';

export * from './tokens';

const Ctx = createContext<Palette>(light);

// Follows the phone's light/dark setting (spec 2.5 "automatic").
export function ThemeProvider({ children, scheme }: { children: ReactNode; scheme?: 'light' | 'dark' }) {
  React.useEffect(() => { void restoreLanguage().catch(() => undefined); }, []);
  const system = useColorScheme();
  const mode = scheme ?? system;
  return <Ctx.Provider value={mode === 'dark' ? dark : light}>{children}</Ctx.Provider>;
}

export const useTheme = () => { useLanguage(); return useContext(Ctx); };
