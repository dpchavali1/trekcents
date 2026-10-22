import { api } from '../api';
import { Bars } from '../charts';
import { ago } from '../format';
import { Card, Failure, Kpi, Loading, Pill } from '../ui';
import { useLoad } from '../useLoad';

const TRENDS: { metric: string; title: string }[] = [
  { metric: 'users_active_1d', title: 'Active users per day' },
  { metric: 'expenses_created', title: 'Expenses added per day' },
  { metric: 'groups_created', title: 'Groups created per day' },
  { metric: 'identities_created', title: 'New sign-in identities per day' },
];

function Trend({ metric, title }: { metric: string; title: string }) {
  const s = useLoad(() => api.series(metric, 30), [metric]);
  return (
    <Card title={title} aside={<span className="muted">30 days</span>}>
      {s.loading ? <Loading /> : s.error ? <Failure error={s.error} /> : <Bars points={s.data!.points} label={title} />}
    </Card>
  );
}

const EXPORT = '/admin-api/v1/insights/export?days=90&metrics=users_active_1d,expenses_created,groups_created,identities_created,users_with_access,groups_live,expenses_live';

function Alerts() {
  const a = useLoad(api.alerts);
  if (a.loading || a.error || !a.data || a.data.alerts.length === 0) return null;
  return (
    <ul className="alerts" aria-label="Alerts">
      {a.data.alerts.map((x) => <li key={x.id} className={`alert ${x.severity}`}><strong>{x.title}</strong><span>{x.detail}</span></li>)}
    </ul>
  );
}

export default function Overview() {
  const o = useLoad(api.overview);
  const h = useLoad(api.health);
  const j = useLoad(api.jobs);
  const lastRun = (name: string) => j.data?.jobs.find((x) => x.job === name);
  const L = o.data?.latest ?? {}, S = o.data?.spark ?? {};
  return (
    <>
      <h1>Overview</h1>
      <p className="muted lead">Aggregate counts only. Users are people in live groups, not registered devices. <a href={EXPORT}>Download 90 days as CSV</a></p>
      <Alerts />
      {o.error ? <Failure error={o.error} /> : null}
      {o.data && Object.keys(L).length === 0 ? <p className="notice">No metrics yet. The first daily run fills this in; until then every figure is empty.</p> : null}
      <div className="kpis">
        <Kpi label="Users in live groups" value={L.users_with_access} series={S.users_with_access} />
        <Kpi label="Active users, 7 days" value={L.users_active_7d} series={S.users_active_7d} />
        <Kpi label="Live groups" value={L.groups_live} series={S.groups_live} />
        <Kpi label="Active groups, 7 days" value={L.groups_active_7d} series={S.groups_active_7d} />
        <Kpi label="Expenses" value={L.expenses_live} series={S.expenses_live} />
        <Kpi label="Sign-in identities" value={L.identities_active} series={S.identities_active} />
        <Kpi label="Push tokens" value={L.push_tokens} series={S.push_tokens} />
        <Kpi label="Open settlements" value={L.settlements_open} series={S.settlements_open} />
        <Kpi label="Pending approvals" value={L.change_requests_pending} series={S.change_requests_pending} />
        <Kpi label="Locked accounts" value={L.accounts_locked} series={S.accounts_locked} warn />
        <Kpi label="Orphaned access rows" value={L.access_rows_orphaned} series={S.access_rows_orphaned} warn hint="rows from deleted groups" />
      </div>

      <div className="grid2">
        {TRENDS.map((t) => <Trend key={t.metric} {...t} />)}
      </div>

      <Card title="System" aside={<button type="button" className="ghost" onClick={() => { h.reload(); j.reload(); }}>Refresh</button>}>
        {h.loading ? <Loading /> : h.error ? <Failure error={h.error} /> : (
          <ul className="status-list">
            <li><Pill ok={h.data!.database.ok}>{h.data!.database.ok ? 'Database up' : 'Database down'}</Pill><span className="muted">{h.data!.database.pingMs} ms ping</span></li>
            <li><Pill ok>Sessions</Pill><span className="muted">{h.data!.sessions.webActive} web, {h.data!.sessions.nativeActive} native active</span></li>
            {(['admin.purge', 'admin.metrics'] as const).map((name) => {
              const r = lastRun(name);
              return <li key={name}><Pill ok={r ? r.ok : false}>{name === 'admin.purge' ? 'Retention purge' : 'Metrics rollup'}</Pill><span className="muted">{r ? `${r.ok ? 'ran' : 'failed'} ${ago(r.startedAt)}` : 'no run recorded yet'}</span></li>;
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
