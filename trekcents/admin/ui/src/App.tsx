import { useEffect, useState, type ComponentType } from 'react';
import { api, type Session } from './api';
import Accounts from './pages/Accounts';
import Admins from './pages/Admins';
import DangerZone from './pages/DangerZone';
import Groups from './pages/Groups';
import Growth from './pages/Growth';
import Operations from './pages/Operations';
import Overview from './pages/Overview';
import Security from './pages/Security';
import Support from './pages/Support';
import { useLoad } from './useLoad';

type PageProps = { csrf: string; role: string };
const PAGES: { id: string; label: string; view: ComponentType<PageProps>; needs: string }[] = [
  { id: 'overview', label: 'Overview', view: Overview, needs: 'SUPPORT_READONLY' },
  { id: 'growth', label: 'Growth', view: Growth, needs: 'SUPPORT_READONLY' },
  { id: 'groups', label: 'Groups', view: Groups, needs: 'SUPPORT_READONLY' },
  { id: 'accounts', label: 'Accounts', view: Accounts, needs: 'SUPPORT_READONLY' },
  { id: 'operations', label: 'Operations', view: Operations, needs: 'SUPPORT_READONLY' },
  { id: 'support', label: 'Support', view: Support, needs: 'SUPPORT_READONLY' },
  { id: 'security', label: 'Security and audit', view: Security, needs: 'SECURITY_ADMIN' },
  { id: 'admins', label: 'Admins', view: Admins, needs: 'SECURITY_ADMIN' },
  { id: 'danger', label: 'Danger zone', view: DangerZone, needs: 'OPERATIONS_ADMIN' },
];
const RANK = ['SUPPORT_READONLY', 'SUPPORT_OPERATOR', 'OPERATIONS_ADMIN', 'SECURITY_ADMIN'];

const current = () => PAGES.find((p) => p.id === window.location.hash.slice(2))?.id ?? 'overview';

function Shell({ session }: { session: Session }) {
  const [page, setPage] = useState<string>(current());
  useEffect(() => {
    const on = () => setPage(current());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const visible = PAGES.filter((p) => RANK.indexOf(session.admin.role) >= RANK.indexOf(p.needs));
  const View = (visible.find((p) => p.id === page) ?? visible[0]).view;
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><img src="/favicon.png" alt="" width="28" height="28" /><span>MoniSplit admin</span></div>
        <nav aria-label="Sections">
          {visible.map((p) => <a key={p.id} href={`#/${p.id}`} aria-current={p.id === page ? 'page' : undefined}>{p.label}</a>)}
          <a href="/">Support tools</a>
        </nav>
        <div className="who">
          <span className="env">{session.environment}</span>
          <span className="muted">{session.admin.email}</span>
          <span className="muted">{session.admin.role}</span>
          <button type="button" className="ghost" onClick={() => { void api.logout(session.csrf).finally(() => window.location.assign('/')); }}>Sign out</button>
        </div>
      </aside>
      <main id="main"><View csrf={session.csrf} role={session.admin.role} /></main>
    </div>
  );
}

export default function App() {
  const s = useLoad(api.session);
  if (s.loading) return <p className="center muted" role="status">Checking sign-in…</p>;
  if (s.error || !s.data) {
    return <div className="center"><h1>MoniSplit admin</h1><p>Sign in to continue.</p><a className="button" href="/admin-api/v1/auth/start">Sign in with Google</a></div>;
  }
  return <Shell session={s.data} />;
}
