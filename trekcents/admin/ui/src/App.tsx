import { useEffect, useState, type ComponentType } from 'react';
import { api, type Session } from './api';
import { atLeast, parseRoute, roleName, type Route } from './nav';
import Accounts from './pages/Accounts';
import Admins from './pages/Admins';
import DangerZone from './pages/DangerZone';
import Groups from './pages/Groups';
import Growth from './pages/Growth';
import WebsiteTrafficPage from './pages/WebsiteTraffic';
import Operations from './pages/Operations';
import Overview from './pages/Overview';
import Security from './pages/Security';
import Support from './pages/Support';
import { useLoad } from './useLoad';

export type PageProps = { csrf: string; role: string; param: string | null };
interface Page { id: string; label: string; view: ComponentType<PageProps>; needs: string }
const SECTIONS: { label: string; pages: Page[] }[] = [
  { label: 'Monitor', pages: [
    { id: 'overview', label: 'Overview', view: Overview, needs: 'SUPPORT_READONLY' },
    { id: 'traffic', label: 'Website traffic', view: WebsiteTrafficPage, needs: 'OPERATIONS_ADMIN' },
    { id: 'growth', label: 'App adoption', view: Growth, needs: 'SUPPORT_READONLY' },
    { id: 'operations', label: 'Operations', view: Operations, needs: 'SUPPORT_READONLY' },
  ] },
  { label: 'Support', pages: [
    { id: 'support', label: 'Cases', view: Support, needs: 'SUPPORT_READONLY' },
    { id: 'accounts', label: 'Accounts', view: Accounts, needs: 'SUPPORT_READONLY' },
    { id: 'groups', label: 'Groups', view: Groups, needs: 'SUPPORT_READONLY' },
  ] },
  { label: 'Administration', pages: [
    { id: 'security', label: 'Security and audit', view: Security, needs: 'SECURITY_ADMIN' },
    { id: 'admins', label: 'Admins', view: Admins, needs: 'SECURITY_ADMIN' },
    { id: 'danger', label: 'Danger zone', view: DangerZone, needs: 'OPERATIONS_ADMIN' },
  ] },
];

const useRoute = (): Route => {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const on = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
};

function Shell({ session }: { session: Session }) {
  const route = useRoute();
  const [menuOpen, setMenuOpen] = useState(false);
  const role = session.admin.role;
  const sections = SECTIONS.map((s) => ({ ...s, pages: s.pages.filter((p) => atLeast(role, p.needs)) })).filter((s) => s.pages.length);
  const visible = sections.flatMap((s) => s.pages);
  const page = visible.find((p) => p.id === route.page) ?? visible[0];
  const View = page.view;
  // Close the phone menu after navigating, and move focus to the page so keyboard and screen-reader users land on it.
  useEffect(() => { setMenuOpen(false); document.getElementById('main')?.focus({ preventScroll: true }); }, [route.page, route.param]);
  return (
    <div className="shell">
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main')?.focus(); }}>Skip to content</a>
      <aside className="side">
        <div className="brand">
          <img src="/favicon.png" alt="" width="28" height="28" /><span>MoniSplit admin</span>
          <span className="env">{session.environment}</span>
          <button type="button" className="ghost menu-toggle" aria-expanded={menuOpen} aria-controls="side-nav" onClick={() => setMenuOpen(!menuOpen)}>{menuOpen ? 'Close' : 'Menu'}</button>
        </div>
        <div id="side-nav" className={`side-body${menuOpen ? ' open' : ''}`}>
          <nav aria-label="Sections">
            {sections.map((s) => (
              <div key={s.label} className="nav-group">
                <span className="nav-label">{s.label}</span>
                {s.pages.map((p) => <a key={p.id} href={`#/${p.id}`} aria-current={p.id === page.id ? 'page' : undefined}>{p.label}</a>)}
              </div>
            ))}
          </nav>
          <div className="who">
            <span className="muted">{session.admin.email}</span>
            <span>{roleName(role)}</span>
            <button type="button" className="ghost" onClick={() => { markAutoSignInTried(); void api.logout(session.csrf).finally(() => window.location.assign('/')); }}>Sign out</button>
          </div>
        </div>
      </aside>
      <main id="main" tabIndex={-1}><View key={page.id} csrf={session.csrf} role={role} param={route.page === page.id ? route.param : null} /></main>
    </div>
  );
}

const ACCESS_LOGIN = '/admin-api/v1/auth/access';
/** An explicit sign-out must stay signed out: mark the automatic sign-in as already tried for this tab. */
function markAutoSignInTried() { try { sessionStorage.setItem('ms-admin-auto-signin', '1'); } catch { /* storage blocked: auto sign-in is off anyway */ } }
/** True if this tab already tried the automatic sign-in (and marks it tried). Storage blocked counts as tried: show the button. */
function autoTried(): boolean {
  try {
    if (sessionStorage.getItem('ms-admin-auto-signin')) return true;
    sessionStorage.setItem('ms-admin-auto-signin', '1');
    return false;
  } catch { return true; }
}

export default function App() {
  const s = useLoad(api.session);
  if (s.loading) return <p className="center muted" role="status">Checking sign-in…</p>;
  if (s.error || !s.data) {
    // Cloudflare Access already signed this browser in: try that once per tab (it falls back to Google when it can't), then show the button.
    if (!autoTried()) { window.location.assign(ACCESS_LOGIN); return <p className="center muted" role="status">Signing in…</p>; }
    return <div className="center"><h1>MoniSplit admin</h1><p>Sign in to continue.</p><a className="button" href={ACCESS_LOGIN}>Sign in</a></div>;
  }
  try { sessionStorage.removeItem('ms-admin-auto-signin'); } catch { /* re-arm the automatic sign-in for when this session ends */ }
  return <Shell session={s.data} />;
}
