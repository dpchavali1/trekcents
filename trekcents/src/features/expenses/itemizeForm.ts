// "By item" in the split sheet (roadmap F3) as pure data: typed item rows and charges → itemizeShares → the amount
// and an EXACT split for the entry form. The rows live only in this form while it is open; only the resulting
// amounts are saved (decision 5). Shared by the phone's ItemizePanel and the web ExpenseDialog.
import { tr } from '../../i18n/core';
import { itemizeShares, ItemizeFailure, type ItemizeError, type ReceiptExtra, type ReceiptItem } from '../../domain/itemize';
import { minorToDecimalString } from '../../domain/money';
import type { SampleItems } from '../../domain/seedScenarios';
import type { ExtraKind, ParsedReceipt } from '../../share/receiptItems';
import type { EntryState } from './entryForm';
import { parseShare, shareTexts } from './shareSplit';

export interface ItemRow {
  key: string;
  name: string;
  amountText: string;
  ids: string[] | null; // null = everyone in the split list
}

export interface ExtraRow {
  amountText: string; // positive, a discount too
  equal: boolean; // false = in proportion to each person's items
  // Tip only: typed per person, must add up to the charge. Wins over `equal` while set.
  custom?: boolean;
  customTexts?: Record<string, string>;
}

export const EXTRA_KINDS: readonly ExtraKind[] = ['TAX', 'SERVICE', 'TIP', 'DISCOUNT'];

export const EXTRA_LABEL: Record<ExtraKind, () => string> = {
  TAX: () => tr("Tax"),
  SERVICE: () => tr("Service charge"),
  TIP: () => tr("Tip"),
  DISCOUNT: () => tr("Discount"),
};

export interface ItemDraft {
  items: ItemRow[];
  extras: Record<ExtraKind, ExtraRow>;
  printedTotalMinor: number | null; // from a scanned receipt, to check against
  printedSubtotalMinor?: number | null; // likewise, checked against the items alone
  // The mismatches the user chose to continue with (see mismatchKey); any other mismatch asks again.
  acceptedMismatch?: string | null;
}

export type ItemizePatch = Pick<EntryState, 'amountText' | 'shareMode' | 'shareTexts' | 'splitIds'>;

export type DraftResult =
  | {
    ok: true;
    totalMinor: number;
    mismatchMinor: number;
    subtotalMismatchMinor: number;
    needsCheck: boolean; // the printed numbers disagree and the user hasn't said to continue
    mismatchKey: string;
    patch: ItemizePatch;
  }
  | { ok: false; error: 'BAD_AMOUNT' | ItemizeError; rowKey?: string; extra?: ExtraKind };

let nextKey = 0;
export const newItemRow = (patch: Partial<ItemRow> = {}): ItemRow => ({ key: `i${++nextKey}`, name: '', amountText: '', ids: [], ...patch });

export const emptyItemDraft = (): ItemDraft => ({
  items: [],
  extras: { TAX: { amountText: '', equal: false }, SERVICE: { amountText: '', equal: false }, TIP: { amountText: '', equal: false }, DISCOUNT: { amountText: '', equal: false } },
  printedTotalMinor: null,
});

// The sample group's itemized expense, as the "By item" form would have saved it.
export function draftFromSample(s: SampleItems, currencyCode: string): ItemDraft {
  const d = emptyItemDraft();
  d.items = s.items.map((i) => newItemRow({ name: i.name, amountText: minorToDecimalString(i.amountMinor, currencyCode), ids: [...i.ids] }));
  for (const k of EXTRA_KINDS) {
    const x = s.extras[k];
    if (x) d.extras[k] = { amountText: minorToDecimalString(x.amountMinor, currencyCode), equal: x.equal };
  }
  return d;
}

export const itemLabel = (i: { name: string; quantity: number }) => (i.quantity > 1 ? `${i.quantity} × ${i.name}` : i.name);

const everyPicked = (parsed: ParsedReceipt, picked?: readonly boolean[]) => !picked || parsed.items.every((_, n) => picked[n]);

/**
 * Each charge (tax, service, tip, discount; positive minor units) for the picked items: the bill's charge in
 * proportion to the picked items' prices, so leaving out an item leaves out its share of tax and tip too.
 */
export function pickedCharges(parsed: ParsedReceipt, picked?: readonly boolean[]): Record<ExtraKind, number> {
  const all = parsed.items.reduce((s, i) => s + i.amountMinor, 0);
  const sel = parsed.items.reduce((s, i, n) => s + (!picked || picked[n] ? i.amountMinor : 0), 0);
  const whole = everyPicked(parsed, picked);
  const out = { TAX: 0, SERVICE: 0, TIP: 0, DISCOUNT: 0 } as Record<ExtraKind, number>;
  for (const k of EXTRA_KINDS) {
    const sum = parsed.extras.filter((x) => x.kind === k).reduce((s, x) => s + Math.abs(x.amountMinor), 0);
    out[k] = whole ? sum : all > 0 ? Math.round((sum * sel) / all) : 0;
  }
  return out;
}

/** The picked items plus their share of the charges, less their share of any discount. */
export function pickedTotalMinor(parsed: ParsedReceipt, picked?: readonly boolean[]): number {
  const c = pickedCharges(parsed, picked);
  const items = parsed.items.reduce((s, i, n) => s + (!picked || picked[n] ? i.amountMinor : 0), 0);
  return items + c.TAX + c.SERVICE + c.TIP - c.DISCOUNT;
}

// Read items start shared by everyone, so the user only changes the ones that someone had alone. `picked` keeps
// only the items ticked after a scan, with their share of the charges; the printed totals are then not checked.
export function draftFromReceipt(parsed: ParsedReceipt, currencyCode: string, picked?: readonly boolean[]): ItemDraft {
  const d = emptyItemDraft();
  d.items = parsed.items
    .filter((_, n) => !picked || picked[n])
    .map((i) => newItemRow({ name: itemLabel(i), amountText: minorToDecimalString(i.amountMinor, currencyCode), ids: null }));
  const charges = pickedCharges(parsed, picked);
  for (const k of EXTRA_KINDS) {
    if (charges[k]) d.extras[k] = { amountText: minorToDecimalString(charges[k], currencyCode), equal: false };
  }
  const whole = everyPicked(parsed, picked);
  d.printedTotalMinor = whole ? parsed.totalMinor ?? null : null;
  d.printedSubtotalMinor = whole ? parsed.subtotalMinor ?? null : null;
  return d;
}

export function itemizeErrorText(r: DraftResult, draft: ItemDraft): string | null {
  if (r.ok) return null;
  const name = draft.items.find((i) => i.key === r.rowKey)?.name.trim() || tr("this item");
  switch (r.error) {
    case 'NO_ITEMS': return tr("Add the items on the receipt.");
    case 'BAD_AMOUNT': return r.extra ? tr("Check the amount for {0}.", [EXTRA_LABEL[r.extra]()]) : tr("Check the price of {0}.", [name]);
    case 'UNASSIGNED': return tr("Pick who had {0}.", [name]);
    case 'BAD_EXTRA': return tr("The amounts typed for each person don't add up to the charge.");
    case 'NEGATIVE_SHARE': return tr("The discount is more than someone's items. Share it in proportion instead.");
    default: return tr("Charges can't be shared in proportion when the items add up to 0.");
  }
}

export function computeDraft(draft: ItemDraft, everyoneIds: readonly string[], currencyCode: string): DraftResult {
  const items: ReceiptItem[] = [];
  for (const r of draft.items) {
    if (!r.name.trim() && !r.amountText.trim()) continue;
    const v = parseShare('EXACT', r.amountText, currencyCode);
    if (typeof v !== 'number' || !r.amountText.trim()) return { ok: false, error: 'BAD_AMOUNT', rowKey: r.key };
    const ids = r.ids ?? everyoneIds;
    if (ids.length === 0) return { ok: false, error: 'UNASSIGNED', rowKey: r.key };
    items.push({ name: r.name, amountMinor: v, assignees: ids.map((participantId) => ({ participantId, weight: 1 })) });
  }
  const extras: ReceiptExtra[] = [];
  for (const kind of EXTRA_KINDS) {
    const x = draft.extras[kind];
    const v = parseShare('EXACT', x.amountText, currencyCode);
    if (typeof v !== 'number') return { ok: false, error: 'BAD_AMOUNT', extra: kind };
    if (!v) continue;
    const amountMinor = kind === 'DISCOUNT' ? -v : v;
    if (x.custom) {
      const custom: { participantId: string; amountMinor: number }[] = [];
      for (const id of everyoneIds) {
        const c = parseShare('EXACT', x.customTexts?.[id] ?? '', currencyCode);
        if (typeof c !== 'number') return { ok: false, error: 'BAD_AMOUNT', extra: kind };
        if (c) custom.push({ participantId: id, amountMinor: c });
      }
      extras.push({ kind, amountMinor, mode: 'CUSTOM', custom });
    } else extras.push({ kind, amountMinor, mode: x.equal ? 'EQUAL' : 'PROPORTIONAL' });
  }
  try {
    const r = itemizeShares(items, extras);
    const mismatchMinor = draft.printedTotalMinor === null ? 0 : draft.printedTotalMinor - r.totalMinor;
    const itemsMinor = items.reduce((s, i) => s + i.amountMinor, 0);
    const subtotalMismatchMinor = draft.printedSubtotalMinor == null ? 0 : draft.printedSubtotalMinor - itemsMinor;
    // Keyed by the numbers, so editing a price after "continue anyway" asks again.
    const mismatchKey = `${subtotalMismatchMinor}|${mismatchMinor}`;
    return {
      ok: true,
      totalMinor: r.totalMinor,
      mismatchMinor,
      subtotalMismatchMinor,
      mismatchKey,
      needsCheck: (mismatchMinor !== 0 || subtotalMismatchMinor !== 0) && draft.acceptedMismatch !== mismatchKey,
      patch: {
        amountText: minorToDecimalString(r.totalMinor, currencyCode),
        shareMode: 'EXACT',
        shareTexts: shareTexts('EXACT', r.shares, currencyCode),
        splitIds: null,
      },
    };
  } catch (e) {
    if (e instanceof ItemizeFailure) return { ok: false, error: e.code };
    throw e;
  }
}
