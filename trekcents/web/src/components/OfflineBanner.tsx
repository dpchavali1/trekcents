import { t, useLanguage } from '../i18n';
import { Icon } from './Icon';
import { useOnline } from './useOnline';

export function OfflineBanner() {
  useLanguage();
  if (useOnline()) return null;
  return <div role="status" className="banner"><Icon name="cloud-off" size={16} /> {t("You're offline. Showing what was last loaded; changes can't be saved until you reconnect.")}</div>;
}
