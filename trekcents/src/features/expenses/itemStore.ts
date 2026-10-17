// The phone's ItemStore: item rows behind an itemized expense, on this device only (see itemMemory.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ITEM_KEY_PREFIX, type ItemStore } from './itemMemory';

// Remembered items are keyed by expense id only, so they must not outlive the account whose device this was.
export async function clearAllItems(): Promise<void> {
  const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(ITEM_KEY_PREFIX));
  if (keys.length) await AsyncStorage.multiRemove(keys);
}

export const phoneItemStore: ItemStore = {
  get: (k) => AsyncStorage.getItem(k),
  set: (k, v) => AsyncStorage.setItem(k, v),
  remove: (k) => AsyncStorage.removeItem(k),
};
