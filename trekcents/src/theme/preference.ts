import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemeChoice = 'system' | 'light' | 'dark';
const KEY = 'monisplit.theme.v1';

export async function readThemeChoice(): Promise<ThemeChoice> {
  const value = await AsyncStorage.getItem(KEY);
  return value === 'light' || value === 'dark' ? value : 'system';
}

export async function writeThemeChoice(choice: ThemeChoice): Promise<void> {
  if (choice === 'system') await AsyncStorage.removeItem(KEY);
  else await AsyncStorage.setItem(KEY, choice);
}

// Text size steps offered in Settings; 1 is the designed size. The OS text setting still applies on top.
export const FONT_SCALES = [0.85, 1, 1.15, 1.3, 1.5] as const;
/** Used until the person picks a size (owner decision 2026-11-12: the smaller size reads better as the default). */
export const DEFAULT_FONT_SCALE = 0.85;
const FONT_KEY = 'monisplit.fontScale.v1';

/**
 * The app scale actually applied, given the chosen one and the phone's own text size (RN multiplies the two).
 * Someone who enlarged their phone's text needs it, so a chosen size below 1 is not applied on top of it (owner
 * decision 2026-11-12); a chosen larger size still is.
 */
export function effectiveFontScale(chosen: number, osFontScale: number): number {
  return osFontScale > 1.001 ? Math.max(chosen, 1) : chosen;
}

export async function readFontScale(): Promise<number> {
  const value = Number(await AsyncStorage.getItem(FONT_KEY));
  return (FONT_SCALES as readonly number[]).includes(value) ? value : DEFAULT_FONT_SCALE;
}

// Every explicit choice is stored, including 1, so a person who picked the designed size keeps it; removing the key
// means "default".
export async function writeFontScale(scale: number): Promise<void> {
  if (scale === DEFAULT_FONT_SCALE) await AsyncStorage.removeItem(FONT_KEY);
  else await AsyncStorage.setItem(FONT_KEY, String(scale));
}
