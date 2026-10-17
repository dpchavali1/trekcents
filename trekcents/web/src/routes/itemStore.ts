// The web's ItemStore: item rows behind an itemized expense, in this browser only (see src/features/expenses/itemMemory.ts).
import { ITEM_KEY_PREFIX, type ItemStore } from '../../../src/features/expenses/itemMemory';

export const browserItemStore: ItemStore = {
  get: async (k) => localStorage.getItem(k),
  set: async (k, v) => localStorage.setItem(k, v),
  remove: async (k) => localStorage.removeItem(k),
};

// Remembered items are keyed by expense id only, so they must not outlive the account that made them in this browser.
export function clearAllItems(): void {
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(ITEM_KEY_PREFIX)) localStorage.removeItem(k);
  } catch { /* storage unavailable: nothing was remembered */ }
}
