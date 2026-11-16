import { api } from '../api';
import { ago } from '../format';
import { Badge, Card, Failure, Freshness, Kpi, Loading, Pill } from '../ui';
import { useLoad } from '../useLoad';

const JOB_LABELS = {
  'admin.purge': 'Retention purge',
  'admin.metrics': 'Metrics rollup',
  'admin.audit-checkpoint': 'Audit checkpoint',
};

const EXPORT = '/admin-api/v1/insights/export?days=90&metrics=users_active_1d,expenses_created,groups_created,identities_created,users_with_access,groups_live,expenses_live';

export default function Overview() {
  const o = useLoad(api.overview);
  const a = useLoad(api.alerts);
  const c = useLoad(() => api.cases('open'));
  const h = useLoad(api.health);
  const j = useLoad(api.jobs);
  const lastRun = (name: string) => j.data?.jobs.find((x) => x.job === name);
  const rollup = lastRun('admin.metrics');
  const L = o.data?.latest ?? {}, S = o.data?.spark ?? {};
  const alerts = a.data?.alerts ?? [];
  const attention = alerts.filter((x) => x.severity !== 'info').length;
  const openCases = c.data?.cases.length;
  const refresh = () => { o.reload(); a.reload(); c.reload(); h.reload(); j.reload(); };
  return (
    <>
      <div className="page-head">
        <h1>Overview</h1>
        <Freshness at={o.loadedAt} onRefresh={refresh} loading={o.loading || a.loading} />
      </div>
      <p className="muted lead">
        Aggregate counts only. Daily metrics {rollup ? <>were last computed {ago(rollup.startedAt)}{rollup.ok ? '' : ' (that run failed)'}</> : 'have not been computed yet'}; changes compare the latest day with the day before.
      </p>
      {o.error ? <Failure error={o.error} onRetry={o.reload} /> : null}
      {o.data && Object.keys(L).length === 0 ? <p className="notice">No metrics yet. The first daily run fills this in; until then every figure is empty.</p> : null}

      <div className="kpis kpis-lead">
        <Kpi label="Active users, 7 days" value={L.users_active_7d} series={S.users_active_7d} good="up" />
        <Kpi label="Active groups, 7 days" value={L.groups_active_7d} series={S.groups_active_7d} good="up" />
        <Kpi label="Open support cases" value={openCases} href="#/support" hint={c.error ? 'could not load' : openCases === 50 ? 'showing the newest 50' : 'open the queue'} warn />
        <Kpi label="Alerts needing attention" value={a.data && !a.error ? attention : undefined} hint={a.error ? 'could not load alerts' : !a.data ? 'loading alerts' : attention ? 'see below' : 'all clear'} warn />
      </div>

      <section aria-label="Alerts" className="alerts-wrap">
        {a.loading && !a.data ? <Loading /> : a.error ? <Failure error={a.error} onRetry={a.reload} /> : alerts.length === 0 ? null : (
          <ul className="alerts">
            {alerts.map((x) => <li key={x.id} className={`alert ${x.severity}`}><strong><Badge tone={x.severity === 'critical' ? 'bad' : x.severity === 'warning' ? 'warn' : 'neutral'}>{x.severity}</Badge> {x.title}</strong><span>{x.detail}</span></li>)}
          </ul>
        )}
      </section>

      <Card title="System">
        {h.loading && !h.data ? <Loading /> : h.error ? <Failure error={h.error} onRetry={h.reload} /> : (
          <ul className="status-list">
            <li><Pill ok={h.data!.database.ok}>{h.data!.database.ok ? 'Database up' : 'Database down'}</Pill><span className="muted">{h.data!.database.pingMs} ms ping</span></li>
            <li><Badge tone="neutral">Sessions</Badge><span className="muted">{h.data!.sessions.webActive} web, {h.data!.sessions.nativeActive} native active</span></li>
            {Object.entries(JOB_LABELS).map(([name, label]) => {
              const r = lastRun(name);
              return <li key={name}><Badge tone={r ? (r.ok ? 'ok' : 'bad') : 'warn'}>{label}</Badge><span className="muted">{r ? `${r.ok ? 'ran' : 'failed'} ${ago(r.startedAt)}` : j.error ? 'could not load job history' : 'no run recorded yet'}</span></li>;
            })}
          </ul>
        )}
      </Card>

      <details className="more">
        <summary>All metrics</summary>
        <div className="kpis">
          <Kpi label="Users in live groups" value={L.users_with_access} series={S.users_with_access} good="up" />
          <Kpi label="Live groups" value={L.groups_live} series={S.groups_live} good="up" />
          <Kpi label="Expenses" value={L.expenses_live} series={S.expenses_live} good="up" />
          <Kpi label="Sign-in identities" value={L.identities_active} series={S.identities_active} good="up" />
          <Kpi label="Push tokens" value={L.push_tokens} series={S.push_tokens} />
          <Kpi label="Open settlements" value={L.settlements_open} series={S.settlements_open} />
          <Kpi label="Pending approvals" value={L.change_requests_pending} series={S.change_requests_pending} />
          <Kpi label="Locked accounts" value={L.accounts_locked} series={S.accounts_locked} warn good="down" />
          <Kpi label="Orphaned access rows" value={L.access_rows_orphaned} series={S.access_rows_orphaned} warn good="down" hint="rows from deleted groups" />
        </div>
        <p className="muted">Daily trends are on <a href="#/growth">App adoption</a>. <a href={EXPORT}>Download 90 days as CSV</a></p>
      </details>
    </>
  );
}
