import { useState } from 'react';
import { api } from '../api';
import { ago, date } from '../format';
import { link, roleName } from '../nav';
import { Card, ConfirmPanel, Failure, IdLink, Kpi, Loading } from '../ui';
import { useLoad } from '../useLoad';

type Pending = { title: string; word: string; path: string; body: Record<string, unknown> };

export default function Security({ csrf }: { csrf: string }) {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState({ action: '', admin: '' });
  const [applied, setApplied] = useState(filter);
  const log = useLoad(() => api.audit(page, applied.action.trim(), applied.admin.trim()), [page, applied.action, applied.admin]);
  const locks = useLoad(api.locks);
  const denials = useLoad(api.signInDenials);
  const admins = useLoad(api.admins);
  const [pending, setPending] = useState<Pending | null>(null);
  const [lockUid, setLockUid] = useState('');
  const emailOf = (id: string | null) => (id ? admins.data?.admins.find((a) => a.id === id)?.email ?? id.slice(0, 8) : 'system');

  return (
    <>
      <h1>Security and audit</h1>
      <p className="muted lead">Who did what, and which accounts are locked. Reading this page is itself audited. Details of each change stay out of this view.</p>
      <Card title="Admin sign-in denials">
        <p className="muted">Recorded by the MoniSplit admin sign-in flow. Cloudflare Access policy blocks are available in Zero Trust logs.</p>
        {denials.loading ? <Loading /> : denials.error ? <Failure error={denials.error} onRetry={denials.reload} /> : (
          <div className="kpis">
            <Kpi label="Last 24 hours" value={denials.data?.last24h} />
            <Kpi label="Last 7 days" value={denials.data?.last7d} />
          </div>
        )}
      </Card>
      <Card title="Locked accounts" aside={<span className="muted">{locks.data?.locks.length ?? 0}</span>}>
        {locks.loading ? <Loading /> : locks.error ? <Failure error={locks.error} /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Account</th><th>Locked</th><th>By</th><th>Reason</th><th>Action</th></tr></thead>
              <tbody>
                {locks.data!.locks.map((l) => (
                  <tr key={l.uid}>
                    <td><IdLink id={l.uid} href={link.account(l.uid)} /></td><td>{date(l.at)} ({ago(l.at)})</td><td>{emailOf(l.by)}</td><td>{l.reasonCode ?? '–'}</td>
                    <td><button type="button" className="ghost" onClick={() => setPending({ title: `Unlock account ${l.uid.slice(0, 8)}`, word: 'UNLOCK', path: '/accounts/unlock', body: { uid: l.uid } })}>Unlock</button></td>
                  </tr>
                ))}
                {locks.data!.locks.length === 0 ? <tr><td colSpan={5} className="muted">No locked accounts.</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
        <form className="form" onSubmit={(e) => { e.preventDefault(); setPending({ title: `Lock account ${lockUid.trim().slice(0, 8)} and end its sessions`, word: 'LOCK', path: '/accounts/lock', body: { uid: lockUid.trim() } }); }}>
          <label>Lock an account by uid<input value={lockUid} onChange={(e) => setLockUid(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <button type="submit" disabled={!lockUid.trim()}>Review lock</button>
        </form>
      </Card>
      {pending ? (
        <ConfirmPanel title={pending.title} word={pending.word} onCancel={() => setPending(null)}
          onConfirm={async (reason) => { await api.act(csrf, pending.path, pending.body, pending.word, reason); setPending(null); setLockUid(''); locks.reload(); }} />
      ) : null}
      <Card title="Audit log">
        <form className="form" onSubmit={(e) => { e.preventDefault(); setPage(0); setApplied(filter); }}>
          <label>Action (exact, for example case.create)<input value={filter.action} onChange={(e) => setFilter({ ...filter, action: e.target.value })} autoComplete="off" /></label>
          <label>Admin id<input value={filter.admin} onChange={(e) => setFilter({ ...filter, admin: e.target.value })} autoComplete="off" /></label>
          <button type="submit">Filter</button>
        </form>
        {log.loading && !log.data ? <Loading /> : log.error ? <Failure error={log.error} /> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>#</th><th>When</th><th>Admin</th><th>Action</th><th>Target</th><th>Reason</th></tr></thead>
                <tbody>
                  {log.data!.rows.map((r) => (
                    <tr key={r.id}>
                      <td>{r.id}</td><td>{new Date(r.at).toISOString().replace('T', ' ').slice(0, 19)}</td><td>{emailOf(r.adminId)}{r.role ? <span className="muted"> {roleName(r.role)}</span> : null}</td>
                      <td><code>{r.action}</code></td><td>{r.targetType ? <>{r.targetType} {r.targetType === 'group' && r.targetId ? <IdLink id={r.targetId} href={link.group(r.targetId)} /> : <code>{r.targetId?.slice(0, 12)}</code>}</> : '–'}</td><td>{r.reasonCode ?? '–'}</td>
                    </tr>
                  ))}
                  {log.data!.rows.length === 0 ? <tr><td colSpan={6} className="muted">No matching entries.</td></tr> : null}
                </tbody>
              </table>
            </div>
            <nav className="pager" aria-label="Pages">
              <button type="button" className="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button>
              <span className="muted">Page {page + 1}</span>
              <button type="button" className="ghost" disabled={!log.data!.hasMore} onClick={() => setPage(page + 1)}>Older</button>
            </nav>
          </>
        )}
      </Card>
    </>
  );
}
