import { currencyExponent, isCurrencyCode } from '../domain/currencies';
import { isLocalDate, type LocalDate } from '../domain/dates';
import { parseAmountToMinor } from '../domain/money';

export interface SplitwisePreview {
  participantNames: string[];
  rows: SplitwiseRow[];
  skipped: SplitwiseSkipped[];
}

export interface SplitwiseRow {
  rowIndex: number;
  date: LocalDate;
  description: string;
  category: string;
  currencyCode: string;
  costMinor: number;
  netByName: Record<string, number>;
  // 0 for the first row with these exact values in one export, 1 for the next identical row, and so on.
  ordinal: number;
  fingerprint: string;
}

export interface SplitwiseSkipped {
  rowIndex: number;
  reason: 'PAYMENT' | 'REFUND' | 'BAD_DATE' | 'BAD_CURRENCY' | 'BAD_COST' | 'BAD_NETS' | 'EMPTY';
  description?: string;
}

const normalizeHeader = (s: string) => s.trim().replace(/^\uFEFF/, '').toLowerCase();

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell.length || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}

function parseDate(raw: string): LocalDate | null {
  const v = raw.trim();
  if (isLocalDate(v)) return v;
  // Splitwise's spreadsheet export commonly uses month/day/year. Do not guess DD/MM/YYYY.
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (!m) return null;
  const mm = Number(m[1]), dd = Number(m[2]), yy = Number(m[3]);
  const iso = `${String(yy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
  return isLocalDate(iso) ? iso : null;
}

const stableHash = (s: string): string => {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (let i = 0; i < s.length; i++) {
    h ^= BigInt(s.charCodeAt(i));
    h = BigInt.asUintN(64, h * prime);
  }
  return h.toString(36);
};

export const splitwiseExpenseId = (fingerprint: string) => `sw_${fingerprint}`;

export function parseSplitwiseCsv(text: string): SplitwisePreview {
  const table = parseCsv(text);
  if (table.length < 2) return { participantNames: [], rows: [], skipped: [] };
  const header = table[0].map((h) => h.trim());
  const lower = header.map(normalizeHeader);
  const dateI = lower.indexOf('date');
  const descI = lower.indexOf('description');
  const catI = lower.indexOf('category');
  const costI = lower.indexOf('cost');
  const curI = lower.indexOf('currency');
  if ([dateI, descI, catI, costI, curI].some((i) => i < 0)) return { participantNames: [], rows: [], skipped: [] };

  const fixed = new Set([dateI, descI, catI, costI, curI]);
  const people = header.map((name, i) => ({ name: name.trim(), i })).filter((x) => !fixed.has(x.i) && x.name);
  const participantNames = people.map((p) => p.name);
  const rows: SplitwiseRow[] = [];
  const skipped: SplitwiseSkipped[] = [];
  const seen = new Map<string, number>();

  table.slice(1).forEach((r, offset) => {
    const rowIndex = offset + 2;
    const description = (r[descI] ?? '').trim();
    const category = (r[catI] ?? '').trim();
    if (!description && !(r[costI] ?? '').trim()) return skipped.push({ rowIndex, reason: 'EMPTY' });
    if (/^payment$/i.test(category) || /payment$/i.test(description)) return skipped.push({ rowIndex, reason: 'PAYMENT', description });
    const date = parseDate(r[dateI] ?? '');
    if (!date) return skipped.push({ rowIndex, reason: 'BAD_DATE', description });
    const currencyCode = (r[curI] ?? '').trim().toUpperCase();
    if (!isCurrencyCode(currencyCode)) return skipped.push({ rowIndex, reason: 'BAD_CURRENCY', description });
    const costRaw = (r[costI] ?? '').trim();
    // A negative cost is a Splitwise refund. Stripping the sign would book it as ordinary spending paid by the
    // person refunded (wrong totals and payer history), and signed refunds are not modelled, so it is refused.
    if (costRaw.startsWith('-') && !/^-0*(\.0*)?$/.test(costRaw)) return skipped.push({ rowIndex, reason: 'REFUND', description });
    const cost = parseAmountToMinor(costRaw.replace(/^[-+]/, '').trim(), currencyCode);
    if (!cost.ok || cost.value <= 0) return skipped.push({ rowIndex, reason: 'BAD_COST', description });

    const netByName: Record<string, number> = {};
    let bad = false;
    for (const p of people) {
      const raw = (r[p.i] ?? '').trim();
      if (!raw) { netByName[p.name] = 0; continue; }
      const unsigned = raw.replace(/^[-+]/, '');
      // Splitwise writes "0.00" for people not in an expense; the amount parser only accepts positive money.
      if (/^0*(\.0*)?$/.test(unsigned) && unsigned !== '' && unsigned !== '.') { netByName[p.name] = 0; continue; }
      const sign = raw.startsWith('-') ? -1 : 1;
      const parsed = parseAmountToMinor(unsigned, currencyCode);
      if (!parsed.ok) { bad = true; break; }
      netByName[p.name] = sign * parsed.value;
    }
    const sum = Object.values(netByName).reduce((a, b) => a + b, 0);
    if (bad || Math.abs(sum) > 1) return skipped.push({ rowIndex, reason: 'BAD_NETS', description });

    const content = JSON.stringify([date, description, category, currencyCode, cost.value, people.map((p) => [p.name, netByName[p.name]])]);
    // Two real purchases can look identical. The n-th identical row in an export gets ordinal n, so they import separately and a
    // re-import of the same file yields the same ids. The first keeps the ordinal-free hash so earlier imports still match.
    const ordinal = seen.get(content) ?? 0;
    seen.set(content, ordinal + 1);
    const fingerprint = stableHash(ordinal === 0 ? content : `${content}#${ordinal}`);
    rows.push({ rowIndex, date, description: description || 'Imported expense', category, currencyCode, costMinor: cost.value, netByName, ordinal, fingerprint });
  });
  return { participantNames, rows, skipped };
}

export interface ImportMapping {
  [splitwiseName: string]: string; // Splitwise display name -> MoniSplit participantId
}

export type ImportExpenseDraft =
  | { ok: true; expense: {
      expenseId: string;
      description: string;
      expenseDate: LocalDate;
      payerParticipantId: string;
      splitMode: 'EXACT';
      splitShares: { participantId: string; value: number }[];
      originalCurrencyCode: string;
      originalAmountMinor: number;
      originalCurrencyExponent: number;
      rateToGroupCurrency: '1';
      rateSource: 'SAME_CURRENCY';
      rateEnteredAt: number;
      convertedGroupAmountMinor: number;
      categoryId: 'other';
      categorySource: 'AUTO';
    } }
  | { ok: false; reason: 'CURRENCY' | 'MAPPING' | 'MULTI_PAYER' | 'ALLOCATION' };

export function buildSplitwiseExpense(row: SplitwiseRow, mapping: ImportMapping, groupCurrencyCode: string, now: number): ImportExpenseDraft {
  if (row.currencyCode !== groupCurrencyCode) return { ok: false, reason: 'CURRENCY' };
  const entries = Object.entries(row.netByName).filter(([, n]) => n !== 0);
  if (entries.some(([name]) => !mapping[name])) return { ok: false, reason: 'MAPPING' };
  const positive = entries.filter(([, n]) => n > 0);
  if (positive.length !== 1) return { ok: false, reason: 'MULTI_PAYER' };
  const [payerName, payerNet] = positive[0];
  const payerParticipantId = mapping[payerName];
  const shares = entries.map(([name, net]) => {
    const share = name === payerName ? row.costMinor - payerNet : -net;
    return { participantId: mapping[name], value: share };
  }).filter((s) => s.value > 0).sort((a, b) => a.participantId.localeCompare(b.participantId));
  if (!shares.length || shares.reduce((s, x) => s + x.value, 0) !== row.costMinor) return { ok: false, reason: 'ALLOCATION' };
  return {
    ok: true,
    expense: {
      expenseId: splitwiseExpenseId(row.fingerprint),
      description: row.description.slice(0, 100),
      expenseDate: row.date,
      payerParticipantId,
      splitMode: 'EXACT',
      splitShares: shares,
      originalCurrencyCode: row.currencyCode,
      originalAmountMinor: row.costMinor,
      originalCurrencyExponent: currencyExponent(row.currencyCode),
      rateToGroupCurrency: '1',
      rateSource: 'SAME_CURRENCY',
      rateEnteredAt: now,
      convertedGroupAmountMinor: row.costMinor,
      categoryId: 'other',
      categorySource: 'AUTO',
    },
  };
}

export type NotImportedReason = Extract<ImportExpenseDraft, { ok: false }>['reason'];
export interface ImportSummary {
  people: number;
  unmappedPeople: string[];
  expenseRows: number; // rows that parsed as expenses
  currencies: { code: string; count: number }[]; // most rows first
  willImport: number;
  repeatedRows: number; // rows identical to an earlier row in the file; each is a separate purchase and is imported separately
  // Rows that are not imported, with the reason; nothing is converted or approximated.
  notImported: Record<NotImportedReason, number>;
  skippedRows: Record<SplitwiseSkipped['reason'], number>; // rows the parser dropped (payments, bad dates, ...)
}

// What the confirm step shows before anything is created. Pure counting over the same rules the import itself applies.
export function summarizeSplitwise(preview: SplitwisePreview, mapping: ImportMapping, groupCurrencyCode: string): ImportSummary {
  const counts = new Map<string, number>();
  const notImported: ImportSummary['notImported'] = { CURRENCY: 0, MAPPING: 0, MULTI_PAYER: 0, ALLOCATION: 0 };
  const skippedRows: ImportSummary['skippedRows'] = { PAYMENT: 0, REFUND: 0, BAD_DATE: 0, BAD_CURRENCY: 0, BAD_COST: 0, BAD_NETS: 0, EMPTY: 0 };
  let willImport = 0, repeatedRows = 0;
  for (const row of preview.rows) {
    if (row.ordinal > 0) repeatedRows++;
    counts.set(row.currencyCode, (counts.get(row.currencyCode) ?? 0) + 1);
    const built = buildSplitwiseExpense(row, mapping, groupCurrencyCode, 0);
    if (built.ok) willImport++; else notImported[built.reason]++;
  }
  for (const s of preview.skipped) skippedRows[s.reason]++;
  return {
    people: preview.participantNames.length,
    unmappedPeople: preview.participantNames.filter((n) => !mapping[n]),
    expenseRows: preview.rows.length,
    currencies: [...counts].map(([code, count]) => ({ code, count })).sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    willImport, repeatedRows, notImported, skippedRows,
  };
}
