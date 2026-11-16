import type { ReactNode } from 'react';
import { useState } from 'react';
import { TRAFFIC_RANGES, type TrafficBreakdown, type TrafficCounts, type TrafficRange, type WebsiteTraffic } from '../../../../src/domain/adminTraffic';
import { api } from '../api';
import { Bars } from '../charts';
import { num } from '../format';
import { Card, Failure, Freshness, Kpi, Loading } from '../ui';
import { useLoad } from '../useLoad';

const METRICS: { key: keyof TrafficCounts; title: string }[] = [
  { key: 'totalUsers', title: 'Visitors' },
  { key: 'sessions', title: 'Visits' },
  { key: 'screenPageViews', title: 'Pageviews' },
];
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 });

function Breakdown({ title, countLabel, rows, aside }: {
  title: string; countLabel: string; rows: TrafficBreakdown[]; aside?: ReactNode;
}) {
  return (
    <Card title={title} aside={aside}>
      {rows.length === 0 ? <p className="muted">No rows to show for this period.</p> : (
        <div className="table-wrap">
          <table aria-label={title}>
            <thead><tr><th scope="col">{title}</th><th scope="col" className="r">{countLabel}</th></tr></thead>
            <tbody>{rows.map(({ label, value }) => <tr key={label}><td>{label}</td><td className="r">{num(value)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function TrafficReport({ report }: { report: Extract<WebsiteTraffic, { status: 'ready' }> }) {
  const [trend, setTrend] = useState<keyof TrafficCounts>('sessions');
  const [geo, setGeo] = useState<'countries' | 'regions'>('countries');
  const { totals } = report;
  const title = METRICS.find(({ key }) => key === trend)!.title;
  const points = report.trend.map((row) => ({ day: Date.parse(row.date), value: row[trend] }));
  return (
    <>
      <p className="muted">Measured public pages on {report.hostname}. Last {report.days} complete days in {report.timeZone ?? 'the GA4 property time zone'}. Recent days may still be processing.</p>
      {report.limited ? <p className="muted" role="status">GA4 flagged sampling, thresholds, or grouped rows for this range.</p> : null}
      {totals ? (
        <div className="kpis">
          <Kpi label="Visitors" value={totals.totalUsers} hint="Distinct GA4 users across the selected period" />
          <Kpi label="Visits" value={totals.sessions} hint="Sessions" />
          <Kpi label="Pageviews" value={totals.screenPageViews} />
          <Kpi label="New visitors" value={totals.newUsers} />
          <Kpi label="Engaged visits" value={totals.engagedSessions} hint={`${percent.format(totals.engagementRate)} of visits`} />
          <Kpi label="Avg. visit duration (sec)" value={Math.round(totals.averageSessionDuration)} />
        </div>
      ) : <p className="muted" role="status">GA4 returned no totals for this period.</p>}
      <Card title="Daily traffic" aside={<span><label htmlFor="website-trend">Metric</label>{' '}<select id="website-trend" value={trend} onChange={(e) => setTrend(e.target.value as keyof TrafficCounts)}>
        {METRICS.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}
      </select></span>}>
        {points.length === 0 ? <p className="muted">No daily data for this period.</p> : (
          <>
            <Bars points={points} label={title} />
            <p className="muted">Days with reported data · {report.trend[0].date} to {report.trend[report.trend.length - 1].date}</p>
            <details>
              <summary>Daily values</summary>
              <div className="table-wrap">
                <table aria-label="Daily website traffic">
                  <thead><tr><th scope="col">Date</th>{METRICS.map(({ key, title }) => <th key={key} scope="col" className="r">{title}</th>)}</tr></thead>
                  <tbody>{report.trend.map((row) => <tr key={row.date}><td>{row.date}</td>{METRICS.map(({ key }) => <td key={key} className="r">{num(row[key])}</td>)}</tr>)}</tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </Card>
      <div className="grid2">
        <Breakdown title="Visitor locations" countLabel="Visitors" rows={report[geo]} aside={<span><label htmlFor="website-geography">Group by</label>{' '}<select id="website-geography" value={geo} onChange={(e) => setGeo(e.target.value as typeof geo)}>
          <option value="countries">Country</option><option value="regions">Country and region</option>
        </select></span>} />
        <Breakdown title="Traffic channels" countLabel="Visits" rows={report.channels} />
        <Breakdown title="Known traffic sources" countLabel="Visits" rows={report.sources} />
        <Breakdown title="Top public pages" countLabel="Pageviews" rows={report.pages} />
        <Breakdown title="Device types" countLabel="Visits" rows={report.devices} />
      </div>
      <p className="muted">Up to 20 rows per breakdown. Locations include groups with at least five visitors. Sources show recognized source and medium values.</p>
    </>
  );
}

function ReportForRange({ days }: { days: TrafficRange }) {
  const report = useLoad(() => api.websiteTraffic(days), [days]);
  return (
    <>
      <p><Freshness at={report.data?.status === 'ready' ? report.data.fetchedAt : null} onRefresh={report.reload} loading={report.loading} /></p>
      {report.loading ? <Loading /> : report.error ? <Failure error={report.error} onRetry={report.reload} /> : null}
      {!report.loading && !report.error && report.data?.status === 'not_configured' ?
        <p role="status">Website reporting is off for this environment. Configure a GA4 web stream and reporting credentials to see traffic.</p> : null}
      {!report.loading && !report.error && report.data?.status === 'configuration_error' ?
        <p className="error" role="alert">GA4 could not return a report. Check the property, web stream, service account, and Data API access.</p> : null}
      {!report.loading && !report.error && report.data?.status === 'unavailable' ?
        <p className="error" role="alert">GA4 is temporarily unavailable. Use Refresh to try again.</p> : null}
      {!report.loading && !report.error && report.data?.status === 'ready' ? <TrafficReport report={report.data} /> : null}
    </>
  );
}

export default function WebsiteTrafficPage() {
  const [days, setDays] = useState<TrafficRange>(30);
  return (
    <>
      <h1>Website traffic</h1>
      <label htmlFor="website-period">Date range</label>{' '}<select id="website-period" value={days} onChange={(e) => setDays(Number(e.target.value) as TrafficRange)}>
        {TRAFFIC_RANGES.map((range) => <option key={range} value={range}>Last {range} complete days</option>)}
      </select>
      <ReportForRange key={days} days={days} />
    </>
  );
}
