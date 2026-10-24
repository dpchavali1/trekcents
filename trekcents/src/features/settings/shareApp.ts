import { Share } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { APP_STORE_URL, GET_APP_URL, PLAY_STORE_URL } from '../../brand';
import { SHARE_CARD_BASE64 } from './shareCardData';
import { reportShareAppFailure } from '../../data/diagnostics';
import { tr } from '../../i18n/index';

// The card is English-only (the image is a fixed asset); the text message below follows the app language.
export function shareMessage(): string {
  return `${tr("Try MoniSplit, shared expenses without the work.")}\n${GET_APP_URL}\nAndroid: ${PLAY_STORE_URL}\niPhone: ${APP_STORE_URL}`;
}

// The bundled asset is not usable here: in an Android release build expo-asset's localUri is a bare resource name
// ("URI is not absolute"), so the card is written to the cache from the embedded base64 copy instead.
async function cardUri(): Promise<string> {
  try {
    const dest = new File(Paths.cache, 'MoniSplit.png');
    dest.write(SHARE_CARD_BASE64, { encoding: 'base64' });
    return dest.uri;
  } catch (e) {
    reportShareAppFailure('prepare_card', e);
    throw e;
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
  } catch (e) { reportShareAppFailure('share_image', e); /* any step above failing lands here: fall through to the text share */ }
  try {
    await Share.share({ message });
    return { mode: 'text', copied: false };
  } catch {
    return { mode: 'failed', copied: false }; // the share sheet failed to open; nothing was sent
  }
}
