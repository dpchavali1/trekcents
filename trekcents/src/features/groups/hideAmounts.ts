// "Hide amounts" on Home: a per-phone display preference (no personal data), off by default. It covers the summary and
// the group cards, and what a screen reader says for them, for people who open the app with others looking on.
// Home and the group screen share it (owner decision 11-12). Both stay mounted in the stack, so the value lives in one
// in-memory store that every mounted screen subscribes to (useHideAmounts); toggling on one screen updates the other
// straight away instead of waiting for a remount. AsyncStorage only persists it across launches.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

const KEY = 'monisplit.home.hideAmounts.v1';

export async function readHideAmounts(): Promise<boolean> {
  try {
    return (await AsyncStorage.getItem(KEY)) === '1';
  } catch {
    return false;
  }
}

export async function writeHideAmounts(hide: boolean): Promise<void> {
  try {
    if (hide) await AsyncStorage.setItem(KEY, '1');
    else await AsyncStorage.removeItem(KEY);
  } catch {
    // Display preference only; the toggle still applies for this session.
  }
}

let current = false;
let version = 0; // bumped by every set, so a slower storage read never overwrites a newer toggle
let pendingWrite: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

function load() {
  const at = version;
  void pendingWrite.then(readHideAmounts).then((stored) => {
    if (version !== at || stored === current) return;
    current = stored;
    emit();
  });
}

function subscribe(listener: () => void) {
  // Re-read when the first screen mounts, so a fresh mount always reflects what is stored.
  if (listeners.size === 0) load();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function setHideAmounts(hide: boolean): void {
  version += 1;
  current = hide;
  pendingWrite = writeHideAmounts(hide);
  emit();
}

/** The shared Hide amounts value and its setter; every mounted screen re-renders when either changes it. */
export function useHideAmounts(): [boolean, (hide: boolean) => void] {
  return [useSyncExternalStore(subscribe, () => current), setHideAmounts];
}
