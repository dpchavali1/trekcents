import { Link } from 'react-router';
import { t, useLanguage } from '../i18n';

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
