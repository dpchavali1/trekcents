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

// Text size steps offered in Settings; 1 is the designed size.
export const FONT_SCALES = [0.85, 1, 1.15, 1.3, 1.5] as const;
const FONT_KEY = 'monisplit.fontScale.v1';

export async function readFontScale(): Promise<number> {
  const value = Number(await AsyncStorage.getItem(FONT_KEY));
  return (FONT_SCALES as readonly number[]).includes(value) ? value : 1;
}

export async function writeFontScale(scale: number): Promise<void> {
  if (scale === 1) await AsyncStorage.removeItem(FONT_KEY);
  else await AsyncStorage.setItem(FONT_KEY, String(scale));
}
