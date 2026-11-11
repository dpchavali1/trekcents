import { useState } from 'react';
import { api } from '../api';
import { Stack } from '../charts';
import { ago, date, num } from '../format';
import { atLeast, link } from '../nav';
import { Badge, Card, Failure, IdLink, Loading } from '../ui';
import { useLoad } from '../useLoad';
import { ActionResult, LinkedCases, NewCase, OnDemand, useConfirmedAction, type PendingAction } from '../workspace';

function Integrity({ id }: { id: string }) {
  const r = useLoad(() => api.groupIntegrity(id), [id]);
  if (r.loading && !r.data) return <Loading />;
  if (r.error || !r.data) return <Failure error={r.error} onRetry={r.reload} />;
  const { result, issues, scanned } = r.data;
  return (
    <>
      <p><Badge tone={result === 'PASS' ? 'ok' : 'bad'}>{result === 'PASS' ? 'No issues' : `${issues.length} issue${issues.length === 1 ? '' : 's'}`}</Badge> <span className="muted">{num(scanned.expenses)} expenses scanned{scanned.truncated ? ' (truncated)' : ''}. Read-only: nothing is repaired.</span></p>
      {issues.length ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Code</th><th>Entity</th><th>Id</th></tr></thead>
            <tbody>{issues.map((i, n) => <tr key={n}><td><code>{i.code}</code></td><td>{i.entityType}</td><td><code>{i.entityId.slice(0, 12)}</code></td></tr>)}</tbody>
          </table>
        </div>
      ) : null}
    </>
  );
}

function Invites({ id, canAct, ask }: { id: string; canAct: boolean; ask: (p: PendingAction) => void }) {
  const r = useLoad(() => api.groupInvites(id), [id]);
  if (r.loading && !r.data) return <Loading />;
  if (r.error || !r.data) return <Failure error={r.error} onRetry={r.reload} />;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Invite</th><th>Role</th><th>Created</th><th>Expires</th><th className="r">Uses</th><th>State</th>{canAct ? <th /> : null}</tr></thead>
        <tbody>
          {r.data.invites.map((i) => (
            <tr key={i.inviteId}>
              <td><code>{i.inviteId.slice(0, 8)}</code></td><td>{i.role}</td><td>{date(i.createdAt)}</td><td>{date(i.expiresAt)}</td><td className="r">{i.uses} / {i.maxUses}</td>
              <td><Badge tone={i.state === 'active' ? 'ok' : 'neutral'}>{i.state}</Badge></td>
              {canAct ? <td className="r">{i.state === 'active' ? <button type="button" className="ghost small" onClick={() => ask({ title: `Revoke invite ${i.inviteId.slice(0, 8)}`, word: 'REVOKE', path: '/groups/invites/revoke', body: { groupId: id, inviteId: i.inviteId }, done: r.reload })}>Revoke</button> : null}</td> : null}
            </tr>
          ))}
          {r.data.invites.length === 0 ? <tr><td colSpan={canAct ? 7 : 6} className="muted">No invites.</td></tr> : null}
        </tbody>
      </table>
    </div>
  );
}

function GroupWorkspace({ id, csrf, role }: { id: string; csrf: string; role: string }) {
  const g = useLoad(() => api.lookupGroup(id), [id]);
  const action = useConfirmedAction(csrf);
  const [casesKey, setCasesKey] = useState(0);
  const canAct = atLeast(role, 'SUPPORT_OPERATOR');
  return (
    <>
      <p><a href="#/groups">← All groups</a></p>
      <h1>Group <code>{id.slice(0, 8)}</code></h1>
      <p className="muted lead">Ids, counts and timestamps only. Names, descriptions and amounts are never shown here.</p>
      {g.loading && !g.data ? <Loading /> : g.error || !g.data ? <Failure error={g.error} onRetry={g.reload} /> : (
        <div className="workspace">
          <Card title="Summary" aside={g.data.counts.members === 0 ? <Badge tone="warn">no members</Badge> : <Badge tone="ok">live</Badge>}>
            <dl className="facts">
              <dt>Group id</dt><dd><code className="select">{g.data.groupId}</code></dd>
              <dt>Currency</dt><dd>{g.data.currency}</dd>
              <dt>Created</dt><dd>{date(g.data.createdAt)}</dd>
              <dt>Last activity</dt><dd>{ago(g.data.lastActivityAt)}</dd>
              <dt>Revision</dt><dd>{g.data.revision} (next seq {g.data.nextSeq})</dd>
              <dt>Claim approval</dt><dd>{g.data.claimApproval ? 'on' : 'off'}</dd>
            </dl>
            <div className="mini-kpis">
              {([['Members', g.data.counts.members], ['Owners', g.data.counts.owners], ['People', g.data.counts.participants], ['Expenses', g.data.counts.expenses], ['Deleted expenses', g.data.counts.deletedExpenses], ['Active invites', g.data.counts.activeInvites]] as const)
                .map(([k, v]) => <div key={k}><span className="muted">{k}</span><strong>{num(v)}</strong></div>)}
            </div>
            <h3>Receipts</h3>
            <Stack parts={Object.entries(g.data.receipts).map(([key, value]) => ({ key, value }))} />
          </Card>
          {atLeast(role, 'OPERATIONS_ADMIN') ? (
            <Card title="Actions">
              <p className="muted">Deletion is previewed first and runs 7 days after it is scheduled.</p>
              <a className="button ghost-link" href={link.deletion(id)}>Preview deletion in the danger zone</a>
            </Card>
          ) : null}
        </div>
      )}
      {action.panel}
      <ActionResult text={action.result} />
      <OnDemand title="Integrity check" label="Run check">{(k) => <Integrity key={k} id={id} />}</OnDemand>
      <OnDemand title="Invites" label="Show invites">{(k) => <Invites key={k} id={id} canAct={canAct} ask={action.ask} />}</OnDemand>
      <Card title="Support cases">
        <LinkedCases groupId={id} reloadKey={casesKey} />
        {canAct ? <details className="inline-form"><summary>Open a case for this group</summary><NewCase csrf={csrf} groupId={id} onCreated={() => setCasesKey(casesKey + 1)} /></details> : null}
      </Card>
    </>
  );
}

function Directory() {
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<'created' | 'activity'>('created');
  const [q, setQ] = useState('');
  const g = useLoad(() => api.groups(page, sort), [page, sort]);
  return (
    <>
      <h1>Groups</h1>
      <p className="muted lead">Ids, sizes and activity only. Names, descriptions and amounts are never shown here.</p>
      <Card title="Open a group">
        <form className="form inline-search" onSubmit={(e) => { e.preventDefault(); if (q.trim()) window.location.hash = link.group(q.trim()); }}>
          <label>Exact group id<input value={q} onChange={(e) => setQ(e.target.value)} maxLength={64} autoComplete="off" spellCheck={false} /></label>
          <button type="submit" disabled={!q.trim()}>Open</button>
        </form>
      </Card>
      <Card title="Directory" aside={
        <label className="inline">Sort
          <select value={sort} onChange={(e) => { setPage(0); setSort(e.target.value as 'created' | 'activity'); }}>
            <option value="created">Newest</option><option value="activity">Recent activity</option>
          </select>
        </label>}>
        {g.loading && !g.data ? <Loading /> : g.error ? <Failure error={g.error} onRetry={g.reload} /> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Group</th><th className="r">Members</th><th className="r">People</th><th className="r">Expenses</th><th>Currency</th><th>Created</th><th>Last activity</th><th>State</th></tr></thead>
                <tbody>
                  {g.data!.groups.map((r) => (
                    <tr key={r.groupId}>
                      <td><IdLink id={r.groupId} href={link.group(r.groupId)} /></td>
                      <td className="r">{num(r.members)}</td><td className="r">{num(r.participants)}</td><td className="r">{num(r.expenses)}</td>
                      <td>{r.currency}</td><td>{date(r.createdAt)}</td><td>{ago(r.lastActivityAt)}</td>
                      <td>{r.deletion ? <Badge tone={r.deletion === 'scheduled' ? 'bad' : 'neutral'}>{r.deletion === 'scheduled' ? 'deletion scheduled' : r.deletion}</Badge> : r.members === 0 ? <Badge tone="warn">no members</Badge> : <Badge tone="ok">live</Badge>}</td>
                    </tr>
                  ))}
                  {g.data!.groups.length === 0 ? <tr><td colSpan={8} className="muted">No groups.</td></tr> : null}
                </tbody>
              </table>
            </div>
            <nav className="pager" aria-label="Pages">
              <button type="button" className="ghost" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
              <span className="muted">Page {page + 1}</span>
              <button type="button" className="ghost" disabled={!g.data!.hasMore} onClick={() => setPage(page + 1)}>Next</button>
            </nav>
          </>
        )}
      </Card>
    </>
  );
}

export default function Groups({ csrf, role, param }: { csrf: string; role: string; param: string | null }) {
  return param ? <GroupWorkspace key={param} id={param} csrf={csrf} role={role} /> : <Directory />;
}
