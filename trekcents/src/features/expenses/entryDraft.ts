// An unsaved "Add expense" on this phone, kept per group so closing the card, leaving the group or the app being
// killed in the background never loses it (UX phase 3b). Form fields only: a bill photo is not kept with the draft,
// because unattached photo files are swept after a grace period; the restored card says so instead.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { reportDiagnostic } from '../../data/diagnostics';
import type { EntryState } from './entryForm';
import type { ItemStore } from './itemMemory';

export const DRAFT_KEY_PREFIX = 'expense-draft:';
const VERSION = 1;

export interface StoredDraft {
  state: EntryState;
  hadPhoto: boolean;
  savedAt: number;
}

export const phoneDraftStore: ItemStore = {
  get: (k) => AsyncStorage.getItem(k),
  set: (k, v) => AsyncStorage.setItem(k, v),
  remove: (k) => AsyncStorage.removeItem(k),
};

// Writes go one at a time in the order made, so a quick save-then-clear can't land the other way round.
let queue: Promise<unknown> = Promise.resolve();
function serial(work: () => Promise<unknown>): Promise<void> {
  const next = queue.then(work).catch((error) => reportDiagnostic('expense_draft_failed', error));
  queue = next;
  return next.then(() => undefined);
}

// Only a draft this version wrote, with the fields the form needs; anything else is dropped.
function parse(raw: string | null): StoredDraft | null {
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as { v?: number; state?: Partial<EntryState>; hadPhoto?: boolean; savedAt?: number };
    const s = d.state;
    if (d.v !== VERSION || !s || typeof s.amountText !== 'string' || typeof s.description !== 'string' || typeof s.expenseDate !== 'string') return null;
    return { state: s as EntryState, hadPhoto: !!d.hadPhoto, savedAt: Number(d.savedAt) || 0 };
  } catch {
    return null;
  }
}

export async function loadDraft(store: ItemStore, groupId: string): Promise<StoredDraft | null> {
  await queue; // a write still in flight is part of the draft
  try {
    const draft = parse(await store.get(DRAFT_KEY_PREFIX + groupId));
    if (!draft) await store.remove(DRAFT_KEY_PREFIX + groupId);
    return draft;
  } catch (error) {
    reportDiagnostic('expense_draft_failed', error);
    return null;
  }
}

export function saveDraft(store: ItemStore, groupId: string, state: EntryState, hadPhoto: boolean, now: number): Promise<void> {
  return serial(() => store.set(DRAFT_KEY_PREFIX + groupId, JSON.stringify({ v: VERSION, state, hadPhoto, savedAt: now })));
}

export function clearDraft(store: ItemStore, groupId: string): Promise<void> {
  return serial(() => store.remove(DRAFT_KEY_PREFIX + groupId));
}

// Drafts hold the account's own entries: they go when its data is wiped or another account signs in.
export async function clearAllDrafts(): Promise<void> {
  await queue;
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(DRAFT_KEY_PREFIX));
  if (keys.length) await AsyncStorage.multiRemove(keys);
}
