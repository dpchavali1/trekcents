import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { MONISPLIT_COPY } from '../../src/brand';
import native from '../../src/i18n/resources.json';
import web from '../../web/src/i18n/webResources.json';

// Design review 2026-11-11 (brand M3/M5): MONISPLIT_COPY is the only source of the taglines. Code renders them with
// tr(MONISPLIT_COPY.x) / t(MONISPLIT_COPY.x); static files that cannot import it must carry the exact text.
const root = join(__dirname, '../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
type Table = Record<string, { hi?: string; te?: string }>;

test('every tagline has Hindi and Telugu text where it is rendered', () => {
  const both = { ...(web as Table), ...(native as Table) };
  for (const line of Object.values(MONISPLIT_COPY)) {
    expect(both[line]?.hi).toBeTruthy();
    expect(both[line]?.te).toBeTruthy();
  }
  // The phone shows the promise (sign-in, empty Home, share message).
  expect((native as Table)[MONISPLIT_COPY.promise]?.hi).toBeTruthy();
});

test('static web files repeat the taglines exactly', () => {
  const html = read('web/index.html');
  expect(html).toContain(`<title>MoniSplit: ${MONISPLIT_COPY.hero}</title>`);
  expect(html).toContain(`<meta property="og:title" content="MoniSplit: ${MONISPLIT_COPY.hero}" />`);
  expect(html).toContain(`<meta name="description" content="${MONISPLIT_COPY.promise} `);
  expect(html).toContain(`"description":"${MONISPLIT_COPY.promise} `);
  const manifest = JSON.parse(read('web/public/manifest.webmanifest'));
  expect(manifest.description).toBe(`${MONISPLIT_COPY.promise} ${MONISPLIT_COPY.payoff}`);
});

test('no hand-typed tagline or near-miss variant outside src/brand.ts', () => {
  // Distinctive fragments of each line, matched without regard to case or punctuation.
  const fragments = [/without the work/i, /stop entering expenses/i, /settle clearly/i];
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(join(root, dir))) {
      const rel = `${dir}/${name}`;
      if (statSync(join(root, rel)).isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(name)) files.push(rel);
    }
  };
  walk('src');
  walk('web/src');
  const offenders = files
    .filter(f => f !== 'src/brand.ts')
    .filter(f => fragments.some(re => re.test(read(f))));
  expect(offenders).toEqual([]);
});
