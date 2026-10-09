import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';
import { applyLanguage, currentLanguage, languageVersion, subscribe, type Language } from './core';
export { tr, message, rememberMessage, errorMessage, locale, currentLanguage, type Language } from './core';
const STORAGE_KEY = 'trekcents.language.v1';
let writes = Promise.resolve();
export function useLanguage() { return useSyncExternalStore(subscribe, currentLanguage, currentLanguage); }
export async function restoreLanguage() {
  const version = languageVersion();
  const stored = await AsyncStorage.getItem(STORAGE_KEY);
  if (version === languageVersion() && (stored === 'en' || stored === 'hi' || stored === 'te')) applyLanguage(stored);
}
export function setLanguage(next: Language): Promise<void> {
  applyLanguage(next);
  writes = writes.catch(() => undefined).then(() => AsyncStorage.setItem(STORAGE_KEY, next));
  return writes;
}
