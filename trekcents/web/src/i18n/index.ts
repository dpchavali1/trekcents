import { useSyncExternalStore } from 'react';
import { applyLanguage, currentLanguage, languageVersion, subscribe, tr, type Language } from '@shared/i18n/core';
import webResources from './webResources.json';

export type { Language };
export const LANGUAGES: readonly { code: Language; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'te', label: 'తెలుగు' },
];
const KEY = 'trekcents.lang';
const table = webResources as Record<string, { hi: string; te: string }>;

/** Web-only strings first, then the shared mobile table; unknown keys render as `[lang: key]` so gaps are visible. */
export function t(key: string, params: readonly unknown[] = []): string {
  const lang = currentLanguage();
  const own = table[key];
  if (!own) return tr(key, params);
  const template = lang === 'en' ? key : own[lang];
  return template.replace(/\{(\d+)\}/g, (_, i) => String(params[Number(i)] ?? ''));
}

/** Group roles print translated everywhere; an unknown role from a newer server prints as it came. */
export const roleLabel = (role: string): string => (role === 'owner' || role === 'editor' || role === 'viewer' ? t(role) : role);

export function setLanguage(lang: Language) {
  applyLanguage(lang);
  document.documentElement.lang = lang;
  try { localStorage.setItem(KEY, lang); } catch { /* storage unavailable */ }
}

export function initLanguage() {
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage unavailable */ }
  const fromBrowser = navigator.language?.slice(0, 2);
  const pick = [saved, fromBrowser].find((c): c is Language => c === 'en' || c === 'hi' || c === 'te') ?? 'en';
  setLanguage(pick);
}

/** Re-renders on language change; returns the active language. */
export function useLanguage(): Language {
  useSyncExternalStore(subscribe, languageVersion);
  return currentLanguage();
}
