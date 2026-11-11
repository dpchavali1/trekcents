import { useState } from 'react';
import { api, ApiError, CASE_CATEGORIES, CASE_STATUSES, type CaseRow } from '../api';
import { ago } from '../format';
import { atLeast, link } from '../nav';
import { Badge, Card, Failure, Freshness, IdLink, Loading } from '../ui';
import { useLoad } from '../useLoad';
import { caseTone, NewCase } from '../workspace';

function Detail({ id, csrf, canWrite, onChanged }: { id: number; csrf: string; canWrite: boolean; onChanged: () => void }) {
  const d = useLoad(() => api.caseDetail(id), [id]);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); setMessage(null); d.reload(); onChanged(); } catch (e) { setMessage(e instanceof ApiError ? e.code : 'The action failed.'); }
  };
  if (d.loading && !d.data) return <Card title={`MS-${id}`}><Loading /></Card>;
  if (d.error || !d.data) return <Card title={`MS-${id}`}><Failure error={d.error} onRetry={d.reload} /></Card>;
  const c = d.data.case;
  return (
    <Card title={`${c.ref}: ${c.summary}`} aside={<Badge tone={caseTone(c.status)}>{c.status}</Badge>}>
      <dl className="facts">
        <dt>Category</dt><dd>{c.category}</dd>
        <dt>Opened</dt><dd>{ago(c.createdAt)}</dd>
        <dt>Account</dt><dd>{c.accountUid ? <IdLink id={c.accountUid} href={link.account(c.accountUid)} /> : '–'}</dd>
        <dt>Group</dt><dd>{c.groupId ? <IdLink id={c.groupId} href={link.group(c.groupId)} /> : '–'}</dd>
      </dl>
      {message ? <p className="error" role="alert">{message}</p> : null}
      <h3>History</h3>
      <ol className="timeline">
        {d.data.events.map((e, n) => <li key={n}><span className="muted">{ago(e.at)}</span> <span>{e.kind}{e.note ? `: ${e.note}` : ''}</span></li>)}
      </ol>
      {canWrite ? (
        <>
          <form className="form" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.post(csrf, '/cases/note', { id, note }); setNote(''); }); }}>
            <label>Add a note (no personal details, 280 characters)<input value={note} maxLength={280} onChange={(e) => setNote(e.target.value)} autoComplete="off" /></label>
            <button type="submit" disabled={!note.trim() || c.status === 'closed'}>Add note</button>
          </form>
          <div className="row wrap">
            {CASE_STATUSES.filter((s) => s !== c.status).map((s) => <button key={s} type="button" className="ghost" onClick={() => void run(() => api.post(csrf, '/cases/status', { id, status: s }))}>Mark {s}</button>)}
          </div>
        </>
      ) : null}
    </Card>
  );
}

type StatusFilter = 'active' | 'all' | (typeof CASE_STATUSES)[number];

export function filterCases(cases: CaseRow[], status: StatusFilter, category: string, text: string): CaseRow[] {
  const t = text.trim().toLowerCase();
  return cases.filter((c) => (status === 'all' || (status === 'active' ? c.status !== 'closed' : c.status === status))
    && (category === 'all' || c.category === category)
    && (!t || c.ref.toLowerCase().includes(t) || c.summary.toLowerCase().includes(t)));
}

export default function Support({ csrf, role, param }: { csrf: string; role: string; param: string | null }) {
  const canWrite = atLeast(role, 'SUPPORT_OPERATOR');
  const list = useLoad(() => api.cases('all'));
  const [status, setStatus] = useState<StatusFilter>('active');
  const [category, setCategory] = useState('all');
  const [text, setText] = useState('');
  const [creating, setCreating] = useState(false);
  const open = param && /^\d+$/.test(param) ? Number(param) : null;
  const cases = list.data?.cases ?? [];
  const shown = filterCases(cases, status, category, text);
  const count = (s: string) => cases.filter((c) => c.status === s).length;
  return (
    <>
      <h1>Support cases</h1>
      <p className="muted lead">The 50 most recently updated cases. Summaries and notes must not hold names, emails or amounts.</p>
      <div className="queue">
        <Card title="Queue" aside={<Freshness at={list.loadedAt} onRefresh={list.reload} loading={list.loading} />}>
          <div className="filters">
            <label className="inline">Status
              <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
                <option value="active">Open and waiting ({count('open') + count('waiting')})</option>
                {CASE_STATUSES.map((s) => <option key={s} value={s}>{s} ({count(s)})</option>)}
                <option value="all">All ({cases.length})</option>
              </select>
            </label>
            <label className="inline">Category
              <select value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="all">All</option>{CASE_CATEGORIES.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
            <label className="inline grow">Search<input type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="MS-12 or summary words" autoComplete="off" /></label>
            {canWrite ? <button type="button" className="ghost" aria-expanded={creating} onClick={() => setCreating(!creating)}>New case</button> : null}
          </div>
          {creating ? <div className="inline-form"><NewCase csrf={csrf} onCreated={(id) => { setCreating(false); list.reload(); window.location.hash = link.case(id); }} /></div> : null}
          {list.loading && !list.data ? <Loading /> : list.error ? <Failure error={list.error} onRetry={list.reload} /> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Case</th><th>Status</th><th>Summary</th><th>Links</th><th>Updated</th></tr></thead>
                <tbody>
                  {shown.map((c) => (
                    <tr key={c.id} className={open === c.id ? 'selected' : undefined}>
                      <td><a href={link.case(c.id)} aria-current={open === c.id ? 'true' : undefined}>{c.ref}</a></td>
                      <td><Badge tone={caseTone(c.status)}>{c.status}</Badge></td>
                      <td className="wrap-cell">{c.summary}<br /><span className="muted small-text">{c.category}</span></td>
                      <td>{c.accountUid ? <IdLink id={c.accountUid} href={link.account(c.accountUid)} /> : null} {c.groupId ? <IdLink id={c.groupId} href={link.group(c.groupId)} /> : null}</td>
                      <td>{ago(c.updatedAt)}</td>
                    </tr>
                  ))}
                  {shown.length === 0 ? <tr><td colSpan={5} className="muted">No cases match.</td></tr> : null}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        {open !== null ? <Detail key={open} id={open} csrf={csrf} canWrite={canWrite} onChanged={list.reload} /> : <Card title="Case"><p className="muted">Pick a case to see its history and act on it.</p></Card>}
      </div>
    </>
  );
}
