import { cloudErrorMessage } from '../data/session';
import { isCommandErrorCode } from '../domain/commandErrors';
import resources from './resources.json';
export type Language = 'en' | 'hi' | 'te';
let language: Language = 'en';
let selectionVersion = 0;
const listeners = new Set<() => void>();
export const locale = () => ({ en: 'en-IN', hi: 'hi-IN', te: 'te-IN' })[language];
export const currentLanguage = () => language;
export const languageVersion = () => selectionVersion;
export const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export function applyLanguage(next: Language) { selectionVersion++; language = next; listeners.forEach(fn => fn()); }
export const isLanguage = (code: unknown): code is Language => code === 'en' || code === 'hi' || code === 'te';
/** Start-up language: a saved choice always wins; otherwise the first device/browser language the app supports,
 *  in the device's own order ("te-IN" → te, "en-GB" → en); otherwise English. */
export function pickLanguage(saved: string | null | undefined, deviceLanguages: readonly (string | null | undefined)[]): Language {
  if (isLanguage(saved)) return saved;
  for (const tag of deviceLanguages) {
    const code = tag?.toLowerCase().split(/[-_]/)[0];
    if (isLanguage(code)) return code;
  }
  return 'en';
}
// Only authored messages enter this lookup. Interpolated user text is never
// looked up, even if a person is named "Other" or "Cancel".
export type Message = { kind: 'message'; key: string; params: readonly unknown[] };
export const message = (key: string, params: readonly unknown[] = []): Message => ({ kind: 'message', key, params });
// One table per language. The app has both from resources.json at import; the web build empties that import
// (web/build/i18nChunks.ts) and adds a language's strings on demand before switching to it.
// Null-prototype, so a message like "toString" is never mistaken for a translation.
const tables: { hi: Record<string, string | undefined>; te: Record<string, string | undefined> } = { hi: Object.create(null), te: Object.create(null) };
const reverse = new Map<string, string>();
export function addTranslations(lang: 'hi' | 'te', strings: Record<string, string>) {
  Object.assign(tables[lang], strings);
  for (const [key, value] of Object.entries(strings)) reverse.set(value, key);
}
for (const lang of ['hi', 'te'] as const) addTranslations(lang, Object.fromEntries(Object.entries(resources as Record<string, { hi: string; te: string }>).map(([key, value]) => [key, value[lang]])));
// Only event-created banners are retained, not every rendered expense row.
const banners = new Map<string, Message>();
const isMessage = (value: unknown): value is Message => !!value && typeof value === 'object' && 'kind' in value && value.kind === 'message';
export function tr(input: string | Message, params: readonly unknown[] = []): string {
  const descriptor = typeof input === 'string' ? banners.get(input) : input;
  const key = descriptor?.key ?? (typeof input === 'string' ? reverse.get(input) ?? input : input.key);
  const values = descriptor?.params ?? params;
  const template = language === 'en' ? key : tables[language][key];
  if (template === undefined) return `[${language}: ${key}]`;
  return template.replace(/\{(\d+)\}/g, (_, index) => {
    const value = values[Number(index)];
    return isMessage(value) ? tr(value) : String(value ?? '');
  });
}
export function rememberMessage(key: string, params: readonly unknown[] = []): string {
  const descriptor = message(key, params);
  const value = tr(descriptor);
  if (banners.size >= 2000) banners.delete(banners.keys().next().value!);
  banners.set(value, descriptor);
  return value;
}
export function errorMessage(value: string): string {
  if (isCommandErrorCode(value)) return tr(cloudErrorMessage(value));
  if (value === 'PERMISSION_DENIED') return tr(cloudErrorMessage('ACCESS_DENIED'));
  // Every key has both languages, so the hi table also tells which English strings are authored messages.
  if (value in tables.hi || reverse.has(value) || banners.has(value)) return tr(value);
  return language === 'en' ? value : tr('Something went wrong. Please try again.');
}
