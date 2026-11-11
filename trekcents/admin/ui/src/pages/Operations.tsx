import { Fragment, useState } from 'react';
import { api } from '../api';
import { Stack } from '../charts';
import { ago, num } from '../format';
import { atLeast, link } from '../nav';
import { Card, ConfirmPanel, Failure, IdLink, Loading, Pill } from '../ui';
import { useLoad } from '../useLoad';

function Integrity() {
  const s = useLoad(api.integrity);
  return (
    <Card title="Data integrity" aside={<button type="button" className="ghost" onClick={s.reload}>Re-run</button>}>
      {s.loading ? <Loading /> : s.error ? <Failure error={s.error} /> : (
        <>
          <ul className="status-list">
            <li><Pill ok={s.data!.groupsWithIssues === 0}>{s.data!.groupsWithIssues === 0 ? 'All groups pass' : `${s.data!.groupsWithIssues} groups with issues`}</Pill><span className="muted">{s.data!.groupsChecked} checked{s.data!.truncated ? ' (first 200)' : ''}</span></li>
            <li><Pill ok={s.data!.orphanRows === 0}>{s.data!.orphanRows} orphaned rows</Pill><span className="muted">left behind by groups that no longer exist (see Orphaned group data below)</span></li>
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

type Pending = { title: string; word: string; path: string; done: (out: unknown) => string };

/**
 * Manual housekeeping (docs/ADMIN_HOUSEKEEPING_PLAN.md). Each check is a counted read first; acting needs the typed word and
 * a reason, and is audited. Orphan cleanup also needs a recent sign-in.
 */
function Housekeeping({ csrf }: { csrf: string }) {
  const [purgeRuns, setPurgeRuns] = useState(0);
  const purge = useLoad(() => (purgeRuns ? api.maintenanceDryRun() : Promise.resolve(null)), [purgeRuns]);
  const orphans = useLoad(api.orphans);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const counts = (rec: Record<string, number>) => (
    <dl className="facts">{Object.entries(rec).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{num(v)}</dd></Fragment>)}</dl>
  );
  const total = (rec: Record<string, number>) => Object.values(rec).reduce((a, b) => a + b, 0);
  return (
    <>
      <Card title="Orphaned group data" aside={<button type="button" className="ghost small" onClick={orphans.reload}>Recount</button>}>
        <p className="muted">Rows whose group no longer exists. Nothing in the app can reach them, and orphaned receipts keep their photos stored. New ones point to a bug: report it before cleaning. Cleaning needs a recent sign-in (<a href="/admin-api/v1/auth/reauth">Confirm it is you</a>).</p>
        {orphans.loading ? <Loading /> : orphans.error ? <Failure error={orphans.error} onRetry={orphans.reload} /> : orphans.data!.total === 0 ? <p><Pill ok>None</Pill></p> : (
          <>
            {counts(orphans.data!.counts)}
            <button type="button" onClick={() => setPending({ title: `Permanently delete ${num(orphans.data!.total)} orphaned rows`, word: 'CLEAN', path: '/maintenance/orphans/clean',
              done: (o) => `Removed ${num((o as { total: number }).total)} rows. Their receipt photos go on the next daily receipt sweep.` })}>Clean up</button>
          </>
        )}
      </Card>
      <Card title="Retention purge" aside={<button type="button" className="ghost small" onClick={() => setPurgeRuns(purgeRuns + 1)}>{purgeRuns ? 'Dry run again' : 'Dry run'}</button>}>
        <p className="muted">Runs daily at 03:37 UTC: old audit rows, closed cases past retention, expired admin sessions and keys. Run it now if the last run failed or is overdue.</p>
        {purgeRuns ? (purge.loading ? <Loading /> : purge.error ? <Failure error={purge.error} onRetry={purge.reload} /> : counts(purge.data?.wouldRemove ?? {})) : null}
        <button type="button" className="ghost" onClick={() => setPending({ title: 'Run the retention purge now', word: 'PURGE', path: '/maintenance/purge/run',
          done: (o) => `Purge removed ${num(total((o as { removed: Record<string, number> }).removed))} rows.` })}>Run purge now</button>
      </Card>
      {message ? <p className="notice" role="status">{message}</p> : null}
      {pending ? (
        <ConfirmPanel title={pending.title} word={pending.word} onCancel={() => setPending(null)}
          onConfirm={async (reason) => {
            const out = await api.act(csrf, pending.path, {}, pending.word, reason);
            setMessage(pending.done(out)); setPending(null); orphans.reload(); if (purgeRuns) purge.reload();
          }} />
      ) : null}
    </>
  );
}

export default function Operations({ role, csrf }: { role: string; csrf: string }) {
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
        <Card title="Cleanup counters">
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
      {atLeast(role, 'OPERATIONS_ADMIN') ? <Housekeeping csrf={csrf} /> : null}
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
