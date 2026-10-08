import React, { createContext, useContext } from 'react';
import { useColorScheme } from 'react-native';

export const light = {
  dark: false,
  bg: '#f3f4f8', surface: '#ffffff', surface2: '#eceef5',
  ink: '#15162b', ink2: '#4a4c68', ink3: '#656886', line: '#dfe1ec',
  accent: '#b85400', accentInk: '#ffffff', accentSoft: '#fbeedf',
  violet: '#4a3aa7', violetSoft: '#e9e6f8',
  good: '#0b6b0b', goodBg: '#e3f4e3', bad: '#a8221b', badBg: '#fbe7e5',
  cat: { food: '#2a78d6', travel: '#eb6834', stay: '#1baf7a', pooja: '#eda100', shop: '#e87ba4', med: '#008300', other: '#898781' },
};

export const dark = {
  dark: true,
  bg: '#101119', surface: '#181a25', surface2: '#222536',
  ink: '#f2f2fa', ink2: '#b9bbd3', ink3: '#9194b0', line: '#2a2d42',
  accent: '#f2a24b', accentInk: '#1a1100', accentSoft: '#2c2013',
  violet: '#9085e9', violetSoft: '#25234a',
  good: '#5fd67a', goodBg: '#14301b', bad: '#ff9189', badBg: '#3a1b19',
  cat: { food: '#3987e5', travel: '#d95926', stay: '#199e70', pooja: '#c98500', shop: '#d55181', med: '#008300', other: '#898781' },
};

const Ctx = createContext(light);

export function ThemeProvider({ children }) {
  const scheme = useColorScheme();
  return <Ctx.Provider value={scheme === 'dark' ? dark : light}>{children}</Ctx.Provider>;
}

export const useT = () => useContext(Ctx);
