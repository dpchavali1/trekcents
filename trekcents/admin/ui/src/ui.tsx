import { useState, type ReactNode } from 'react';
import { ApiError, REASONS } from './api';
import { delta, num } from './format';
import { Spark } from './charts';

export function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return <section className="card"><header><h2>{title}</h2>{aside}</header>{children}</section>;
}

export function Kpi({ label, value, series, warn, hint }: { label: string; value: number | undefined; series?: number[]; warn?: boolean; hint?: string }) {
  const d = delta(series);
  return (
    <div className={`kpi${warn && value ? ' warn' : ''}`}>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value === undefined ? '–' : num(value)}</strong>
      {d && d.diff !== 0 ? <span className={`delta ${d.up ? 'up' : 'down'}`}>{d.up ? '▲' : '▼'} {num(Math.abs(d.diff))} vs previous</span> : <span className="delta flat">{hint ?? 'no change'}</span>}
      <Spark values={series ?? []} label={label} />
    </div>
  );
}

export function Pill({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className={`pill ${ok ? 'ok' : 'bad'}`}>{children}</span>;
}

export function Loading() { return <p className="muted" role="status">Loading…</p>; }

export function Failure({ error }: { error: unknown }) {
  const status = (error as { status?: number }).status;
  return <p className="error" role="alert">{status === 403 ? 'Your role cannot see this.' : status === 401 ? 'Sign-in expired. Reload to sign in again.' : 'Could not load this. Try again shortly.'}</p>;
}

/** Typed-confirm panel for destructive actions. The server re-checks everything; this only slows the click down. */
export function ConfirmPanel({ title, word, onConfirm, onCancel }: { title: string; word: string; onConfirm: (reason: string) => Promise<void>; onCancel: () => void }) {
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState<string>('OTHER');
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    try { await onConfirm(reason); } catch (e) { setError(e instanceof ApiError ? e.code : 'The action failed.'); }
  };
  return (
    <Card title="Confirm">
      <form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p><strong>{title}</strong></p>
        {error ? <p className="error" role="alert">{error}{error.startsWith('Re-authentication') ? <> <a href="/admin-api/v1/auth/reauth">Confirm it is you</a></> : null}</p> : null}
        <label>Reason<select value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map((x) => <option key={x} value={x}>{x}</option>)}</select></label>
        <label>Type {word} to continue<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></label>
        <div className="row"><button type="submit" disabled={typed !== word}>Confirm</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div>
      </form>
    </Card>
  );
}
