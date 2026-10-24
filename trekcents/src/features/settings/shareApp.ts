import { Share } from 'react-native';
import { Asset } from 'expo-asset';
import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { APP_STORE_URL, GET_APP_URL, PLAY_STORE_URL } from '../../brand';
import { tr } from '../../i18n/index';

// The card is English-only (the image is a fixed asset); the text message below follows the app language.
const SHARE_CARD = require('../../../assets/share-card.png') as number;
export function shareMessage(): string {
  return `${tr("Try MoniSplit, shared expenses without the work.")}\n${GET_APP_URL}\nAndroid: ${PLAY_STORE_URL}\niPhone: ${APP_STORE_URL}`;
}

async function cardUri(): Promise<string> {
  const asset = await Asset.fromModule(SHARE_CARD).downloadAsync();
  const local = asset.localUri;
  if (!local) throw new Error('share card not available');
  try {
    // A stable, readable file name for the share target; the asset cache name is a hash.
    const dest = new File(Paths.cache, 'MoniSplit.png');
    await new File(local).copy(dest, { overwrite: true });
    return dest.uri;
  } catch {
    return local;
  }
}

/**
 * Shares the MoniSplit card image. A share sheet can carry an image or text but not both on Android (expo-sharing has
 * no caption), so the links are printed on the image and the text message is also put on the clipboard. When the
 * image can't be prepared or shared, falls back to the plain-text share.
 * Returns what happened so the caller can tell the user the link was copied.
 */
export async function shareApp(): Promise<{ mode: 'image' | 'text' | 'failed'; copied: boolean }> {
  const message = shareMessage();
  try {
    if (await Sharing.isAvailableAsync()) {
      const uri = await cardUri();
      let copied = false;
      try { copied = await Clipboard.setStringAsync(message); } catch { /* the image still carries the links */ }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: tr("Share MoniSplit") });
      return { mode: 'image', copied };
    }
  } catch { /* fall through to the text share */ }
  try {
    await Share.share({ message });
    return { mode: 'text', copied: false };
  } catch {
    return { mode: 'failed', copied: false }; // the share sheet failed to open; nothing was sent
  }
}
