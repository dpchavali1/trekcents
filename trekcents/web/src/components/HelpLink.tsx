import { Link } from 'react-router';
import { t } from '../i18n';

/** Small "?" link to one Help answer. In a dialog it opens a new tab so the form is kept. */
export function HelpLink({ to, label, newTab }: { to: string; label?: string; newTab?: boolean }) {
  const name = label ?? t('Help');
  return (
    newTab
      // A plain link: the form the person is filling in stays open in this tab.
      ? <a className="help-q" href={`/help#help-${to}`} target="_blank" rel="noopener" aria-label={t('{0} (opens in a new tab)', [name])}><span aria-hidden="true">?</span></a>
      : <Link className="help-q" to={`/help#help-${to}`} aria-label={name}><span aria-hidden="true">?</span></Link>
  );
}
