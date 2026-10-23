import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeHandle, PAY_METHODS, type PayHandles } from '../../domain/payLinks';

// Stays on this phone: the handle only ever leaves it inside a reminder the person chooses to share.
const KEY = 'monisplit.payHandles.v1';

export async function readPayHandles(): Promise<PayHandles> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    const out: PayHandles = {};
    for (const m of PAY_METHODS) {
      const v = typeof parsed[m] === 'string' ? normalizeHandle(m, parsed[m] as string) : null;
      if (v) out[m] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export async function writePayHandles(handles: PayHandles): Promise<void> {
  await AsyncStorage.setItem(KEY, JSON.stringify(handles));
}

// Part of "erase this phone": another account on the same phone must not inherit someone's payment handles.
export async function clearPayHandles(): Promise<void> {
  await AsyncStorage.removeItem(KEY);
}
