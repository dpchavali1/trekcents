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
