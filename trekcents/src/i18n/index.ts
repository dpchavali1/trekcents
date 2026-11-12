import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import { useSyncExternalStore } from 'react';
import { applyLanguage, currentLanguage, languageVersion, pickLanguage, subscribe, type Language } from './core';
export { tr, message, rememberMessage, errorMessage, locale, currentLanguage, type Language } from './core';
const STORAGE_KEY = 'trekcents.language.v1';
let writes = Promise.resolve();
export function useLanguage() { return useSyncExternalStore(subscribe, currentLanguage, currentLanguage); }
function deviceLanguages(): string[] {
  try { return getLocales().map((l) => l.languageCode ?? l.languageTag); } catch { return []; }
}
// The saved choice wins; with none, a Hindi or Telugu phone starts in that language. Detection is not saved,
// so changing the phone's language before choosing one in the app still follows the phone.
export async function restoreLanguage() {
  const version = languageVersion();
  const stored = await AsyncStorage.getItem(STORAGE_KEY);
  if (version !== languageVersion()) return; // the user picked a language while storage was being read
  const next = pickLanguage(stored, deviceLanguages());
  if (next !== currentLanguage()) applyLanguage(next);
}
export function setLanguage(next: Language): Promise<void> {
  applyLanguage(next);
  writes = writes.catch(() => undefined).then(() => AsyncStorage.setItem(STORAGE_KEY, next));
  return writes;
}
