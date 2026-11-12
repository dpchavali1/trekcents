import { useSyncExternalStore } from 'react';
import { addTranslations, applyLanguage, currentLanguage, isLanguage, languageVersion, pickLanguage, subscribe, tr, type Language } from '@shared/i18n/core';

export type { Language };
export const LANGUAGES: readonly { code: Language; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'te', label: 'తెలుగు' },
];
const KEY = 'trekcents.lang';
// Filled per language by loadLanguage; English needs no table (the key is the text).
const tables: Partial<Record<Language, Record<string, string | undefined>>> = {};

/** Web-only strings first, then the shared mobile table; unknown keys render as `[lang: key]` so gaps are visible. */
export function t(key: string, params: readonly unknown[] = []): string {
  const lang = currentLanguage();
  // English needs no table: tr() renders the key itself, as the web table would.
  const template = lang === 'en' ? undefined : tables[lang]?.[key];
  if (template === undefined) return tr(key, params);
  return template.replace(/\{(\d+)\}/g, (_, i) => String(params[Number(i)] ?? ''));
}

/** Group roles print translated everywhere; an unknown role from a newer server prints as it came. */
export const roleLabel = (role: string): string => (role === 'owner' || role === 'editor' || role === 'viewer' ? t(role) : role);

// Each language's strings are a separate chunk (web/build/i18nChunks.ts), fetched the first time it is chosen.
const loading = new Map<Language, Promise<void>>();
export function loadLanguage(lang: Language): Promise<void> {
  if (lang === 'en' || tables[lang]) return Promise.resolve();
  let pending = loading.get(lang);
  if (!pending) {
    pending = (lang === 'hi' ? import('virtual:i18n/hi') : import('virtual:i18n/te'))
      .then(({ default: strings }) => {
        addTranslations(lang, strings.shared);
        tables[lang] = strings.web;
      })
      .finally(() => loading.delete(lang)); // a failed fetch can be retried
    loading.set(lang, pending);
  }
  return pending;
}

function apply(lang: Language, save: boolean) {
  applyLanguage(lang);
  document.documentElement.lang = lang;
  if (save) try { localStorage.setItem(KEY, lang); } catch { /* storage unavailable */ }
}

let wanted: Language | null = null;
/** Switches once the language's strings are in, so nothing renders as `[hi: key]`; synchronous when already loaded.
 *  Rejects (keeping the current language) when the strings can't be fetched. */
export function setLanguage(lang: Language): Promise<void> {
  wanted = lang;
  if (lang === 'en' || tables[lang]) {
    apply(lang, true);
    return Promise.resolve();
  }
  return loadLanguage(lang).then(() => { if (wanted === lang) apply(lang, true); });
}

/** Before the first render. Never rejects: if the saved language can't load, this visit is in English. */
export function initLanguage(): Promise<void> {
  let saved: string | null = null;
  try { saved = localStorage.getItem(KEY); } catch { /* storage unavailable */ }
  // A saved choice wins; otherwise the browser's language list, in order. A detected language is not saved,
  // so it keeps following the browser until the visitor picks one.
  const browser = navigator.languages?.length ? navigator.languages : [navigator.language];
  const pick = pickLanguage(saved, browser);
  wanted = pick;
  return loadLanguage(pick)
    .then(() => { if (wanted === pick) apply(pick, isLanguage(saved)); })
    .catch(() => apply('en', false));
}

/** Re-renders on language change; returns the active language. */
export function useLanguage(): Language {
  useSyncExternalStore(subscribe, languageVersion, languageVersion);
  return currentLanguage();
}
