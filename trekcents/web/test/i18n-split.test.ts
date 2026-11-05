// @vitest-environment node
// Review finding 16: translations are not part of startup. The entry and everything it imports statically carry no
// Hindi/Telugu table; each language is its own lazy chunk, holding only that language.
import { fileURLToPath } from 'node:url';
import { build, type Rollup } from 'vite';
import { describe, expect, it } from 'vitest';
import shared from '../../src/i18n/resources.json';
import web from '../src/i18n/webResources.json';

const root = fileURLToPath(new URL('..', import.meta.url));
const sample = (table: Record<string, { hi: string; te: string }>, lang: 'hi' | 'te', n = 40) =>
  // Strings the minifier emits verbatim (no quotes or escapes to re-encode).
  Object.values(table).map((v) => v[lang]).filter((s) => !/["'`\\\n$]/.test(s)).slice(0, n);

describe('web translation chunks', () => {
  it('keeps both translation tables out of the startup chunks and splits them by language', async () => {
    const out = (await build({ root, configFile: `${root}/vite.config.ts`, logLevel: 'silent', build: { write: false } })) as Rollup.RollupOutput;
    const chunks = new Map(out.output.filter((o): o is Rollup.OutputChunk => o.type === 'chunk').map((c) => [c.fileName, c]));
    const entry = [...chunks.values()].find((c) => c.isEntry && c.facadeModuleId?.endsWith('index.html'))!;
    const startup = new Set<string>();
    const visit = (name: string) => { if (startup.has(name)) return; startup.add(name); chunks.get(name)?.imports.forEach(visit); };
    visit(entry.fileName);
    const startupCode = [...startup].map((n) => chunks.get(n)?.code ?? '').join('\n');
    for (const s of [...sample(shared, 'hi'), ...sample(shared, 'te'), ...sample(web, 'hi'), ...sample(web, 'te')]) expect(startupCode).not.toContain(s);

    const lazy = (lang: string) => [...chunks.values()].find((c) => c.facadeModuleId === `\0virtual:i18n/${lang}`)!;
    for (const [lang, other] of [['hi', 'te'], ['te', 'hi']] as const) {
      const chunk = lazy(lang);
      expect(startup.has(chunk.fileName)).toBe(false);
      for (const s of [...sample(shared, lang), ...sample(web, lang)]) expect(chunk.code).toContain(s);
      expect(chunk.code).not.toContain(sample(shared, other, 1)[0]);
    }
  }, 120_000);
});
