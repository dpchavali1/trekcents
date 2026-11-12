import { useEffect, useRef, useState } from 'react';
import { BrandMark } from './BrandMark';
import { BrandWordmark } from './BrandWordmark';
import { Link, Outlet, useLocation } from 'react-router';
import { useSession } from '../auth/session';
import { signedInAs } from '../auth/signedInAs';
import { MONISPLIT_COPY } from '../../../src/brand';
import { t, useLanguage } from '../i18n';
import { OfflineBanner } from './OfflineBanner';
import { Preferences } from './Preferences';
import { useDocumentTitle } from './useDocumentTitle';
import { usePageMeta } from './usePageMeta';

const PAGE_TITLES: [RegExp, string][] = [
  [/^\/account$/, 'Account'], [/^\/help$/, 'Help'], [/^\/sign-in$/, 'Sign in'], [/^\/link$/, 'Link my phone'],
  [/^\/recover$/, 'Recover your groups on a new phone'], [/^\/join\//, 'Join a group'],
];

/** On a route change, move focus to the page heading so keyboard and screen-reader users start at the top of the new page. */
function useFocusHeading(pathname: string, skip: boolean) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (skip) return;
    const main = document.getElementById('main');
    if (!main) return;
    const focusH1 = () => {
      const h1 = main.querySelector('h1');
      if (!h1) return false;
      if (document.activeElement?.closest('input, textarea, select, [role="dialog"]')) return true;
      h1.tabIndex = -1; h1.focus();
      return true;
    };
    if (focusH1()) return;
    // Lazy pages and group data arrive after the route changes: wait for the heading, but not forever.
    const mo = new MutationObserver(() => { if (focusH1()) mo.disconnect(); });
    mo.observe(main, { childList: true, subtree: true });
    const stop = setTimeout(() => mo.disconnect(), 4000);
    return () => { mo.disconnect(); clearTimeout(stop); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
}

/** Avatar button with a small menu: who you are signed in as, the Account page, and Sign out. */
function AccountMenu() {
  const { state, signOut } = useSession();
  const ref = useRef<HTMLDetailsElement>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const away = (e: Event) => { if (el.open && !el.contains(e.target as Node)) el.open = false; };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && el.open) { el.open = false; el.querySelector('summary')?.focus(); } };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [state.status]);
  if (state.status !== 'in') return null;
  const { session } = state;
  const who = session.email ?? session.uid;
  return (
    <details className="account-menu" ref={ref}>
      <summary aria-label={t('Account menu')}><span className="avatar" aria-hidden="true">{who.trim().slice(0, 1).toLocaleUpperCase()}</span></summary>
      <div className="menu-panel">
        <p className="menu-who">{signedInAs(session)}</p>
        <Link className="menu-item" to="/account" onClick={() => { if (ref.current) ref.current.open = false; }}>{t('Account')}</Link>
        <button type="button" className="menu-item" disabled={busy} onClick={() => {
          setBusy(true); setError(false);
          void signOut().catch(() => setError(true)).finally(() => setBusy(false));
        }}>{t('Sign out')}</button>
        {error && <p role="alert" className="error">{t('Could not sign out. Check your connection and try again.')}</p>}
      </div>
    </details>
  );
}

export function Layout() {
  useLanguage();
  const { pathname, hash } = useLocation();
  const { state } = useSession();
  const isGroup = /^\/groups\//.test(pathname);
  const fixed = PAGE_TITLES.find(([re]) => re.test(pathname))?.[1];
  const known = pathname === '/' || fixed !== undefined || isGroup;
  // The group page sets its own title once it knows the group's name.
  useDocumentTitle(isGroup ? null : fixed ? t(fixed) : pathname === '/' ? (state.status === 'in' ? t('Your groups') : '') : known ? '' : t('Page not found'));
  usePageMeta(pathname);
  useFocusHeading(pathname, hash !== '');
  return (
    <>
      <a className="skip" href="#main">{t('Skip to content')}</a>
      <OfflineBanner />
      <header className="bar">
        <div className="bar-inner">
          <Link to="/" className="brand"><BrandMark /><span><BrandWordmark compact /><small>{t(MONISPLIT_COPY.promise)}</small></span></Link>
          <div className="bar-tools">
            <Preferences />
            <AccountMenu />
          </div>
        </div>
      </header>
      <main id="main" tabIndex={-1} className="page">
        <Outlet />
      </main>
      <footer className="site-footer">
        <nav aria-label={t('Footer')}>
          <Link className="link" to="/help">{t('Help')}</Link>
          <a className="link" href="/privacy">{t('Privacy policy')}</a>
          <a className="link" href="/get">{t('Get the app')}</a>
          <a className="link" href="mailto:support@monisplit.com">{t('Contact us')}</a>
        </nav>
        <p>{t('MoniSplit never moves money; it only keeps the record.')}</p>
      </footer>
    </>
  );
}
