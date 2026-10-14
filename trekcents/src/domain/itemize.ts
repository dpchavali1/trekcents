// Receipt itemization (roadmap F, spec section 6) as pure data: receipt items assigned to people, plus tax, service
// charge, tip and discount, become one canonical EXACT split in minor units of the receipt's currency. Item lines
// never leave the phone (decision 5); only the shares this returns are saved.
//
// Rounding happens once: every person's exact share is built as a fraction over one common denominator, then the
// whole total is rounded by the same largest-remainder rule as every other split. So each share is within one minor
// unit of exact and they always sum to the total, however many items there are.
import { largestRemainder, type SplitShare } from './allocate';

export interface ItemAssignee {
  participantId: string;
  weight: number; // whole number; 1 each shares the item equally
}

export interface ReceiptItem {
  name?: string;
  amountMinor: number; // the line's price (quantity already applied)
  assignees: readonly ItemAssignee[];
}

// PROPORTIONAL follows each person's item subtotal; EQUAL is split among everyone with items; CUSTOM is typed
// per person and must add up to the charge. A discount is a negative amount; every other charge is positive.
export type ExtraMode = 'PROPORTIONAL' | 'EQUAL' | 'CUSTOM';
export interface ReceiptExtra {
  kind: 'TAX' | 'SERVICE' | 'TIP' | 'DISCOUNT';
  amountMinor: number;
  mode: ExtraMode;
  custom?: readonly { participantId: string; amountMinor: number }[];
}

export type ItemizeError = 'NO_ITEMS' | 'BAD_ITEM' | 'UNASSIGNED' | 'BAD_EXTRA' | 'ZERO_ITEMS' | 'NEGATIVE_SHARE';

export class ItemizeFailure extends Error {
  constructor(readonly code: ItemizeError) {
    super(code);
    this.name = 'ItemizeFailure';
  }
}

export interface ItemizeResult {
  itemsMinor: number;
  totalMinor: number;
  shares: SplitShare[]; // EXACT, non-zero, sorted by participant
}

const isWhole = (n: number, min: number) => Number.isSafeInteger(n) && n >= min;
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));
const lcm = (a: bigint, b: bigint) => (a / gcd(a, b)) * b;

export function itemizeShares(items: readonly ReceiptItem[], extras: readonly ReceiptExtra[]): ItemizeResult {
  if (items.length === 0) throw new ItemizeFailure('NO_ITEMS');
  for (const it of items) {
    if (!isWhole(it.amountMinor, 0) || it.assignees.some((a) => !isWhole(a.weight, 1))) throw new ItemizeFailure('BAD_ITEM');
    if (it.assignees.length === 0) throw new ItemizeFailure('UNASSIGNED');
  }
  for (const x of extras) {
    const ok = x.kind === 'DISCOUNT' ? isWhole(-x.amountMinor, 0) : isWhole(x.amountMinor, 0);
    const customOk = x.mode !== 'CUSTOM' ||
      (x.custom ?? []).reduce((s, c) => s + (isWhole(c.amountMinor, 0) ? c.amountMinor : NaN), 0) === Math.abs(x.amountMinor);
    if (!ok || !customOk) throw new ItemizeFailure('BAD_EXTRA');
  }

  // Item subtotals as fractions over L, the lcm of every item's weight total.
  const weightTotal = (it: ReceiptItem) => it.assignees.reduce((s, a) => s + BigInt(a.weight), 0n);
  const L = items.reduce((d, it) => lcm(d, weightTotal(it)), 1n);
  const subtotal = new Map<string, bigint>(); // × L
  for (const it of items) {
    const per = (BigInt(it.amountMinor) * L) / weightTotal(it);
    for (const a of it.assignees) subtotal.set(a.participantId, (subtotal.get(a.participantId) ?? 0n) + per * BigInt(a.weight));
  }
  const itemsMinor = items.reduce((s, it) => s + it.amountMinor, 0);
  const S = BigInt(itemsMinor);
  const withItems = [...subtotal].filter(([, v]) => v > 0n).map(([id]) => id);
  const needsS = extras.some((x) => x.mode === 'PROPORTIONAL' && x.amountMinor !== 0);
  if (needsS && S === 0n) throw new ItemizeFailure('ZERO_ITEMS');
  const needsK = extras.some((x) => x.mode === 'EQUAL' && x.amountMinor !== 0);
  if (needsK && withItems.length === 0) throw new ItemizeFailure('ZERO_ITEMS');

  // One denominator D for every part: items over L, proportional extras over L·S, equal extras over k.
  const k = BigInt(Math.max(withItems.length, 1));
  const D = L * (S > 0n ? S : 1n) * k;
  const weight = new Map<string, bigint>();
  const add = (id: string, v: bigint) => weight.set(id, (weight.get(id) ?? 0n) + v);
  // Every product below is exact: X·v/(L·S) × D = X·v·k and X/k × D = X·L·S (with S taken as 1 when zero).
  for (const [id, v] of subtotal) add(id, v * (D / L));
  for (const x of extras) {
    const X = BigInt(x.amountMinor);
    if (x.mode === 'PROPORTIONAL') for (const [id, v] of subtotal) add(id, X * v * k);
    else if (x.mode === 'EQUAL') for (const id of withItems) add(id, X * (D / k));
    else for (const c of x.custom ?? []) add(c.participantId, BigInt(Math.sign(x.amountMinor) * c.amountMinor) * D);
  }

  const totalMinor = itemsMinor + extras.reduce((s, x) => s + x.amountMinor, 0);
  if ([...weight.values()].some((w) => w < 0n) || totalMinor < 0) throw new ItemizeFailure('NEGATIVE_SHARE');
  const positive = new Map([...weight].filter(([, w]) => w > 0n).sort(([a], [b]) => (a < b ? -1 : 1)));
  if (positive.size === 0) return { itemsMinor, totalMinor, shares: [] };
  const rounded = largestRemainder(totalMinor, positive);
  const shares = [...rounded].filter(([, v]) => v > 0).map(([participantId, value]) => ({ participantId, value }));
  return { itemsMinor, totalMinor, shares };
}
