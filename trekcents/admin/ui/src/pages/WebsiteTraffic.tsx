import type { ReactNode } from 'react';
import { useState } from 'react';
import { WEBSITE_RANGES, type TrafficBreakdown, type TrafficCounts, type WebsiteRange, type WebsiteTraffic } from '../../../../src/domain/adminTraffic';
import { api } from '../api';
import { Bars } from '../charts';
import { num } from '../format';
import { Card, Failure, Freshness, Kpi, Loading } from '../ui';
import { useLoad } from '../useLoad';

const METRICS: { key: keyof TrafficCounts; title: string }[] = [
  { key: 'pageViews', title: 'Page views' },
  { key: 'visits', title: 'Visits' },
];
const PAGE_NAMES: Record<string, string> = { '/': 'Home (/)', '/help': 'Help (/help)', '/get': 'Get the app (/get)', '/privacy': 'Privacy (/privacy)', '/support': 'Support (/support)' };
const DEVICE_NAMES: Record<string, string> = { desktop: 'Desktop', mobile: 'Phone', tablet: 'Tablet', other: 'Other' };
let regionNames: Intl.DisplayNames | null = null;
try { regionNames = new Intl.DisplayNames(undefined, { type: 'region' }); } catch { /* older browsers show the code */ }
const countryName = (label: string) => (/^[A-Z]{2}$/.test(label) ? regionNames?.of(label) ?? label : label);

function Breakdown({ title, rows, name = (label) => label, aside }: {
  title: string; rows: TrafficBreakdown[]; name?: (label: string) => string; aside?: ReactNode;
}) {
  return (
    <Card title={title} aside={aside}>
      {rows.length === 0 ? <p className="muted">No page views in this period.</p> : (
        <div className="table-wrap">
          <table aria-label={title}>
            <thead><tr><th scope="col">{title}</th><th scope="col" className="r">Page views</th><th scope="col" className="r">Visits</th></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.label}><td>{name(row.label)}</td><td className="r">{num(row.pageViews)}</td><td className="r">{num(row.visits)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function TrafficReport({ report }: { report: Extract<WebsiteTraffic, { status: 'ready' }> }) {
  const [trend, setTrend] = useState<keyof TrafficCounts>('pageViews');
  const title = METRICS.find(({ key }) => key === trend)!.title;
  const points = report.trend.map((row) => ({ day: Date.parse(row.date), value: row[trend] }));
  return (
    <>
      <p className="muted">Public pages on {report.hostname}, {report.from} to {report.to} (UTC days), from Cloudflare's request analytics. Counts are estimates (Cloudflare samples busy periods) and include some automated visitors such as search engine crawlers.</p>
      {report.limited ? <p className="muted" role="status">Cloudflare keeps about a month of request data, so this range starts on {report.from}, or some rows were left out because a day had more than Cloudflare returns at once.</p> : null}
      <div className="kpis">
        <Kpi label="Page views" value={report.totals.pageViews} hint="Successful loads of the public pages" />
        <Kpi label="Visits" value={report.totals.visits} hint="Page views that arrived from another site or directly" />
      </div>
      <Card title="Daily traffic" aside={<span><label htmlFor="website-trend">Metric</label>{' '}<select id="website-trend" value={trend} onChange={(e) => setTrend(e.target.value as keyof TrafficCounts)}>
        {METRICS.map(({ key, title }) => <option key={key} value={key}>{title}</option>)}
      </select></span>}>
        <Bars points={points} label={title} />
        <details>
          <summary>Daily values</summary>
          <div className="table-wrap">
            <table aria-label="Daily website traffic">
              <thead><tr><th scope="col">Date</th>{METRICS.map(({ key, title }) => <th key={key} scope="col" className="r">{title}</th>)}</tr></thead>
              <tbody>{report.trend.map((row) => <tr key={row.date}><td>{row.date}</td>{METRICS.map(({ key }) => <td key={key} className="r">{num(row[key])}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </details>
      </Card>
      <div className="grid2">
        <Breakdown title="Pages" rows={report.pages} name={(path) => PAGE_NAMES[path] ?? path} />
        <Breakdown title="Countries" rows={report.countries} name={countryName} />
        <Breakdown title="Referring sites" rows={report.referrers} />
        <Breakdown title="Devices" rows={report.devices} name={(device) => DEVICE_NAMES[device] ?? device} />
      </div>
      <p className="muted">Up to 20 rows per table. Countries and referring sites with fewer than five page views are grouped as "Other".</p>
    </>
  );
}

function ReportForRange({ days }: { days: WebsiteRange }) {
  const report = useLoad(() => api.websiteTraffic(days), [days]);
  return (
    <>
      <p><Freshness at={report.data?.status === 'ready' ? report.data.fetchedAt : null} onRefresh={report.reload} loading={report.loading} /></p>
      {report.loading ? <Loading /> : report.error ? <Failure error={report.error} onRetry={report.reload} /> : null}
      {!report.loading && !report.error && report.data?.status === 'not_configured' ?
        <p role="status">Website traffic is off for this environment. Add a read-only Cloudflare analytics token to the admin Worker (see docs/ADMIN_ANALYTICS.md).</p> : null}
      {!report.loading && !report.error && report.data?.status === 'configuration_error' ?
        <p className="error" role="alert">Cloudflare refused the traffic report. Check that the admin Worker's analytics token is valid and has Zone Analytics Read and Zone Read on the site's zone.</p> : null}
      {!report.loading && !report.error && report.data?.status === 'unavailable' ?
        <p className="error" role="alert">Cloudflare analytics is temporarily unavailable. Use Refresh to try again.</p> : null}
      {!report.loading && !report.error && report.data?.status === 'ready' ? <TrafficReport report={report.data} /> : null}
    </>
  );
}

export default function WebsiteTrafficPage() {
  const [days, setDays] = useState<WebsiteRange>(30);
  return (
    <>
      <h1>Website traffic</h1>
      <label htmlFor="website-period">Date range</label>{' '}<select id="website-period" value={days} onChange={(e) => setDays(Number(e.target.value) as WebsiteRange)}>
        {WEBSITE_RANGES.map((range) => <option key={range} value={range}>Last {range} complete days</option>)}
      </select>
      <ReportForRange key={days} days={days} />
    </>
  );
}
