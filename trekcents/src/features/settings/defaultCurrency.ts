import AsyncStorage from '@react-native-async-storage/async-storage';
import { isCurrencyCode } from '../../domain/currencies';

const KEY = 'monisplit.defaultCurrency.v1';

export async function readDefaultCurrency(): Promise<string> {
  const value = await AsyncStorage.getItem(KEY);
  return value && isCurrencyCode(value) ? value : 'INR';
}

export async function writeDefaultCurrency(code: string): Promise<void> {
  if (!isCurrencyCode(code)) throw new Error('Unknown currency code');
  await AsyncStorage.setItem(KEY, code);
}
