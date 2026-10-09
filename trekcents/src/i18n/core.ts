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
// Only authored messages enter this lookup. Interpolated user text is never
// looked up, even if a person is named "Other" or "Cancel".
export type Message = { kind: 'message'; key: string; params: readonly unknown[] };
export const message = (key: string, params: readonly unknown[] = []): Message => ({ kind: 'message', key, params });
const table = resources as Record<string, { hi: string; te: string }>;
const reverse = new Map(Object.entries(table).flatMap(([key, value]) => [[value.hi, key], [value.te, key]] as [string, string][]));
// Only event-created banners are retained, not every rendered expense row.
const banners = new Map<string, Message>();
const isMessage = (value: unknown): value is Message => !!value && typeof value === 'object' && 'kind' in value && value.kind === 'message';
export function tr(input: string | Message, params: readonly unknown[] = []): string {
  const descriptor = typeof input === 'string' ? banners.get(input) : input;
  const key = descriptor?.key ?? (typeof input === 'string' ? reverse.get(input) ?? input : input.key);
  const values = descriptor?.params ?? params;
  const template = language === 'en' ? key : table[key]?.[language];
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
  if (value in resources || reverse.has(value) || banners.has(value)) return tr(value);
  return language === 'en' ? value : tr('Something went wrong. Please try again.');
}
