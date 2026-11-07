import AsyncStorage from '@react-native-async-storage/async-storage';
import { EMPTY_TIP_STATE, parseTipState, type TipState } from '../../help/tips';

const KEY = 'monisplit.tips.v1';

/** This device's tip progress. Storage trouble reads as "tips off": a tip is never worth nagging. */
export async function readTipState(): Promise<TipState> {
  try { return parseTipState(await AsyncStorage.getItem(KEY)); } catch { return { ...EMPTY_TIP_STATE, off: true }; }
}

export async function writeTipState(state: TipState): Promise<void> {
  try { await AsyncStorage.setItem(KEY, JSON.stringify(state)); } catch { /* the same tip shows again at worst */ }
}

export async function setTipsOff(off: boolean): Promise<void> {
  try { await writeTipState({ ...parseTipState(await AsyncStorage.getItem(KEY)), off }); } catch { /* unchanged at worst */ }
}
