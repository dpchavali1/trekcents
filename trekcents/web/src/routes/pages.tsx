import { Link, useParams } from 'react-router';
import { t, useLanguage } from '../i18n';

export function Home() {
  useLanguage();
  return (
    <section className="card stack">
      <h1>{t('Your groups')}</h1>
      <p>{t('Your groups will appear here once you sign in.')}</p>
      <Link className="btn" to="/sign-in">{t('Sign in')}</Link>
    </section>
  );
}

export function SignIn() {
  useLanguage();
  return (
    <section className="card stack">
      <h1>{t('Sign in')}</h1>
      <p>{t('Sign-in is coming soon.')}</p>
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
