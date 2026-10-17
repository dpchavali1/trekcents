// Remembering how an itemized expense was made, so it can be reopened in "By item". Decision (spec 6.4 says "one
// expense + allocation metadata" but does not allow item names to be stored with the expense, and decision 5 keeps
// them on the device): the item rows, assignments and tax/tip/discount modes are kept ONLY on this device (phone:
// AsyncStorage; web: this browser's localStorage), keyed by expense id. Nothing is added to the expense, the outbox
// or the Worker, so old clients and the server are unaffected, and other devices see the plain EXACT split.
//
// The canonical EXACT split stays the source of truth: remembered rows are used only if they still produce exactly the
// saved amount and shares. Otherwise they are ignored and the caller tells the user the saved split is shown instead.
import { computeDraft, type ItemDraft, type ItemRow } from './itemizeForm';
import type { EntryState } from './entryForm';
import { EXTRA_KINDS } from './itemizeForm';

export interface ItemStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export const ITEM_KEY_PREFIX = 'monisplit.items.v1.';
const key = (expenseId: string) => `${ITEM_KEY_PREFIX}${expenseId}`;

// Row keys are regenerated on load; they only identify rows inside one open form.
type Stored = { v: 1; items: Omit<ItemRow, 'key'>[]; extras: ItemDraft['extras']; printedTotalMinor: number | null };

export async function rememberItems(store: ItemStore, expenseId: string, draft: ItemDraft | null | undefined): Promise<void> {
  try {
    if (!draft) return await store.remove(key(expenseId));
    const s: Stored = {
      v: 1,
      items: draft.items.map(({ key: _k, ...r }) => r),
      extras: draft.extras,
      printedTotalMinor: draft.printedTotalMinor,
    };
    await store.set(key(expenseId), JSON.stringify(s));
  } catch {
    // Storage unavailable: the expense is saved either way; it just reopens as a plain split.
  }
}

export const forgetItems = (store: ItemStore, expenseId: string) => rememberItems(store, expenseId, null);

function parse(raw: string | null): ItemDraft | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Stored;
    if (s?.v !== 1 || !Array.isArray(s.items) || !s.extras) return null;
    const draft: ItemDraft = {
      items: s.items.map((r, i) => ({
        key: `m${i}`,
        name: String(r.name ?? ''),
        amountText: String(r.amountText ?? ''),
        ids: r.ids === null ? null : Array.isArray(r.ids) ? r.ids.map(String) : [],
      })),
      extras: { TAX: s.extras.TAX, SERVICE: s.extras.SERVICE, TIP: s.extras.TIP, DISCOUNT: s.extras.DISCOUNT },
      printedTotalMinor: typeof s.printedTotalMinor === 'number' ? s.printedTotalMinor : null,
    };
    return EXTRA_KINDS.every((k) => draft.extras[k] && typeof draft.extras[k].amountText === 'string') ? draft : null;
  } catch {
    return null;
  }
}

const sameTexts = (a: Record<string, string>, b: Record<string, string>) => {
  const ka = Object.keys(a).filter((k) => a[k]).sort();
  const kb = Object.keys(b).filter((k) => b[k]).sort();
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
};

export interface RecalledItems {
  state: EntryState; // with itemDraft set when the remembered rows still match
  mismatch: boolean; // rows were remembered but no longer match the saved split: shown as the plain split
}

// `state` comes from entryFromExpense: its amount and EXACT shareTexts are the saved split.
export async function recallItems(
  store: ItemStore, expenseId: string, state: EntryState, everyoneIds: readonly string[], currencyCode: string,
): Promise<RecalledItems> {
  let raw: string | null = null;
  try { raw = await store.get(key(expenseId)); } catch { /* treated as nothing remembered */ }
  if (raw === null) return { state, mismatch: false };
  const draft = state.shareMode === 'EXACT' ? parse(raw) : null;
  if (draft) {
    const r = computeDraft(draft, everyoneIds, currencyCode);
    if (r.ok && r.patch.amountText === state.amountText && sameTexts(r.patch.shareTexts, state.shareTexts)) {
      return { state: { ...state, itemDraft: draft }, mismatch: false };
    }
  }
  return { state, mismatch: true };
}
