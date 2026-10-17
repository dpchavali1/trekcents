import { t } from '../i18n';
import { useSession } from './session';

/** Shown when the first session lookup could not reach the server: not signed out, just unknown. */
export function SessionUnavailable() {
  const { refresh } = useSession();
  return (
    <div className="stack" role="alert">
      <p>{t('Could not reach MoniSplit. Check your connection and try again.')}</p>
      <button type="button" className="btn" onClick={() => void refresh()}>{t('Try again')}</button>
    </div>
  );
}
