import { Link, Outlet } from 'react-router';
import { t, useLanguage } from '../i18n';
import { OfflineBanner } from './OfflineBanner';
import { Preferences } from './Preferences';

export function Layout() {
  useLanguage();
  return (
    <>
      <a className="skip" href="#main">{t('Skip to content')}</a>
      <OfflineBanner />
      <header className="bar">
        <Link to="/" className="brand">TrekCents</Link>
        <Preferences />
      </header>
      <main id="main" tabIndex={-1} className="page">
        <Outlet />
      </main>
    </>
  );
}
