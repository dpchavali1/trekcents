import { useState } from 'react';
import { api, ApiError, REASONS, ROLES, type AdminRow } from '../api';
import { roleName } from '../nav';
import { Card, Failure, Loading, Pill } from '../ui';
import { useLoad } from '../useLoad';

type Pending = { title: string; word: string; path: string; body: Record<string, unknown> };

export default function Admins({ csrf }: { csrf: string }) {
  const a = useLoad(api.admins);
  const [pending, setPending] = useState<Pending | null>(null);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState<string>('OTHER');
  const [message, setMessage] = useState<string | null>(null);
  const [invite, setInvite] = useState({ email: '', role: 'SUPPORT_READONLY' });

  const start = (p: Pending) => { setPending(p); setTyped(''); setMessage(null); };
  const submit = async () => {
    if (!pending) return;
    try {
      await api.act(csrf, pending.path, pending.body, pending.word, reason);
      setPending(null); setMessage('Done.'); a.reload();
    } catch (e) { setMessage(e instanceof ApiError ? e.code : 'The action failed.'); }
  };
  const reauthNeeded = message?.startsWith('Re-authentication');

  return (
    <>
      <h1>Admins</h1>
      <p className="muted lead">Who can use this console. Changes are audited and need a recent sign-in. <a href="/admin-api/v1/auth/reauth">Confirm it is you</a></p>
      {message ? <p className={reauthNeeded || message !== 'Done.' ? 'error' : 'muted'} role="status">{message}{reauthNeeded ? <> <a href="/admin-api/v1/auth/reauth">Confirm it is you</a></> : null}</p> : null}
      <Card title="Current admins">
        {a.loading ? <Loading /> : a.error ? <Failure error={a.error} /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Email</th><th>Role</th><th>State</th><th>Actions</th></tr></thead>
              <tbody>
                {a.data!.admins.map((r: AdminRow) => (
                  <tr key={r.id}>
                    <td>{r.email}</td>
                    <td>
                      <select aria-label={`Role for ${r.email}`} value={r.role} onChange={(e) => start({ title: `Change ${r.email} to ${roleName(e.target.value)}`, word: 'CHANGE', path: '/admins/role', body: { adminId: r.id, role: e.target.value } })}>
                        {ROLES.map((x) => <option key={x} value={x}>{roleName(x)}</option>)}
                      </select>
                    </td>
                    <td>{r.disabled ? <Pill ok={false}>disabled</Pill> : r.bound ? <Pill ok>active</Pill> : <Pill ok={false}>invited, not signed in</Pill>}</td>
                    <td><button type="button" className="ghost" onClick={() => start(r.disabled
                      ? { title: `Re-enable ${r.email}`, word: 'ENABLE', path: '/admins/enable', body: { adminId: r.id } }
                      : { title: `Disable ${r.email} and end their sessions`, word: 'DISABLE', path: '/admins/disable', body: { adminId: r.id } })}>{r.disabled ? 'Enable' : 'Disable'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Invite an admin">
        <form className="form" onSubmit={(e) => { e.preventDefault(); start({ title: `Invite ${invite.email} as ${roleName(invite.role)}`, word: 'INVITE', path: '/admins/invite', body: { email: invite.email, role: invite.role } }); }}>
          <label>Email<input type="email" required maxLength={255} value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} autoComplete="off" /></label>
          <label>Role<select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>{ROLES.map((x) => <option key={x} value={x}>{roleName(x)}</option>)}</select></label>
          <button type="submit">Review invite</button>
        </form>
        <p className="muted">The person signs in with the Google account that has this email; the first sign-in binds it.</p>
      </Card>
      {pending ? (
        <Card title="Confirm">
          <form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
            <p><strong>{pending.title}</strong></p>
            <label>Reason<select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            <label>Type {pending.word} to continue<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
            <div className="row"><button type="submit" disabled={typed !== pending.word}>Confirm</button><button type="button" className="ghost" onClick={() => { setPending(null); a.reload(); }}>Cancel</button></div>
          </form>
        </Card>
      ) : null}
    </>
  );
}
