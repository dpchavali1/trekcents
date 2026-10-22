import { useEffect, useState } from 'react';
import { api, type Session } from './api';
import Groups from './pages/Groups';
import Operations from './pages/Operations';
import Overview from './pages/Overview';
import { useLoad } from './useLoad';

const PAGES = [
  { id: 'overview', label: 'Overview', view: Overview },
  { id: 'groups', label: 'Groups', view: Groups },
  { id: 'operations', label: 'Operations', view: Operations },
] as const;

const current = () => PAGES.find((p) => p.id === window.location.hash.slice(2))?.id ?? 'overview';

function Shell({ session }: { session: Session }) {
  const [page, setPage] = useState<string>(current());
  useEffect(() => {
    const on = () => setPage(current());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const View = PAGES.find((p) => p.id === page)!.view;
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><img src="/favicon.png" alt="" width="28" height="28" /><span>MoniSplit admin</span></div>
        <nav aria-label="Sections">
          {PAGES.map((p) => <a key={p.id} href={`#/${p.id}`} aria-current={p.id === page ? 'page' : undefined}>{p.label}</a>)}
          <a href="/">Support tools</a>
        </nav>
        <div className="who">
          <span className="env">{session.environment}</span>
          <span className="muted">{session.admin.email}</span>
          <span className="muted">{session.admin.role}</span>
          <button type="button" className="ghost" onClick={() => { void api.logout(session.csrf).finally(() => window.location.assign('/')); }}>Sign out</button>
        </div>
      </aside>
      <main id="main"><View /></main>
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
