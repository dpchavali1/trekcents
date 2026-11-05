// Review finding 16: the web shipped every translation (shared app table + web table, both languages, ~520 kB) in a
// chunk preloaded at startup, even for English. Here the shared table imported by src/i18n/core.ts becomes empty in
// the web build, and `virtual:i18n/<lang>` serves one language's strings from both tables as its own lazy chunk
// (web/src/i18n/index.ts loads it before applying that language). The app keeps importing the full table.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

type Table = Record<string, { hi: string; te: string }>;
export const SHARED_RESOURCES = fileURLToPath(new URL('../../src/i18n/resources.json', import.meta.url));
export const WEB_RESOURCES = fileURLToPath(new URL('../src/i18n/webResources.json', import.meta.url));
const PREFIX = 'virtual:i18n/';
const LANGS = ['hi', 'te'] as const;

const pick = (file: string, lang: (typeof LANGS)[number]) =>
  Object.fromEntries(Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Table).map(([k, v]) => [k, v[lang]]));

/** The strings of one language: `shared` for core's tr(), `web` for the web-only t() table. */
export function languageModule(lang: (typeof LANGS)[number]): string {
  return `export default ${JSON.stringify({ shared: pick(SHARED_RESOURCES, lang), web: pick(WEB_RESOURCES, lang) })};`;
}

export const i18nChunks = (): Plugin => ({
  name: 'trekcents-i18n-chunks',
  enforce: 'pre',
  resolveId: (id) => (LANGS.some((l) => id === PREFIX + l) ? `\0${id}` : null),
  load(id) {
    // Still valid JSON, so Vite's JSON plugin turns it into an empty default export.
    if (id.split('?')[0] === SHARED_RESOURCES) return '{}';
    const lang = LANGS.find((l) => id === `\0${PREFIX}${l}`);
    if (!lang) return null;
    this.addWatchFile(SHARED_RESOURCES);
    this.addWatchFile(WEB_RESOURCES);
    return languageModule(lang);
  },
});
