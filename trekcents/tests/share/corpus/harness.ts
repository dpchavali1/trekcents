// Recognized-lines harness for the OCR accuracy corpus (plan item 1.1). Each case stores what an engine
// recognized (lines, or positioned lines) and what the receipt really says. Replaying the stored reads through
// the same text path as a real scan scores the parser on its own, separately from recognition quality: a miss
// here is a parser miss on those exact lines. See README.md in this folder for the format.
import { parseSharedText } from '../../../src/share/parser';
import { repairOcrText, type RecognizedLine } from '../../../src/share/ocr';
import { mergeLayoutRows, parseReceiptItems } from '../../../src/share/receiptItems';
import { MAX_SEGMENT_TEXT } from '../../../src/share/segment';

export const ENGINES = ['synthetic', 'mlkit', 'vision', 'tesseract'] as const;
export type Engine = (typeof ENGINES)[number];
export const FIELDS = ['amountText', 'currencyCode', 'merchant', 'transactionDate', 'items'] as const;
export type Field = (typeof FIELDS)[number];

export interface CorpusItem { name: string; quantity: number; amountMinor: number }

export interface CorpusRead {
  /** Lines in the order the engine returned them (`recognizeLines`). */
  lines?: string[];
  /** Positioned lines (`recognizeLayout`); replayed through `mergeLayoutRows`, like the itemize path. */
  layout?: RecognizedLine[];
  /** Whole-job time on the device, for the latency report; not scored. */
  durationMs?: number;
  /** Device / OS / engine version the read came from, e.g. "SM-S948U1 Android 16". */
  device?: string;
}

export interface CorpusCase {
  id: string;
  /** `synthetic` texts may live in the public repo; `consented` real receipts only in a private manifest. */
  source: 'synthetic' | 'consented';
  origin?: string;
  tags?: string[];
  /** Why an expectation is what it is, when that is not obvious. */
  note?: string;
  /** Private manifests only: where the image lives outside the repo, plus its hash. Never a repo path. */
  image?: { ref: string; sha256?: string };
  /** Epoch ms the receipt was captured; dates without a year resolve against it. Default: CORPUS_NOW. */
  capturedAt?: number;
  reads: Partial<Record<Engine, CorpusRead>>;
  /** `null` means the parser must not read that field (for example a bill with no total). */
  expected: {
    amountText?: string | null;
    currencyCode?: string | null;
    merchant?: string | null;
    transactionDate?: string | null;
    items?: CorpusItem[] | null;
  };
  /** Fields the parser is known to get wrong for this case. The test fails once one starts matching. */
  gaps?: Partial<Record<Engine, Field[]>>;
}

export interface CorpusManifest { version: 1; cases: CorpusCase[] }

export const CORPUS_NOW = Date.UTC(2026, 10, 1, 12);

export interface Replayed {
  text: string;
  actual: { amountText: string | null; currencyCode: string | null; merchant: string | null; transactionDate: string | null; items: CorpusItem[] | null };
}

const itemOf = ({ name, quantity, amountMinor }: CorpusItem): CorpusItem => ({ name, quantity, amountMinor });

/** The scan text path: rows (layout reads only), join, `repairOcrText`, cap, then the parser and item reader. */
export function replay(c: CorpusCase, read: CorpusRead): Replayed {
  const lines = read.layout ? mergeLayoutRows(read.layout) : (read.lines ?? []);
  const text = repairOcrText(lines.join('\n')).slice(0, MAX_SEGMENT_TEXT).trim();
  const p = parseSharedText(text, c.id, c.capturedAt ?? CORPUS_NOW, { sourceKind: 'IMAGE' });
  const currency = p.currencyCode ?? c.expected.currencyCode ?? null;
  // Read items whenever they are scored, `null` ("must not be read") included, so a false positive shows.
  const receipt = c.expected.items !== undefined && currency ? parseReceiptItems(text.split('\n'), currency) : null;
  return {
    text,
    actual: {
      amountText: p.amountText ?? null,
      currencyCode: p.currencyCode ?? null,
      merchant: p.merchant ?? null,
      transactionDate: p.transactionDate ?? null,
      items: receipt?.items.length ? receipt.items.map(itemOf) : null,
    },
  };
}

/** Fields the case states an expectation for. */
export const expectedFields = (c: CorpusCase): Field[] => FIELDS.filter((f) => c.expected[f] !== undefined);

export function fieldMatches(c: CorpusCase, f: Field, r: Replayed): boolean {
  // Rebuild both sides in one key order, so a manifest that lists item keys differently still compares equal.
  if (f === 'items') return JSON.stringify((r.actual.items ?? []).map(itemOf)) === JSON.stringify((c.expected.items ?? []).map(itemOf));
  return r.actual[f] === (c.expected[f] ?? null);
}

export interface Score { ok: number; n: number }
export type Scorecard = Partial<Record<Engine, { cases: number; fields: Partial<Record<Field, Score>>; durationsMs: number[] }>>;

/** Per engine, how many stated fields the parser got right on that engine's reads. */
export function scoreCorpus(cases: readonly CorpusCase[]): Scorecard {
  const card: Scorecard = {};
  for (const c of cases) {
    for (const engine of ENGINES) {
      const read = c.reads[engine];
      if (!read) continue;
      const e = (card[engine] ??= { cases: 0, fields: {}, durationsMs: [] });
      e.cases++;
      if (read.durationMs !== undefined) e.durationsMs.push(read.durationMs);
      const r = replay(c, read);
      for (const f of expectedFields(c)) {
        const s = (e.fields[f] ??= { ok: 0, n: 0 });
        s.n++;
        if (fieldMatches(c, f, r)) s.ok++;
      }
    }
  }
  return card;
}

/** Nearest-rank percentile; null without samples. */
export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

export function formatScorecard(card: Scorecard): string {
  const pct = (s?: Score) => (s ? `${s.ok}/${s.n} (${Math.round((100 * s.ok) / s.n)}%)` : '-');
  const rows = [['engine', 'cases', ...FIELDS, 'p95 ms']];
  for (const engine of ENGINES) {
    const e = card[engine];
    if (!e) continue;
    rows.push([engine, String(e.cases), ...FIELDS.map((f) => pct(e.fields[f])), String(percentile(e.durationsMs, 95) ?? '-')]);
  }
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  return rows.map((r) => r.map((cell, i) => cell.padEnd(widths[i])).join('  ')).join('\n');
}

/** Problems with the manifest's shape; empty when it is valid. `isPublic` applies the public-repo rules. */
export function validateManifest(m: CorpusManifest, isPublic: boolean): string[] {
  const errors: string[] = [];
  if (m.version !== 1) errors.push(`unsupported version ${String(m.version)}`);
  const seen = new Set<string>();
  for (const c of m.cases) {
    const at = `case ${c.id}`;
    if (!c.id || seen.has(c.id)) errors.push(`${at}: missing or duplicate id`);
    seen.add(c.id);
    if (isPublic && c.source !== 'synthetic') errors.push(`${at}: only synthetic cases may be committed; keep consented ones in the private manifest`);
    if (isPublic && c.image) errors.push(`${at}: no image references in the public manifest`);
    if (c.image && /^(?:\.|\/|tests\/|src\/)/.test(c.image.ref)) errors.push(`${at}: image.ref must not point into the repo`);
    const engines = Object.keys(c.reads ?? {});
    if (!engines.length) errors.push(`${at}: no reads`);
    for (const e of engines) {
      if (!(ENGINES as readonly string[]).includes(e)) errors.push(`${at}: unknown engine ${e}`);
      const read = c.reads[e as Engine]!;
      if (!read.lines === !read.layout) errors.push(`${at}: ${e} read needs exactly one of lines or layout`);
    }
    if (!expectedFields(c).length) errors.push(`${at}: no expected fields`);
    for (const [e, fields] of Object.entries(c.gaps ?? {})) {
      if (!c.reads[e as Engine]) errors.push(`${at}: gaps for ${e} without a ${e} read`);
      for (const f of fields ?? []) if (c.expected[f] === undefined) errors.push(`${at}: gap ${f} has no expectation`);
    }
  }
  return errors;
}
