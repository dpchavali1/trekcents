import { useState } from 'react';
import { api } from '../api';
import { ago, date, num } from '../format';
import { Card, Failure, Loading, Pill } from '../ui';
import { useLoad } from '../useLoad';

export default function Groups() {
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<'created' | 'activity'>('created');
  const g = useLoad(() => api.groups(page, sort), [page, sort]);
  return (
    <>
      <h1>Groups</h1>
      <p className="muted lead">Ids, sizes and activity only. Names, descriptions and amounts are never shown here.</p>
      <Card title="Directory" aside={
        <label className="inline">Sort
          <select value={sort} onChange={(e) => { setPage(0); setSort(e.target.value as 'created' | 'activity'); }}>
            <option value="created">Newest</option><option value="activity">Recent activity</option>
          </select>
        </label>}>
        {g.loading && !g.data ? <Loading /> : g.error ? <Failure error={g.error} /> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Group</th><th className="r">Members</th><th className="r">People</th><th className="r">Expenses</th><th>Currency</th><th>Created</th><th>Last activity</th><th>State</th></tr></thead>
                <tbody>
                  {g.data!.groups.map((r) => (
                    <tr key={r.groupId}>
                      <td><code>{r.groupId.slice(0, 8)}</code></td>
                      <td className="r">{num(r.members)}</td><td className="r">{num(r.participants)}</td><td className="r">{num(r.expenses)}</td>
                      <td>{r.currency}</td><td>{date(r.createdAt)}</td><td>{ago(r.lastActivityAt)}</td>
                      <td>{r.deletion ? <Pill ok={r.deletion === 'cancelled'}>{r.deletion === 'scheduled' ? 'deletion scheduled' : r.deletion}</Pill> : r.members === 0 ? <Pill ok={false}>no members</Pill> : <Pill ok>live</Pill>}</td>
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
