// OCR accuracy corpus (plan item 1.1): replays stored recognized lines through the scan text path and checks
// the parser against the expected fields. `CORPUS_REPORT=1` prints the per-engine scorecard;
// `OCR_CORPUS_MANIFEST=/abs/path.json` adds a private manifest of consented reads (kept outside the repo).
import fs from 'fs';
import publicManifest from './manifest.json';
import {
  ENGINES, expectedFields, fieldMatches, formatScorecard, percentile, replay, scoreCorpus, validateManifest,
  type CorpusCase, type CorpusManifest, type Engine, type Field,
} from './harness';

const pub = publicManifest as CorpusManifest;
const privatePath = process.env.OCR_CORPUS_MANIFEST;
const priv: CorpusManifest | null = privatePath ? (JSON.parse(fs.readFileSync(privatePath, 'utf8')) as CorpusManifest) : null;
const all: CorpusCase[] = [...pub.cases, ...(priv?.cases ?? [])];

// One row per (case, engine) read.
const reads = all.flatMap((c) => ENGINES.filter((e) => c.reads[e]).map((e) => [`${c.id} [${e}]`, c, e] as const));

describe('corpus manifest', () => {
  it('the public manifest is valid and holds only synthetic cases', () => {
    expect(validateManifest(pub, true)).toEqual([]);
  });
  (priv ? it : it.skip)('the private manifest is valid', () => {
    expect(validateManifest(priv!, false)).toEqual([]);
  });
  it('ids are unique across public and private manifests', () => {
    const ids = all.map((c) => c.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });
});

describe('recognized-lines replay', () => {
  it.each(reads)('%s', (_name, c, engine: Engine) => {
    const r = replay(c, c.reads[engine]!);
    const gaps = new Set<Field>(c.gaps?.[engine] ?? []);
    const wrong = expectedFields(c).filter((f) => !gaps.has(f) && !fieldMatches(c, f, r));
    // A gap that now matches has been fixed: drop it from `gaps` so it stays fixed.
    const fixed = [...gaps].filter((f) => fieldMatches(c, f, r));
    expect({ wrong: wrong.map((f) => ({ field: f, expected: c.expected[f] ?? null, actual: r.actual[f] })), fixed }).toEqual({ wrong: [], fixed: [] });
  });
});

describe('scorecard', () => {
  it('scores each engine and field from the replayed reads', () => {
    const card = scoreCorpus(pub.cases);
    const s = card.synthetic!;
    expect(s.cases).toBe(pub.cases.filter((c) => c.reads.synthetic).length);
    const gapCount = (f: Field) => pub.cases.filter((c) => c.gaps?.synthetic?.includes(f)).length;
    // With no gap entries wrong-but-allowed, every miss is a recorded gap.
    expect(s.fields.amountText!.n - s.fields.amountText!.ok).toBe(gapCount('amountText'));
    expect(s.fields.currencyCode!.n - s.fields.currencyCode!.ok).toBe(gapCount('currencyCode'));
    if (process.env.CORPUS_REPORT) process.stdout.write(`\nOCR corpus scorecard\n${formatScorecard(scoreCorpus(all))}\n`);
  });
  it('p95 uses the nearest rank', () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([5], 95)).toBe(5);
    expect(percentile(Array.from({ length: 20 }, (_, i) => i + 1), 95)).toBe(19);
    expect(percentile(Array.from({ length: 100 }, (_, i) => i + 1), 95)).toBe(95);
  });
});

describe('item scoring', () => {
  const restaurant = pub.cases.find((c) => c.id === 'us-restaurant-items')!;
  const read = restaurant.reads.synthetic!;
  it('a null items expectation still runs the item reader, so false positives fail', () => {
    const c: CorpusCase = { ...restaurant, expected: { ...restaurant.expected, items: null } };
    expect(fieldMatches(c, 'items', replay(c, read))).toBe(false);
    const plain: CorpusCase = { id: 'p', source: 'synthetic', reads: { synthetic: { lines: ['Paid $5.00 at Cafe'] } }, expected: { currencyCode: 'USD', items: null } };
    expect(fieldMatches(plain, 'items', replay(plain, plain.reads.synthetic!))).toBe(true);
  });
  it('item key order in the manifest does not matter', () => {
    const items = restaurant.expected.items!.map(({ name, quantity, amountMinor }) => ({ amountMinor, name, quantity }));
    const c: CorpusCase = { ...restaurant, expected: { ...restaurant.expected, items } };
    expect(fieldMatches(c, 'items', replay(c, read))).toBe(true);
  });
});

describe('validateManifest', () => {
  const ok: CorpusCase = { id: 'a', source: 'synthetic', reads: { synthetic: { lines: ['Total $1.00'] } }, expected: { amountText: '1.00' } };
  const v = (cases: CorpusCase[], isPublic = true) => validateManifest({ version: 1, cases }, isPublic);
  it('accepts a minimal case', () => expect(v([ok])).toEqual([]));
  it('rejects consented cases and image refs in the public manifest', () => {
    expect(v([{ ...ok, source: 'consented', image: { ref: 'bucket/r1.jpg' } }])).toHaveLength(2);
    expect(v([{ ...ok, source: 'consented', image: { ref: 'bucket/r1.jpg' } }], false)).toEqual([]);
  });
  it('rejects image refs that point into the repo', () => {
    expect(v([{ ...ok, source: 'consented', image: { ref: 'tests/share/x.jpg' } }], false)).toHaveLength(1);
  });
  it('rejects duplicate ids, unknown engines, reads with both or neither shape, and stray gaps', () => {
    expect(v([ok, ok])).toHaveLength(1);
    expect(v([{ ...ok, reads: { ocrx: { lines: [] } } as CorpusCase['reads'] }])).toHaveLength(1);
    expect(v([{ ...ok, reads: { synthetic: {} } }])).toHaveLength(1);
    expect(v([{ ...ok, reads: { synthetic: { lines: [], layout: [] } } }])).toHaveLength(1);
    expect(v([{ ...ok, gaps: { mlkit: ['amountText'], synthetic: ['merchant'] } }])).toHaveLength(2);
    expect(v([{ ...ok, expected: {} }])).toHaveLength(1);
  });
});
