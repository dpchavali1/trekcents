const DAY = 86_400_000;

export const num = (n: number) => new Intl.NumberFormat('en-US').format(n);

export function ago(ms: number | null, now = Date.now()): string {
  if (ms === null) return 'never';
  const d = Math.max(0, now - ms);
  if (d < 60_000) return 'just now';
  if (d < 3_600_000) return `${Math.floor(d / 60_000)}m ago`;
  if (d < DAY) return `${Math.floor(d / 3_600_000)}h ago`;
  return `${Math.floor(d / DAY)}d ago`;
}

export const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Color for a change. `good` says which direction is good news for this metric (users up, locked accounts down); a metric
 * with no good direction stays neutral, so a rising problem count is never shown as success.
 */
export function deltaTone(diff: number, good?: 'up' | 'down'): 'good' | 'bad' | 'neutral' {
  if (diff === 0 || !good) return 'neutral';
  return (diff > 0) === (good === 'up') ? 'good' : 'bad';
}

/** Change from the previous value to the latest, or null when there is nothing to compare. */
export function delta(series: number[] | undefined): { diff: number; up: boolean } | null {
  if (!series || series.length < 2) return null;
  const diff = series[series.length - 1] - series[series.length - 2];
  return { diff, up: diff >= 0 };
}
