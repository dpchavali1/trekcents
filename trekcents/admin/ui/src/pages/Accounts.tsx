import { useEffect, useRef, useState } from 'react';
import { api, type AccountGroupRow, type AccountView } from '../api';
import { ago, date } from '../format';
import { atLeast, link } from '../nav';
import { Badge, Card, Failure, IdLink, Loading } from '../ui';
import { useLoad } from '../useLoad';
import { ActionResult, LinkedCases, NewCase, OnDemand, useConfirmedAction, type PendingAction } from '../workspace';

type Ask = (p: PendingAction) => void;

function Sessions({ uid, canAct, ask, onChanged }: { uid: string; canAct: boolean; ask: Ask; onChanged: () => void }) {
  const s = useLoad(() => api.accountSessions(uid), [uid]);
  if (s.loading && !s.data) return <Loading />;
  if (s.error || !s.data) return <Failure error={s.error} onRetry={s.reload} />;
  const done = () => { s.reload(); onChanged(); };
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Kind</th><th>Ref</th><th>Started</th><th>Last used</th>{canAct ? <th /> : null}</tr></thead>
          <tbody>
            {s.data.sessions.map((r) => (
              <tr key={`${r.kind}-${r.ref}`}>
                <td>{r.kind}</td><td><code>{r.ref}</code></td><td>{date(r.createdAt)}</td><td>{ago(r.lastUsedAt)}</td>
                {canAct ? <td className="r"><button type="button" className="ghost small" onClick={() => ask({ title: `Revoke ${r.kind} session ${r.ref}`, word: 'REVOKE', path: '/accounts/sessions/revoke', body: { uid, scope: 'one', ref: r.ref }, done })}>Revoke</button></td> : null}
              </tr>
            ))}
            {s.data.sessions.length === 0 ? <tr><td colSpan={canAct ? 5 : 4} className="muted">No active sessions.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <p className="muted small-text">{s.data.note}</p>
    </>
  );
}

function Sync({ uid }: { uid: string }) {
  const s = useLoad(() => api.accountSync(uid), [uid]);
  if (s.loading && !s.data) return <Loading />;
  if (s.error || !s.data) return <Failure error={s.error} onRetry={s.reload} />;
  const { push, groups, deviceLastSeenAt } = s.data;
  return (
    <>
      <dl className="facts">
        <dt>Device last seen</dt><dd>{ago(deviceLastSeenAt)}</dd>
        <dt>Push</dt><dd>{push.registered ? <Badge tone={push.stale ? 'warn' : 'ok'}>{push.tokens} token{push.tokens === 1 ? '' : 's'}{push.stale ? ', stale' : ''}</Badge> : <Badge tone="warn">not registered</Badge>} <span className="muted">newest {ago(push.newestAt)}</span></dd>
      </dl>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Group</th><th>Role</th><th className="r">Server revision</th><th className="r">Next seq</th><th>Updated</th></tr></thead>
          <tbody>
            {groups.map((g) => <tr key={g.groupId}><td><IdLink id={g.groupId} href={link.group(g.groupId)} /></td><td>{g.role}</td><td className="r">{g.serverRevision}</td><td className="r">{g.nextSeq}</td><td>{ago(g.updatedAt)}</td></tr>)}
            {groups.length === 0 ? <tr><td colSpan={5} className="muted">No memberships.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <p className="muted small-text">Client-side state (pending changes, last sync error) is never collected; ask the user for the diagnostics from their Help screen.</p>
    </>
  );
}

function Account({ a, csrf, role, onChanged }: { a: AccountView; csrf: string; role: string; onChanged: () => void }) {
  const action = useConfirmedAction(csrf);
  const [casesKey, setCasesKey] = useState(0);
  const canAct = atLeast(role, 'SUPPORT_OPERATOR');
  return (
    <div className="workspace">
      <Card title={`Account ${a.uid.slice(0, 8)}`} aside={a.locked ? <Badge tone="bad">locked {ago(a.locked.at)}</Badge> : <Badge tone="ok">active</Badge>}>
        <dl className="facts">
          <dt>uid</dt><dd><code className="select">{a.uid}</code></dd>
          <dt>Device</dt><dd>{a.device ? `created ${date(a.device.createdAt)}, last seen ${ago(a.device.lastSeenAt)}` : 'no device record'}</dd>
          <dt>Sessions</dt><dd>{a.activeSessions.web} web, {a.activeSessions.native} native</dd>
        </dl>
        <h3>Sign-in identities</h3>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Provider</th><th>Email</th><th>Created</th><th>Last sign-in</th><th>State</th></tr></thead>
            <tbody>
              {a.identities.map((i, n) => (
                <tr key={n}><td>{i.provider}</td><td>{i.email ?? '–'}</td><td>{date(i.createdAt)}</td><td>{ago(i.lastLoginAt)}</td><td>{i.disabled ? <Badge tone="bad">disabled</Badge> : <Badge tone={i.emailVerified ? 'ok' : 'neutral'}>{i.emailVerified ? 'verified' : 'unverified'}</Badge>}</td></tr>
              ))}
              {a.identities.length === 0 ? <tr><td colSpan={5} className="muted">No web identities.</td></tr> : null}
            </tbody>
          </table>
        </div>
        <h3>Groups</h3>
        <ul className="status-list">
          {a.groups.map((g) => <li key={g.groupId}><IdLink id={g.groupId} href={link.group(g.groupId)} /><span className="muted">{g.role}, joined {date(g.joinedAt)}</span></li>)}
          {a.groups.length === 0 ? <li className="muted">No active memberships.</li> : null}
        </ul>
      </Card>

      {canAct ? (
        <Card title="Actions">
          <p className="muted">Each action asks for a reason and a typed confirm word, and is written to the audit log.</p>
          <div className="row wrap">
            <button type="button" className="ghost" disabled={action.busy} onClick={() => action.ask({ title: `Sign out every session of ${a.uid.slice(0, 8)}`, word: 'REVOKE', path: '/accounts/sessions/revoke', body: { uid: a.uid, scope: 'all' }, done: onChanged })}>Revoke all sessions</button>
            <button type="button" className="ghost" disabled={action.busy} onClick={() => action.ask({ title: `Clear push tokens of ${a.uid.slice(0, 8)}`, word: 'CLEAR', path: '/accounts/push/clear', body: { uid: a.uid }, done: onChanged })}>Clear push tokens</button>
            {atLeast(role, 'SECURITY_ADMIN') ? (a.locked
              ? <button type="button" className="ghost" disabled={action.busy} onClick={() => action.ask({ title: `Unlock account ${a.uid.slice(0, 8)}`, word: 'UNLOCK', path: '/accounts/unlock', body: { uid: a.uid }, done: onChanged })}>Unlock account</button>
              : <button type="button" className="danger" disabled={action.busy} onClick={() => action.ask({ title: `Lock account ${a.uid.slice(0, 8)} and sign it out everywhere`, word: 'LOCK', path: '/accounts/lock', body: { uid: a.uid }, done: onChanged })}>Lock account</button>) : null}
          </div>
          <p className="muted small-text">Revoking all sessions needs a sign-in within the last 15 minutes. <a href="/admin-api/v1/auth/reauth">Confirm it is you</a></p>
        </Card>
      ) : null}
      {action.panel}
      <ActionResult text={action.result} />

      <OnDemand title="Sessions" label="Show sessions">{(k) => <Sessions key={k} uid={a.uid} canAct={canAct} ask={action.ask} onChanged={onChanged} />}</OnDemand>
      <OnDemand title="Push and sync" label="Run check">{(k) => <Sync key={k} uid={a.uid} />}</OnDemand>
      <Card title="Support cases">
        <LinkedCases uid={a.uid} reloadKey={casesKey} />
        {canAct ? <details className="inline-form"><summary>Open a case for this account</summary><NewCase csrf={csrf} uid={a.uid} onCreated={() => setCasesKey(casesKey + 1)} /></details> : null}
      </Card>
    </div>
  );
}

function membershipState(g: AccountGroupRow) {
  if (g.leftAt !== null) return <Badge tone="neutral">left {date(g.leftAt)}</Badge>;
  if (g.revokedAt !== null) return <Badge tone="warn">removed {date(g.revokedAt)}</Badge>;
  return <Badge tone="ok">active</Badge>;
}

function AccountGroups({ uid }: { uid: string }) {
  const [page, setPage] = useState(0);
  const g = useLoad(() => api.accountGroups(uid, page), [uid, page]);
  if (g.loading && !g.data) return <Loading />;
  if (g.error || !g.data) return <Failure error={g.error} onRetry={g.reload} />;
  return (
    <>
    <div className="table-wrap">
      <table>
        <thead><tr><th>Group</th><th>Name</th><th>Role</th><th>Access</th><th className="r">Members</th><th>Created</th><th>Joined</th></tr></thead>
        <tbody>
          {g.data.groups.map((r) => (
            <tr key={r.groupId}>
              <td><IdLink id={r.groupId} href={link.group(r.groupId)} /></td><td>{r.name ?? <span className="muted">group deleted</span>}</td>
              <td>{r.role}</td><td>{membershipState(r)}</td><td className="r">{r.members}</td>
              <td>{r.createdAt === null ? '–' : date(r.createdAt)}</td><td>{date(r.joinedAt)}</td>
            </tr>
          ))}
          {g.data.groups.length === 0 ? <tr><td colSpan={7} className="muted">Not in any group.</td></tr> : null}
        </tbody>
      </table>
    </div>
    {page > 0 || g.data.hasMore ? (
      <nav className="pager" aria-label="Group pages">
        <button type="button" className="ghost small" disabled={page === 0 || g.loading} onClick={() => setPage(page - 1)}>Newer groups</button>
        <span className="muted">Page {page + 1}</span>
        <button type="button" className="ghost small" disabled={!g.data.hasMore || g.loading} onClick={() => setPage(page + 1)}>Older groups</button>
      </nav>
    ) : null}
    </>
  );
}

function AllAccounts() {
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const l = useLoad(() => api.accountList(page), [page]);
  if (l.loading && !l.data) return <Loading />;
  if (l.error || !l.data) return <Failure error={l.error} onRetry={l.reload} />;
  const { accounts, total, hasMore, pageSize } = l.data;
  return (
    <>
      <p className="muted">{total} sign-in {total === 1 ? 'identity' : 'identities'}, newest first. Groups: active / all, including ones left or removed from.</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Email</th><th>Signed up</th><th>Last sign-in</th><th className="r">Groups</th><th>Account</th><th /></tr></thead>
          <tbody>
            {accounts.map((a) => {
              const key = `${a.uid}-${a.signedUpAt}-${a.email ?? ''}`;
              const isOpen = open === key;
              return [
                <tr key={key}>
                  <td><span className="select">{a.email ?? '–'}</span>{a.disabled ? <> <Badge tone="bad">disabled</Badge></> : null}</td>
                  <td>{date(a.signedUpAt)}</td><td>{ago(a.lastLoginAt)}</td>
                  <td className="r">{a.activeGroups} / {a.allGroups}</td>
                  <td><IdLink id={a.uid} href={link.account(a.uid)} /></td>
                  <td className="r"><button type="button" className="ghost small" aria-expanded={isOpen} disabled={a.allGroups === 0} onClick={() => setOpen(isOpen ? null : key)}>{isOpen ? 'Hide groups' : 'Groups'}</button></td>
                </tr>,
                isOpen ? <tr key={key + '-groups'}><td colSpan={6}><AccountGroups uid={a.uid} /></td></tr> : null,
              ];
            })}
            {accounts.length === 0 ? <tr><td colSpan={6} className="muted">No sign-ups yet.</td></tr> : null}
          </tbody>
        </table>
      </div>
      {page > 0 || hasMore ? (
        <nav className="pager" aria-label="Pages">
          <button type="button" className="ghost" disabled={page === 0} onClick={() => { setOpen(null); setPage(page - 1); }}>Previous</button>
          <span className="muted">Page {page + 1} of {Math.max(1, Math.ceil(total / pageSize))}</span>
          <button type="button" className="ghost" disabled={!hasMore} onClick={() => { setOpen(null); setPage(page + 1); }}>Next</button>
        </nav>
      ) : null}
    </>
  );
}

export default function Accounts({ csrf, role, param }: { csrf: string; role: string; param: string | null }) {
  const [q, setQ] = useState(param ?? '');
  const [state, setState] = useState<{ loading: boolean; error: unknown; accounts: AccountView[] | null; term: string }>({ loading: false, error: null, accounts: null, term: '' });
  // Only the latest lookup may fill the workspace: an earlier one finishing last (Back/Forward between two accounts)
  // would otherwise show, and point the revoke/clear/lock controls at, an account the URL no longer names.
  const latest = useRef(0);
  const search = async (raw: string) => {
    const term = raw.trim();
    if (!term) return;
    const mine = ++latest.current;
    // A refresh of the same term keeps the workspace on screen, so an action's result message is not lost.
    setState((s) => ({ loading: true, error: null, accounts: s.term === term ? s.accounts : null, term }));
    try {
      const { accounts } = await api.lookupAccount(term.includes('@') ? 'email' : 'uid', term);
      if (mine === latest.current) setState({ loading: false, error: null, accounts, term });
    } catch (e) { if (mine === latest.current) setState({ loading: false, error: e, accounts: null, term }); }
  };
  // A link from a group, case or another account opens that uid directly.
  useEffect(() => { if (param) { setQ(param); void search(param); } }, [param]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <h1>Accounts</h1>
      <p className="muted lead">Exact match on a full email or uid, with no prefix search; each lookup is audited (only a digest of the query is stored). Security admins can also list every sign-up with full emails and group names; each page viewed is audited.</p>
      <Card title="Look up an account">
        <form className="form inline-search" onSubmit={(e) => { e.preventDefault(); void search(q); }}>
          <label>Email or uid<input value={q} onChange={(e) => setQ(e.target.value)} maxLength={255} autoComplete="off" spellCheck={false} /></label>
          <button type="submit" disabled={state.loading || !q.trim()}>{state.loading ? 'Looking…' : 'Look up'}</button>
        </form>
      </Card>
      {state.error ? <Failure error={state.error} onRetry={() => void search(state.term)} /> : null}
      {state.accounts && state.accounts.length === 0 ? <p className="muted" role="status">No account matches. Check for typos: partial matches are never shown.</p> : null}
      {state.accounts?.map((a) => <Account key={a.uid} a={a} csrf={csrf} role={role} onChanged={() => void search(state.term)} />)}
      {atLeast(role, 'SECURITY_ADMIN') && !param ? (
        <OnDemand title="All sign-ups (security admin)" label="Show all sign-ups">{(k) => <AllAccounts key={k} />}</OnDemand>
      ) : null}
    </>
  );
}
