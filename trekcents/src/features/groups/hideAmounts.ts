// "Hide amounts" on Home: a per-phone display preference (no personal data), off by default. It covers the summary and
// the group cards, and what a screen reader says for them, for people who open the app with others looking on.
import AsyncStorage from '@react-native-async-storage/async-storage';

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
