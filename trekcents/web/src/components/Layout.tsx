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
        <div className="bar-inner">
          <Link to="/" className="brand"><span className="brand-mark" aria-hidden="true">M</span><span>MoniSplit<small>{t('Shared expenses, made simple')}</small></span></Link>
          <Preferences />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="page">
        <Outlet />
      </main>
    </>
  );
}
