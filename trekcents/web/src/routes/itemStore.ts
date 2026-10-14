// The web's ItemStore: item rows behind an itemized expense, in this browser only (see src/features/expenses/itemMemory.ts).
import type { ItemStore } from '../../../src/features/expenses/itemMemory';

export const browserItemStore: ItemStore = {
  get: async (k) => localStorage.getItem(k),
  set: async (k, v) => localStorage.setItem(k, v),
  remove: async (k) => localStorage.removeItem(k),
};
