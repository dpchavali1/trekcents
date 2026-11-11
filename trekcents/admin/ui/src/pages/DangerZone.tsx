import { useEffect, useState } from 'react';
import { api, ApiError, type DeletionPreview } from '../api';
import { date, num } from '../format';
import { Card, ConfirmPanel, Failure, Loading, Pill } from '../ui';
import { useLoad } from '../useLoad';

type Pending = { title: string; word: string; path: string; body: Record<string, unknown> };

export default function DangerZone({ csrf, param }: { csrf: string; param: string | null }) {
  const list = useLoad(api.deletions);
  const [groupId, setGroupId] = useState('');
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const look = async (id = groupId) => {
    setPreview(null); setMessage(null);
    try { setPreview(await api.deletionPreview(id.trim())); } catch (e) { setMessage(e instanceof ApiError && e.status === 404 ? 'No such group.' : 'Could not preview that group.'); }
  };

  // Arriving from a group workspace previews that group (a read; scheduling still needs the typed confirm).
  useEffect(() => { if (param) { setGroupId(param); void look(param); } }, [param]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <>
      <h1>Danger zone</h1>
      <p className="muted lead">Group deletion runs 7 days after it is scheduled and can be cancelled until then. Scheduling needs a recent sign-in and the group id typed in full. <a href="/admin-api/v1/auth/reauth">Confirm it is you</a></p>
      <Card title="Scheduled and past deletions">
        {list.loading ? <Loading /> : list.error ? <Failure error={list.error} /> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Group</th><th>Status</th><th>Scheduled</th><th>Runs after</th><th>Reason</th><th>Action</th></tr></thead>
              <tbody>
                {list.data!.deletions.map((d) => (
                  <tr key={d.groupId}>
                    <td><code>{d.groupId.slice(0, 8)}</code></td><td><Pill ok={d.status !== 'scheduled'}>{d.status}</Pill></td><td>{date(d.scheduledAt)}</td><td>{date(d.executeAfter)}</td><td>{d.reasonCode}</td>
                    <td>{d.status === 'scheduled' ? <button type="button" className="ghost" onClick={() => setPending({ title: `Cancel the deletion of ${d.groupId.slice(0, 8)}`, word: 'CANCEL', path: '/groups/deletion/cancel', body: { groupId: d.groupId } })}>Cancel</button> : null}</td>
                  </tr>
                ))}
                {list.data!.deletions.length === 0 ? <tr><td colSpan={6} className="muted">Nothing scheduled.</td></tr> : null}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title="Schedule a group deletion">
        <form className="form" onSubmit={(e) => { e.preventDefault(); void look(); }}>
          <label>Group id<input value={groupId} onChange={(e) => setGroupId(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <button type="submit" disabled={!groupId.trim()}>Preview</button>
        </form>
        {message ? <p className="error" role="alert">{message}</p> : null}
        {preview ? (
          <>
            <h3>What would be removed</h3>
            <ul className="status-list">
              {Object.entries(preview.counts).map(([k, v]) => <li key={k}><span>{k}</span><strong>{num(v)}</strong></li>)}
            </ul>
            {preview.schedule?.status === 'scheduled' ? <p className="notice">Already scheduled. Cancel it from the list above first.</p>
              : <button type="button" onClick={() => setPending({ title: `Delete group ${preview.groupId} and all its data after 7 days`, word: preview.groupId, path: '/groups/deletion/schedule', body: { groupId: preview.groupId } })}>Schedule deletion</button>}
          </>
        ) : null}
      </Card>
      {pending ? (
        <ConfirmPanel title={pending.title} word={pending.word} onCancel={() => setPending(null)}
          onConfirm={async (reason) => { await api.act(csrf, pending.path, pending.body, pending.word, reason); setPending(null); setPreview(null); setGroupId(''); list.reload(); }} />
      ) : null}
    </>
  );
}
