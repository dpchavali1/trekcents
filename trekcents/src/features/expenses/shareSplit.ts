// Typed split shares (EXACT / PERCENT / WEIGHTED) as pure data: parses what the user typed per person into the
// canonical `splitShares` the server accepts (expenseCommands.ts), and the live "left to split" line. Exact decimals
// only: amounts in minor units, percents scaled to 8 places as BigInt.
import type { ShareMode, SplitShare } from '../../domain/allocate';
import { currencyExponent } from '../../domain/currencies';
import { maxMinor, minorToDecimalString } from '../../domain/money';
import { normalizeDecimalInput } from '../../domain/decimalInput';

export const MAX_WEIGHT = 1_000_000;
const PERCENT_PLACES = 8;
const HUNDRED = 100n * 10n ** BigInt(PERCENT_PLACES);

// One typed value → its stored form; 0 (or "0") when blank. null when it can't be read.
export function parseShare(mode: ShareMode, text: string, currencyCode: string): number | string | null {
  const s = normalizeDecimalInput(text);
  if (s === null) return null;
  if (!s) return mode === 'PERCENT' ? '0' : 0;
  if (mode === 'WEIGHTED') {
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return n <= MAX_WEIGHT ? n : null;
  }
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const int = (m[1] || '0').replace(/^0+(?=\d)/, '');
  const frac = m[2] ?? '';
  if (mode === 'EXACT') {
    const exp = currencyExponent(currencyCode);
    if (frac.length > exp) return null;
    const minor = BigInt(int) * 10n ** BigInt(exp) + BigInt(frac.padEnd(exp, '0') || '0');
    return minor <= BigInt(maxMinor(exp)) ? Number(minor) : null;
  }
  const f = frac.replace(/0+$/, '');
  if (f.length > PERCENT_PLACES || int.length > 3) return null;
  const v = f ? `${int}.${f}` : int;
  return percentScaled(v) <= HUNDRED ? v : null;
}

const percentScaled = (v: string) => {
  const [i, f = ''] = v.split('.');
  return BigInt(i + f.padEnd(PERCENT_PLACES, '0'));
};

const isZero = (v: number | string) => v === 0 || v === '0';

// Typed values → the split's input form, as far as it goes. `remaining` is what is still to be split: minor units of
// the paid currency for EXACT (null until the amount parses), percent scaled by 10^8 for PERCENT, null for WEIGHTED.
export interface ShareSummary {
  shares: SplitShare[]; // non-zero, sorted by participant
  bad: string[]; // participant ids whose value can't be read
  remaining: bigint | null;
}

export function summarizeShares(
  mode: ShareMode,
  texts: Readonly<Record<string, string>>,
  amountMinor: number | null,
  currencyCode: string,
): ShareSummary {
  const shares: SplitShare[] = [];
  const bad: string[] = [];
  let sum = 0n;
  for (const id of Object.keys(texts).sort()) {
    const v = parseShare(mode, texts[id], currencyCode);
    if (v === null) bad.push(id);
    else if (!isZero(v)) {
      shares.push({ participantId: id, value: v });
      sum += mode === 'PERCENT' ? percentScaled(v as string) : BigInt(v);
    }
  }
  const remaining = mode === 'PERCENT' ? HUNDRED - sum : mode === 'EXACT' && amountMinor !== null ? BigInt(amountMinor) - sum : null;
  return { shares, bad, remaining };
}

// "12.5" from a scaled percent remainder (sign dropped; callers say "left" or "too much").
export function percentText(scaled: bigint): string {
  const abs = (scaled < 0n ? -scaled : scaled).toString().padStart(PERCENT_PLACES + 1, '0');
  const f = abs.slice(-PERCENT_PLACES).replace(/0+$/, '');
  const i = abs.slice(0, -PERCENT_PLACES);
  return f ? `${i}.${f}` : i;
}

// People a share split names (any typed value that isn't zero); used for the join-date check before it parses.
export const namedByShares = (texts: Readonly<Record<string, string>>) =>
  Object.keys(texts).filter((id) => /[1-9]/.test(texts[id])).sort();

// Saved shares → the text the form shows for them.
export function shareTexts(mode: ShareMode, shares: readonly SplitShare[], currencyCode: string): Record<string, string> {
  return Object.fromEntries(
    shares.map((s) => [s.participantId, mode === 'EXACT' ? minorToDecimalString(Number(s.value), currencyCode) : String(s.value)]),
  );
}
