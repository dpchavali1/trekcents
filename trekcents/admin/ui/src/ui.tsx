import type { ReactNode } from 'react';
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
