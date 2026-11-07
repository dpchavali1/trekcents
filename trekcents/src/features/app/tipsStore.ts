import AsyncStorage from '@react-native-async-storage/async-storage';
import { EMPTY_TIP_STATE, markTipSeen, parseTipState, type TipState } from '../../help/tips';

const KEY = 'monisplit.tips.v1';

// Mounted screens (the Home card, the Settings toggle) hear every change, so turning tips off in Settings
// hides the card already on Home, and a dismissal never writes back a stale "on".
const listeners = new Set<(state: TipState) => void>();

export function subscribeTipState(fn: (state: TipState) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** This device's tip progress. Storage trouble reads as "tips off": a tip is never worth nagging. */
export async function readTipState(): Promise<TipState> {
  try { return parseTipState(await AsyncStorage.getItem(KEY)); } catch { return { ...EMPTY_TIP_STATE, off: true }; }
}

async function update(change: (state: TipState) => TipState): Promise<void> {
  let next: TipState;
  try { next = change(parseTipState(await AsyncStorage.getItem(KEY))); } catch { return; /* unchanged at worst */ }
  listeners.forEach((fn) => fn(next));
  try { await AsyncStorage.setItem(KEY, JSON.stringify(next)); } catch { /* the same tip shows again at worst */ }
}

export function writeTipState(state: TipState): Promise<void> {
  return update(() => state);
}

/** Records a dismissed (or opened) tip on top of what is stored, keeping the current on/off choice. */
export function recordTipSeen(id: string, today: string): Promise<void> {
  return update((s) => markTipSeen(s, id, today));
}

export function setTipsOff(off: boolean): Promise<void> {
  return update((s) => ({ ...s, off }));
}
