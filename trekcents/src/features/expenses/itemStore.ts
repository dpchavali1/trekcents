// The phone's ItemStore: item rows behind an itemized expense, on this device only (see itemMemory.ts).
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ItemStore } from './itemMemory';

export const phoneItemStore: ItemStore = {
  get: (k) => AsyncStorage.getItem(k),
  set: (k, v) => AsyncStorage.setItem(k, v),
  remove: (k) => AsyncStorage.removeItem(k),
};
