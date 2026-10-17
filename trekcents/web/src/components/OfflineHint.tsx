import { t } from '../i18n';
import { Icon } from './Icon';
import { useOnline } from './useOnline';

/** Props for a button that needs the network: aria-disabled (still focusable) pointing at the visible reason. */
export const offlineProps = (online: boolean, reasonId: string) =>
  online ? {} : { 'aria-disabled': true as const, 'aria-describedby': reasonId };

/** Visible reason shown only while offline; pair it with offlineProps and ignore the click in the handler. */
export function OfflineReason({ id }: { id: string }) {
  if (useOnline()) return null;
  return <p id={id} className="offline-reason" role="status"><Icon name="cloud-off" size={16} /> {t('You are offline. Reconnect to do this.')}</p>;
}
