import { api, type Cohort } from '../api';
import { Bars, Stack } from '../charts';
import { date } from '../format';
import { Card, Failure, Loading } from '../ui';
import { useLoad } from '../useLoad';

const bucket = (pct: number) => (pct >= 60 ? 4 : pct >= 40 ? 3 : pct >= 20 ? 2 : pct > 0 ? 1 : 0);

function Trend({ metric, title }: { metric: string; title: string }) {
  const s = useLoad(() => api.series(metric, 30), [metric]);
  return (
    <Card title={title} aside={<span className="muted">30 days</span>}>
      {s.loading ? <Loading /> : s.error ? <Failure error={s.error} /> : <Bars points={s.data!.points} label={title} />}
    </Card>
  );
}

function SignInMix() {
  const all = useLoad(() => api.series('identities_created', 30));
  const google = useLoad(() => api.series('identities_created_google', 30));
  const sum = (pts: { value: number }[]) => pts.reduce((n, p) => n + p.value, 0);
  return (
    <Card title="Sign-in method mix" aside={<span className="muted">new identities, 30 days</span>}>
      {all.loading || google.loading ? <Loading /> : all.error || google.error ? <Failure error={all.error ?? google.error} /> : (() => {
        const total = sum(all.data!.points), g = sum(google.data!.points);
        return <Stack parts={[{ key: 'Google', value: g }, { key: 'Other', value: Math.max(0, total - g) }]} />;
      })()}
    </Card>
  );
}

function Retention({ cohorts }: { cohorts: Cohort[] }) {
  const width = Math.max(...cohorts.map((c) => c.retained.length));
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>First seen (week of)</th><th className="r">Devices</th>{Array.from({ length: width }, (_, k) => <th key={k} className="r">Week {k}</th>)}</tr></thead>
        <tbody>
          {cohorts.map((c) => (
            <tr key={c.weekStart}>
              <td>{date(c.weekStart)}</td><td className="r">{c.size}</td>
              {Array.from({ length: width }, (_, k) => {
                if (k >= c.retained.length) return <td key={k} />;
                const pct = c.size ? Math.round((c.retained[k] / c.size) * 100) : 0;
                return <td key={k} className={`r ret ret-${bucket(pct)}`} title={`${c.retained[k]} of ${c.size}`}>{c.size ? `${pct}%` : '–'}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function Growth() {
  const r = useLoad(api.retention);
  return (
    <>
      <h1>Growth</h1>
      <p className="muted lead">Sign-ups, activity and retention as counts. A device is retained in a week when it did something in a live group.</p>
      <div className="grid2">
        <Trend metric="identities_created" title="New sign-in identities per day" />
        <Trend metric="users_active_1d" title="Active users per day" />
        <Trend metric="groups_created" title="Groups created per day" />
        <Trend metric="expenses_created" title="Expenses added per day" />
        <SignInMix />
      </div>
      <Card title="Retention by first-seen week">
        {r.loading ? <Loading /> : r.error ? <Failure error={r.error} /> : <Retention cohorts={r.data!.cohorts} />}
      </Card>
    </>
  );
}
