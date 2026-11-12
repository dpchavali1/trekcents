import { Share } from 'react-native';
import { GET_APP_URL, MONISPLIT_COPY } from '../../brand';
import { reportShareAppFailure } from '../../data/diagnostics';
import { tr } from '../../i18n/index';

// One link only: monisplit.com/get opens the right store for the friend's phone, and chat apps (WhatsApp, Messages,
// Telegram) draw the MoniSplit card from that page's preview tags, so the friend gets a picture and a tappable link
// in one message. An image share can't carry a tappable link on Android, and a QR in a chat can't be scanned with
// the phone showing it; the QR lives on the Show QR screen for sharing in person.
export function shareMessage(): string {
  return `${tr("Try MoniSplit.")} ${tr(MONISPLIT_COPY.promise)}\n${GET_APP_URL}`;
}

/** Opens the share sheet with the message. Returns false when the sheet couldn't open (nothing was sent). */
export async function shareApp(): Promise<boolean> {
  try {
    await Share.share({ message: shareMessage() });
    return true;
  } catch (e) {
    reportShareAppFailure('share_text', e);
    return false;
  }
}
