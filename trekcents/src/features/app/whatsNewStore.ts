import AsyncStorage from '@react-native-async-storage/async-storage';
import { WHATS_NEW_ID, shouldShowWhatsNew } from '../../help/highlights';

const KEY = 'monisplit.whatsNew.seen.v1';

/** Whether this device still has to be shown the current What's new card. Storage trouble means "do not show": it is never worth nagging. */
export async function readWhatsNewDue(): Promise<boolean> {
  try {
    const seen = await AsyncStorage.getItem(KEY);
    // Fresh install: record the current release so only a later release's card is shown.
    if (!seen) { await markWhatsNewSeen(); return false; }
    return shouldShowWhatsNew(seen);
  } catch { return false; }
}

export async function markWhatsNewSeen(): Promise<void> {
  try { await AsyncStorage.setItem(KEY, WHATS_NEW_ID); } catch { /* shown again next time at worst */ }
}
