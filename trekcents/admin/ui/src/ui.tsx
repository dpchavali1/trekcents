import { useState, type ReactNode } from 'react';
import { ApiError, REASONS } from './api';
import { ago, delta, deltaTone, num } from './format';
import { Spark } from './charts';

export function Card({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return <section className="card"><header><h2>{title}</h2>{aside}</header>{children}</section>;
}

/**
 * One metric. `good` names the direction that is good news; without it the change is shown in a neutral color.
 * `href` makes the whole tile a link to where the number can be worked on.
 */
export function Kpi({ label, value, series, warn, hint, good, href }: {
  label: string; value: number | undefined; series?: number[]; warn?: boolean; hint?: string; good?: 'up' | 'down'; href?: string;
}) {
  const d = delta(series);
  const body = (
    <>
      <span className="kpi-label">{label}</span>
      <strong className="kpi-value">{value === undefined ? '–' : num(value)}</strong>
      {d && d.diff !== 0
        ? <span className={`delta ${deltaTone(d.diff, good)}`}>{d.up ? '▲' : '▼'} {num(Math.abs(d.diff))} vs day before</span>
        : <span className="delta neutral">{hint ?? (series && series.length >= 2 ? 'same as day before' : '')}</span>}
      {series ? <Spark values={series} label={label} /> : null}
    </>
  );
  const cls = `kpi${warn && value ? ' warn' : ''}`;
  return href ? <a className={`${cls} kpi-link`} href={href}>{body}</a> : <div className={cls}>{body}</div>;
}

export type Tone = 'ok' | 'bad' | 'warn' | 'neutral';
export function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`pill ${tone}`}>{children}</span>;
}
export function Pill({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <Badge tone={ok ? 'ok' : 'bad'}>{children}</Badge>;
}

/** A shortened id that links to its workspace; the full id is in the tooltip and is what screen readers hear. */
export function IdLink({ id, href }: { id: string; href: string }) {
  return <a className="id" href={href} title={id} aria-label={id}><code>{id.slice(0, 8)}</code></a>;
}

export function Loading() { return <p className="muted" role="status">Loading…</p>; }

export function errorText(error: unknown): string {
  const status = (error as { status?: number }).status;
  return status === 403 ? 'Your role cannot see this.' : status === 401 ? 'Sign-in expired. Reload to sign in again.'
    : status === 429 ? 'Too many requests. Try again in a minute.' : status === 404 ? 'Not found. Check the id: only exact matches are shown.' : 'Could not load this.';
}

export function Failure({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <p className="error" role="alert">
      {errorText(error)}{onRetry ? <> <button type="button" className="ghost small" onClick={onRetry}>Try again</button></> : null}
    </p>
  );
}

/** "Updated 3m ago" with a refresh button, so nobody has to guess whether a number is current. */
export function Freshness({ at, onRefresh, loading }: { at: number | null | undefined; onRefresh: () => void; loading?: boolean }) {
  return (
    <span className="fresh muted">
      {at ? <>Updated <time dateTime={new Date(at).toISOString()} title={new Date(at).toISOString()}>{ago(at)}</time></> : null}
      <button type="button" className="ghost small" onClick={onRefresh} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
    </span>
  );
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
        <label>Type {word} to continue<input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" autoFocus /></label>
        <div className="row"><button type="submit" disabled={typed !== word}>Confirm</button><button type="button" className="ghost" onClick={onCancel}>Cancel</button></div>
      </form>
    </Card>
  );
}
