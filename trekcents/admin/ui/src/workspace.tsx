// Pieces shared by the account and group workspaces: confirmed actions, linked support cases and an inline "open a case".
import { useState, type ReactNode } from 'react';
import { api, ApiError, CASE_CATEGORIES, type CaseRow } from './api';
import { ago } from './format';
import { link } from './nav';
import { Badge, Card, ConfirmPanel, Failure, Loading } from './ui';
import { useLoad } from './useLoad';

export interface PendingAction { title: string; word: string; path: string; body: Record<string, unknown>; done?: () => void }

/** One confirmed action at a time: `ask` opens the typed-confirm panel, `panel` renders it, `result` says what happened. */
export function useConfirmedAction(csrf: string) {
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const panel: ReactNode = pending ? (
    <ConfirmPanel title={pending.title} word={pending.word} onCancel={() => setPending(null)}
      onConfirm={async (reason) => {
        await api.act(csrf, pending.path, pending.body, pending.word, reason);
        setPending(null);
        setResult(`Done: ${pending.title}. The action is in the audit log.`);
        pending.done?.();
      }} />
  ) : null;
  return { ask: (p: PendingAction) => { setResult(null); setPending(p); }, panel, result, busy: pending !== null };
}

export function ActionResult({ text }: { text: string | null }) {
  return text ? <p className="notice ok-notice" role="status">{text}</p> : null;
}

export const caseTone = (status: string) => (status === 'open' ? 'warn' : status === 'waiting' ? 'neutral' : 'ok');

/** Cases that name this account or group, from the 50 most recently updated. */
export function LinkedCases({ uid, groupId, reloadKey }: { uid?: string; groupId?: string; reloadKey?: number }) {
  const c = useLoad(() => api.cases('all'), [reloadKey]);
  if (c.loading && !c.data) return <Loading />;
  if (c.error) return <Failure error={c.error} onRetry={c.reload} />;
  const rows = (c.data?.cases ?? []).filter((x: CaseRow) => (uid && x.accountUid === uid) || (groupId && x.groupId === groupId));
  return (
    <ul className="status-list">
      {rows.map((x) => (
        <li key={x.id}><a href={link.case(x.id)}>{x.ref}</a><Badge tone={caseTone(x.status)}>{x.status}</Badge><span>{x.summary}</span><span className="muted">{x.category}, {ago(x.updatedAt)}</span></li>
      ))}
      {rows.length === 0 ? <li className="muted">No recent cases.</li> : null}
    </ul>
  );
}

export function NewCase({ csrf, uid, groupId, onCreated }: { csrf: string; uid?: string; groupId?: string; onCreated?: (id: number) => void }) {
  const [form, setForm] = useState({ category: 'other', summary: '', accountUid: uid ?? '', groupId: groupId ?? '' });
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    try {
      const out = await api.post(csrf, '/cases/create', { category: form.category, summary: form.summary.trim(), accountUid: form.accountUid.trim(), groupId: form.groupId.trim() }) as { id?: number } | null;
      setForm({ ...form, summary: '' }); setMessage(null);
      if (out?.id) onCreated?.(out.id);
    } catch (e) { setMessage(e instanceof ApiError ? e.code : 'The action failed.'); }
    finally { setBusy(false); }
  };
  return (
    <form className="form" onSubmit={(e) => { e.preventDefault(); void create(); }}>
      {message ? <p className="error" role="alert">{message}</p> : null}
      <label>Category<select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CASE_CATEGORIES.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
      <label>Summary (no names, emails or amounts)<input required maxLength={200} value={form.summary} onChange={(e) => setForm({ ...form, summary: e.target.value })} autoComplete="off" /></label>
      {uid === undefined ? <label>Account uid (optional)<input value={form.accountUid} onChange={(e) => setForm({ ...form, accountUid: e.target.value })} autoComplete="off" spellCheck={false} /></label> : null}
      {groupId === undefined ? <label>Group id (optional)<input value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })} autoComplete="off" spellCheck={false} /></label> : null}
      <button type="submit" disabled={busy || !form.summary.trim()}>{busy ? 'Opening…' : 'Open case'}</button>
    </form>
  );
}

/** A section that loads only when asked: each diagnostic read is audited, so nothing runs just because a page opened. */
export function OnDemand({ title, label, children }: { title: string; label: string; children: (reloadKey: number) => ReactNode }) {
  const [runs, setRuns] = useState(0);
  return (
    <Card title={title} aside={<button type="button" className="ghost small" onClick={() => setRuns(runs + 1)}>{runs ? 'Run again' : label}</button>}>
      {runs ? children(runs) : <p className="muted">Not run yet. Running it is recorded in the audit log.</p>}
    </Card>
  );
}
