import { useState } from 'react';
import { TRAFFIC_RANGES, type TrafficRange } from '../../../../src/domain/adminTraffic';
import { api, type Cohort } from '../api';
import { Bars, Stack } from '../charts';
import { date } from '../format';
import { Card, Failure, Loading } from '../ui';
import { useLoad } from '../useLoad';

const bucket = (pct: number) => (pct >= 60 ? 4 : pct >= 40 ? 3 : pct >= 20 ? 2 : pct > 0 ? 1 : 0);

function Trend({ metric, title, days }: { metric: string; title: string; days: TrafficRange }) {
  const s = useLoad(() => api.completedSeries(metric, days), [metric, days]);
  return (
    <Card title={title}>
      {s.loading ? <Loading /> : s.error ? <Failure error={s.error} onRetry={s.reload} /> : !s.data?.points.length ?
        <p className="muted">No stored daily counts for this period.</p> : <Bars points={s.data.points} label={title} />}
    </Card>
  );
}

function SignInMix({ days }: { days: TrafficRange }) {
  const all = useLoad(() => api.completedSeries('identities_created', days), [days]);
  const google = useLoad(() => api.completedSeries('identities_created_google', days), [days]);
  const sum = (pts: { value: number }[]) => pts.reduce((n, p) => n + p.value, 0);
  return (
    <Card title="Sign-in method mix" aside={<span className="muted">New sign-in identities</span>}>
      {all.loading || google.loading ? <Loading /> : all.error || google.error ? <Failure error={all.error ?? google.error} /> : (() => {
        const allDays = all.data!.points;
        const googleDays = new Map(google.data!.points.map(({ day, value }) => [day, value]));
        const comparable = allDays.filter(({ day, value }) => googleDays.has(day) && googleDays.get(day)! <= value);
        if (comparable.length !== days) return <p className="muted">Sign-in counts are incomplete for this period.</p>;
        const total = sum(comparable), g = comparable.reduce((n, { day }) => n + googleDays.get(day)!, 0);
        return <Stack parts={[{ key: 'Google', value: g }, { key: 'Other', value: total - g }]} />;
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
  const [days, setDays] = useState<TrafficRange>(30);
  return (
    <>
      <h1>App adoption</h1>
      <p className="muted lead">Daily counts from MoniSplit’s database in UTC. Active writers are distinct users who completed an operation in a live group. Sign-in identities include users who linked an existing account.</p>
      <div className="form">
        <label>Date range<select value={days} onChange={(e) => setDays(Number(e.target.value) as TrafficRange)}>
          {TRAFFIC_RANGES.map((range) => <option key={range} value={range}>Last {range} complete days</option>)}
        </select></label>
      </div>
      <div className="grid2" key={days}>
        <Trend metric="identities_created" title="New sign-in identities per day" days={days} />
        <Trend metric="users_active_1d" title="Active writers per day" days={days} />
        <Trend metric="groups_created" title="Groups created per day" days={days} />
        <Trend metric="expenses_created" title="Expenses added per day" days={days} />
        <SignInMix days={days} />
      </div>
      <Card title="Retention by first-seen week">
        <p className="muted">A device is retained when it completes an operation in a live group during that week.</p>
        {r.loading ? <Loading /> : r.error ? <Failure error={r.error} /> : <Retention cohorts={r.data!.cohorts} />}
      </Card>
    </>
  );
}
