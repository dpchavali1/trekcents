// Hand-rolled SVG: the admin CSP forbids inline styles and CDN scripts, and these shapes are small. Colors come from CSS classes, never style attributes.
const W = 120, H = 32;

function path(values: number[], w: number, h: number, pad: number): string {
  if (values.length === 0) return '';
  const max = Math.max(...values), min = Math.min(...values), span = max - min || 1;
  const step = values.length > 1 ? (w - pad * 2) / (values.length - 1) : 0;
  return values.map((v, i) => `${i ? 'L' : 'M'}${(pad + i * step).toFixed(1)} ${(h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1)}`).join('');
}

export function Spark({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return <svg className="spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: not enough history yet`} />;
  const line = path(values, W, H, 2);
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${values.join(', ')}`}>
      <path d={`${line}L${W - 2} ${H}L2 ${H}Z`} className="spark-fill" />
      <path d={line} className="spark-line" fill="none" />
    </svg>
  );
}

export function Bars({ points, label, height = 120 }: { points: { day: number; value: number }[]; label: string; height?: number }) {
  const w = 600, pad = 4, max = Math.max(1, ...points.map((p) => p.value));
  const first = points[0]?.day ?? 0;
  const dayMs = 86_400_000;
  const days = points.length ? 1 + Math.round((points[points.length - 1].day - first) / dayMs) : 0;
  const slot = days ? (w - pad * 2) / days : 0;
  const bw = Math.max(1, slot - 2);
  return (
    <svg className="bars" viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${label}, ${points.length} reported days, peak ${Math.max(0, ...points.map((p) => p.value))}`}>
      <line x1={pad} x2={w - pad} y1={height - 0.5} y2={height - 0.5} className="axis" />
      {points.map((p) => {
        const h = p.value === 0 ? 0 : Math.max(2, (p.value / max) * (height - 8));
        return <rect key={p.day} x={pad + ((p.day - first) / dayMs) * slot + 1} y={height - h} width={bw} height={h} rx={1.5} className="bar"><title>{`${new Date(p.day).toISOString().slice(0, 10)}: ${p.value}`}</title></rect>;
      })}
    </svg>
  );
}

/** Horizontal share bar for a handful of labelled counts (receipt statuses and the like). */
export function Stack({ parts }: { parts: { key: string; value: number }[] }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  if (total === 0) return <p className="muted">No data yet.</p>;
  let x = 0;
  return (
    <>
      <svg className="stack" viewBox="0 0 100 6" preserveAspectRatio="none" role="img" aria-label={parts.map((p) => `${p.key} ${p.value}`).join(', ')}>
        {parts.map((p, i) => { const w = (p.value / total) * 100, r = <rect key={p.key} x={x} y={0} width={w} height={6} className={`seg seg-${i % 5}`} />; x += w; return r; })}
      </svg>
      <ul className="legend">{parts.map((p, i) => <li key={p.key}><span className={`dot seg-${i % 5}`} />{p.key} <strong>{p.value}</strong></li>)}</ul>
    </>
  );
}
