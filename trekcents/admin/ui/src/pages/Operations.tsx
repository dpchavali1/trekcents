import { Fragment, useState } from 'react';
import { api } from '../api';
import { Stack } from '../charts';
import { ago, num } from '../format';
import { atLeast, link } from '../nav';
import { Card, Failure, IdLink, Loading, Pill } from '../ui';
import { useLoad } from '../useLoad';

function Integrity() {
  const s = useLoad(api.integrity);
  return (
    <Card title="Data integrity" aside={<button type="button" className="ghost" onClick={s.reload}>Re-run</button>}>
      {s.loading ? <Loading /> : s.error ? <Failure error={s.error} /> : (
        <>
          <ul className="status-list">
            <li><Pill ok={s.data!.groupsWithIssues === 0}>{s.data!.groupsWithIssues === 0 ? 'All groups pass' : `${s.data!.groupsWithIssues} groups with issues`}</Pill><span className="muted">{s.data!.groupsChecked} checked{s.data!.truncated ? ' (first 200)' : ''}</span></li>
            <li><Pill ok={s.data!.orphanAccessRows === 0}>{s.data!.orphanAccessRows} orphaned access rows</Pill><span className="muted">left behind by groups that no longer exist</span></li>
          </ul>
          {Object.keys(s.data!.byCode).length ? <ul className="legend">{Object.entries(s.data!.byCode).map(([k, v]) => <li key={k}><code>{k}</code> <strong>{v}</strong></li>)}</ul> : null}
          {s.data!.affected.length ? <details><summary>Affected groups</summary><ul className="plain">{s.data!.affected.map((a) => <li key={a.groupId}><IdLink id={a.groupId} href={link.group(a.groupId)} /> {a.codes.join(', ')}</li>)}</ul></details> : null}
        </>
      )}
    </Card>
  );
}

function AuditChain() {
  const v = useLoad(api.auditVerify);
  return (
    <Card title="Audit log integrity" aside={<button type="button" className="ghost" onClick={v.reload}>Verify again</button>}>
      {v.loading ? <Loading /> : v.error ? <Failure error={v.error} /> : (
        <ul className="status-list">
          <li><Pill ok={v.data!.ok}>{v.data!.ok ? 'Chain intact' : `Broken${v.data!.firstBadId ? ` at row ${v.data!.firstBadId}` : ''}`}</Pill><span className="muted">{num(v.data!.rowsChecked)} rows re-hashed{v.data!.truncated ? ' (capped)' : ''}</span></li>
          <li><Pill ok={v.data!.checkpoint ? v.data!.checkpoint.ok : true}>{v.data!.checkpoint ? (v.data!.checkpoint.ok ? 'Matches last checkpoint' : 'Differs from last checkpoint') : 'No checkpoint yet'}</Pill><span className="muted">daily snapshot of the log's tail</span></li>
        </ul>
      )}
    </Card>
  );
}

/** What the daily retention purge would remove right now. Nothing changes; the read is audited. */
function PurgeDryRun() {
  const [runs, setRuns] = useState(0);
  const r = useLoad(() => (runs ? api.maintenanceDryRun() : Promise.resolve(null)), [runs]);
  return (
    <Card title="Retention purge dry run" aside={<button type="button" className="ghost small" onClick={() => setRuns(runs + 1)}>{runs ? 'Run again' : 'Run dry run'}</button>}>
      {!runs ? <p className="muted">Shows what the daily purge would delete. Changes nothing.</p>
        : r.loading ? <Loading /> : r.error ? <Failure error={r.error} onRetry={r.reload} /> : (
          <dl className="facts">
            {Object.entries(r.data?.wouldRemove ?? {}).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{typeof v === 'number' ? num(v) : String(v)}</dd></Fragment>)}
          </dl>
        )}
    </Card>
  );
}

export default function Operations({ role }: { role: string }) {
  const h = useLoad(api.health);
  const j = useLoad(api.jobs);
  return (
    <>
      <h1>Operations</h1>
      <p className="muted lead">Background jobs, receipt pipeline and data hygiene.</p>
      <div className="grid2">
        <Card title="Receipt pipeline">
          {h.loading ? <Loading /> : h.error ? <Failure error={h.error} /> : <Stack parts={Object.entries(h.data!.receipts).map(([key, value]) => ({ key, value }))} />}
        </Card>
        <Card title="Housekeeping">
          {h.loading ? <Loading /> : h.error ? <Failure error={h.error} /> : (
            <dl className="facts">
              <dt>Expired auth flows</dt><dd>{num(h.data!.cleanup.expiredAuthFlows)}</dd>
              <dt>Rate-limit rows</dt><dd>{num(h.data!.cleanup.rateLimitRows)}</dd>
              <dt>Admin audit rows</dt><dd>{num(h.data!.adminAudit.rows)}</dd>
              <dt>Last admin action</dt><dd>{ago(h.data!.adminAudit.lastAt)}</dd>
            </dl>
          )}
        </Card>
      </div>
      {atLeast(role, 'OPERATIONS_ADMIN') ? <Integrity /> : null}
      {atLeast(role, 'OPERATIONS_ADMIN') ? <PurgeDryRun /> : null}
      {atLeast(role, 'SECURITY_ADMIN') ? <AuditChain /> : null}
      <Card title="Job history" aside={<button type="button" className="ghost" onClick={j.reload}>Refresh</button>}>
        {j.loading ? <Loading /> : j.error ? <Failure error={j.error} /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Job</th><th>Result</th><th>Started</th><th className="r">Duration</th><th>Counts</th></tr></thead>
              <tbody>
                {j.data!.jobs.map((r, i) => (
                  <tr key={i}>
                    <td><code>{r.job}</code></td><td><Pill ok={r.ok}>{r.ok ? 'ok' : 'failed'}</Pill></td><td>{ago(r.startedAt)}</td><td className="r">{r.durationMs} ms</td>
                    <td className="muted">{Object.entries(r.detail).map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</td>
                  </tr>
                ))}
                {j.data!.jobs.length === 0 ? <tr><td colSpan={5} className="muted">No runs recorded yet. The admin cron runs daily at 03:37 UTC.</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
