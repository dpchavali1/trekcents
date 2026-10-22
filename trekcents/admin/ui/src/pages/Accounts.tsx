import { useState } from 'react';
import { api, type AccountView } from '../api';
import { ago, date } from '../format';
import { Card, Failure, Pill } from '../ui';

function Account({ a }: { a: AccountView }) {
  return (
    <Card title={`Account ${a.uid.slice(0, 8)}`} aside={a.locked ? <Pill ok={false}>locked {ago(a.locked.at)}</Pill> : <Pill ok>not locked</Pill>}>
      <p className="muted">uid <code>{a.uid}</code> · {a.device ? `device created ${date(a.device.createdAt)}, last seen ${ago(a.device.lastSeenAt)}` : 'no device record'} · {a.activeSessions.web} web and {a.activeSessions.native} native sessions</p>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Provider</th><th>Email</th><th>Created</th><th>Last sign-in</th><th>State</th></tr></thead>
          <tbody>
            {a.identities.map((i, n) => (
              <tr key={n}><td>{i.provider}</td><td>{i.email ?? '–'}</td><td>{date(i.createdAt)}</td><td>{ago(i.lastLoginAt)}</td><td>{i.disabled ? <Pill ok={false}>disabled</Pill> : <Pill ok>{i.emailVerified ? 'verified' : 'unverified'}</Pill>}</td></tr>
            ))}
            {a.identities.length === 0 ? <tr><td colSpan={5} className="muted">No web identities.</td></tr> : null}
          </tbody>
        </table>
      </div>
      <h3>Groups</h3>
      <ul className="status-list">
        {a.groups.map((g) => <li key={g.groupId}><code>{g.groupId.slice(0, 8)}</code><span className="muted">{g.role}, joined {date(g.joinedAt)}</span></li>)}
        {a.groups.length === 0 ? <li className="muted">No active memberships.</li> : null}
      </ul>
    </Card>
  );
}

export default function Accounts() {
  const [q, setQ] = useState('');
  const [state, setState] = useState<{ loading: boolean; error: unknown; accounts: AccountView[] | null }>({ loading: false, error: null, accounts: null });
  const search = async () => {
    const term = q.trim();
    if (!term) return;
    setState({ loading: true, error: null, accounts: null });
    try { setState({ loading: false, error: null, accounts: (await api.lookupAccount(term.includes('@') ? 'email' : 'uid', term)).accounts }); }
    catch (e) { setState({ loading: false, error: e, accounts: null }); }
  };
  return (
    <>
      <h1>Accounts</h1>
      <p className="muted lead">Exact match on a full email or uid. There is no listing or prefix search on purpose, and each lookup is audited (only a digest of the query is stored).</p>
      <Card title="Look up an account">
        <form className="form" onSubmit={(e) => { e.preventDefault(); void search(); }}>
          <label>Email or uid<input value={q} onChange={(e) => setQ(e.target.value)} maxLength={255} autoComplete="off" spellCheck={false} /></label>
          <button type="submit" disabled={state.loading || !q.trim()}>{state.loading ? 'Looking…' : 'Look up'}</button>
        </form>
      </Card>
      {state.error ? <Failure error={state.error} /> : null}
      {state.accounts && state.accounts.length === 0 ? <p className="muted" role="status">No account matches. Check for typos: partial matches are never shown.</p> : null}
      {state.accounts?.map((a) => <Account key={a.uid} a={a} />)}
    </>
  );
}
