import { Link, useParams } from 'react-router';
import { useSession } from '../auth/session';
import { t, useLanguage } from '../i18n';

export function Home() {
  useLanguage();
  const { state, signOut } = useSession();
  if (state.status === 'loading') return <p aria-live="polite">{t('Loading…')}</p>;
  if (state.status === 'out') {
    return (
      <section className="card stack">
        <h1>{t('Your groups')}</h1>
        <p>{t('Your groups will appear here once you sign in.')}</p>
        <Link className="btn" to="/sign-in">{t('Sign in')}</Link>
      </section>
    );
  }
  return (
    <section className="card stack">
      <h1>{t('Your groups')}</h1>
      <p>{t('Signed in as {0}', [state.session.email ?? state.session.uid])}</p>
      <button type="button" className="btn secondary" onClick={() => void signOut()}>{t('Sign out')}</button>
    </section>
  );
}

// The token is read only to route; it is never rendered, logged or put in the title.
export function Join() {
  useLanguage();
  useParams();
  return (
    <section className="card stack">
      <h1>{t('Join a group')}</h1>
      <p>{t('Opening your invite…')}</p>
    </section>
  );
}

export function NotFound() {
  useLanguage();
  return (
    <section className="card stack">
      <h1>{t('Page not found')}</h1>
      <p>{t("That page doesn't exist. Check the link or go back home.")}</p>
      <Link className="btn" to="/">{t('Go home')}</Link>
    </section>
  );
}
