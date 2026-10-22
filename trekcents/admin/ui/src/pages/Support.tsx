import { useState } from 'react';
import { api, ApiError, CASE_CATEGORIES, CASE_STATUSES, type CaseRow } from '../api';
import { ago } from '../format';
import { Card, Failure, Loading, Pill } from '../ui';
import { useLoad } from '../useLoad';

function Detail({ id, csrf, canWrite, onChanged }: { id: number; csrf: string; canWrite: boolean; onChanged: () => void }) {
  const d = useLoad(() => api.caseDetail(id), [id]);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>) => {
    try { await fn(); setMessage(null); d.reload(); onChanged(); } catch (e) { setMessage(e instanceof ApiError ? e.code : 'The action failed.'); }
  };
  if (d.loading && !d.data) return <Loading />;
  if (d.error || !d.data) return <Failure error={d.error} />;
  const c = d.data.case;
  return (
    <Card title={`${c.ref}: ${c.summary}`} aside={<Pill ok={c.status !== 'open'}>{c.status}</Pill>}>
      <p className="muted">{c.category} · opened {ago(c.createdAt)}{c.accountUid ? <> · account <code>{c.accountUid.slice(0, 8)}</code></> : null}{c.groupId ? <> · group <code>{c.groupId.slice(0, 8)}</code></> : null}</p>
      {message ? <p className="error" role="alert">{message}</p> : null}
      <ul className="status-list">
        {d.data.events.map((e, n) => <li key={n}><span className="muted">{ago(e.at)}</span><span>{e.kind}{e.note ? `: ${e.note}` : ''}</span></li>)}
      </ul>
      {canWrite ? (
        <>
          <form className="form" onSubmit={(e) => { e.preventDefault(); void run(async () => { await api.post(csrf, '/cases/note', { id, note }); setNote(''); }); }}>
            <label>Add a note (no personal details, 280 characters)<input value={note} maxLength={280} onChange={(e) => setNote(e.target.value)} autoComplete="off" /></label>
            <button type="submit" disabled={!note.trim() || c.status === 'closed'}>Add note</button>
          </form>
          <div className="row">
            {CASE_STATUSES.filter((s) => s !== c.status).map((s) => <button key={s} type="button" className="ghost" onClick={() => void run(() => api.post(csrf, '/cases/status', { id, status: s }))}>Mark {s}</button>)}
          </div>
        </>
      ) : null}
    </Card>
  );
}

export default function Support({ csrf, role }: { csrf: string; role: string }) {
  const canWrite = role !== 'SUPPORT_READONLY';
  const list = useLoad(() => api.cases('all'));
  const [open, setOpen] = useState<number | null>(null);
  const [form, setForm] = useState({ category: 'other', summary: '', accountUid: '', groupId: '' });
  const [message, setMessage] = useState<string | null>(null);
  const create = async () => {
    try {
      await api.post(csrf, '/cases/create', { category: form.category, summary: form.summary, accountUid: form.accountUid.trim(), groupId: form.groupId.trim() });
      setForm({ ...form, summary: '', accountUid: '', groupId: '' }); setMessage(null); list.reload();
    } catch (e) { setMessage(e instanceof ApiError ? e.code : 'The action failed.'); }
  };
  const cases = list.data?.cases ?? [];
  return (
    <>
      <h1>Support</h1>
      <p className="muted lead">Case references and statuses. Notes must not hold names, emails or amounts.</p>
      {list.loading && !list.data ? <Loading /> : list.error ? <Failure error={list.error} /> : (
        <div className="grid2">
          {CASE_STATUSES.map((s) => (
            <Card key={s} title={s[0].toUpperCase() + s.slice(1)} aside={<span className="muted">{cases.filter((c: CaseRow) => c.status === s).length}</span>}>
              <ul className="status-list">
                {cases.filter((c: CaseRow) => c.status === s).map((c: CaseRow) => (
                  <li key={c.id}><button type="button" className="ghost" aria-pressed={open === c.id} onClick={() => setOpen(c.id)}>{c.ref}</button><span>{c.summary}</span><span className="muted">{c.category}, {ago(c.updatedAt)}</span></li>
                ))}
                {cases.every((c: CaseRow) => c.status !== s) ? <li className="muted">None.</li> : null}
              </ul>
            </Card>
          ))}
        </div>
      )}
      {open !== null ? <Detail id={open} csrf={csrf} canWrite={canWrite} onChanged={list.reload} /> : null}
      {canWrite ? (
        <Card title="Open a case">
          <form className="form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
            {message ? <p className="error" role="alert">{message}</p> : null}
            <label>Category<select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CASE_CATEGORIES.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
            <label>Summary<input required maxLength={200} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} autoComplete="off" /></label>
            <label>Account uid (optional)<input value={form.accountUid} onChange={(e) => setForm({ ...form, accountUid: e.target.value })} autoComplete="off" spellCheck={false} /></label>
            <label>Group id (optional)<input value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })} autoComplete="off" spellCheck={false} /></label>
            <button type="submit" disabled={!form.summary.trim()}>Open case</button>
          </form>
        </Card>
      ) : null}
    </>
  );
}
