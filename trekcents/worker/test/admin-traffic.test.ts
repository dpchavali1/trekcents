import { beforeEach, describe, expect, it } from 'vitest';
import type { AdminEnv } from '../src/admin/env';
import { excludedIps, resetTrafficCache, trafficRange, websiteTraffic } from '../src/admin/traffic';

const NOW = Date.UTC(2026, 10, 15, 12);
const TOKEN = 'cf-analytics-read-only-token-0123456789';
const ZONE = '0123456789abcdef0123456789abcdef';
const DAY = 86_400;

function config(hostname = 'monisplit.com', token: string | undefined = TOKEN): AdminEnv {
  return {
    ENVIRONMENT: hostname === 'monisplit.com' ? 'production' : 'staging',
    ADMIN_ORIGIN: `https://admin.${hostname}`,
    ADMIN_CF_ANALYTICS_TOKEN: token,
  } as AdminEnv;
}

const row = (date: string, path: string, country: string, device: string, _referer: string, count: number, visits: number) => ({
  count, sum: { visits }, dimensions: { date, clientRequestPath: path, clientCountryName: country, clientDeviceType: device },
});
const ROWS = [
  row('2026-11-09', '/help', 'US', 'mobile', 'www.google.com', 10, 8),
  row('2026-11-09', '/', 'US', 'desktop', '', 6, 6),
  row('2026-11-12', '/', 'IN', 'mobile', 'monisplit.com', 7, 0),
  row('2026-11-12', '/get', 'CA', 'tablet', 'a@b', 2, 2),
  row('2026-11-14', '/groups/private-id', 'US', 'mobile', '', 50, 50), // must never be reported even if returned
  row('2026-11-14', '/support', 'T1', 'smarttv', 'news.example.org', 3, 3),
  { count: 'bad' },
];

interface Mock { settings?: Record<string, unknown>; rows?: unknown[]; zoneStatus?: number; graphqlStatus?: number; errors?: { message: string }[]; zones?: unknown[] }

function mockCloudflare(mock: Mock = {}) {
  const calls = { zones: 0, settings: 0, reports: 0, queries: [] as string[] };
  const fetcher = async (url: string, init?: RequestInit) => {
    expect(init?.redirect).toBe('manual');
    expect(init?.signal).toBeDefined();
    expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer ${TOKEN}`);
    if (url.startsWith('https://api.cloudflare.com/client/v4/zones?')) {
      calls.zones++;
      expect(new URL(url).searchParams.get('name')).toBe('monisplit.com');
      if (mock.zoneStatus) return new Response('private upstream error', { status: mock.zoneStatus });
      return Response.json({ success: true, result: mock.zones ?? [{ id: ZONE }] });
    }
    expect(url).toBe('https://api.cloudflare.com/client/v4/graphql');
    expect(init?.method).toBe('POST');
    if (mock.graphqlStatus) return new Response('private upstream error', { status: mock.graphqlStatus });
    if (mock.errors) return Response.json({ data: null, errors: mock.errors });
    const { query } = JSON.parse(init!.body as string) as { query: string };
    expect(query).toContain(`zoneTag: "${ZONE}"`);
    if (query.includes('settings')) {
      calls.settings++;
      return Response.json({ data: { viewer: { zones: [{ settings: { httpRequestsAdaptiveGroups: mock.settings ?? {
        enabled: true, maxDuration: 3 * DAY, maxPageSize: 10_000, notOlderThan: 31 * DAY,
      } } }] } } });
    }
    calls.reports++;
    calls.queries.push(query);
    const aliases = [...query.matchAll(/(c\d+): httpRequestsAdaptiveGroups/g)].map(([, alias]) => alias);
    return Response.json({ data: { viewer: { zones: [Object.fromEntries(aliases.map((alias, i) => [alias, i === 0 ? mock.rows ?? ROWS : []]))] } } });
  };
  return { fetcher, calls };
}

beforeEach(() => resetTrafficCache());

describe('Cloudflare website reports', () => {
  it('accepts only the ranges Cloudflare retains', () => {
    const url = (q: string) => new URL(`https://admin.monisplit.com/?${q}`);
    expect(trafficRange(url(''))).toBe(30);
    expect(trafficRange(url('days=7'))).toBe(7);
    expect(trafficRange(url('days=30'))).toBe(30);
    for (const q of ['days=90', 'days=7&days=30', 'days=7.0', 'days=']) expect(() => trafficRange(url(q))).toThrow();
  });

  it('scopes every query to the public pages of this host and returns only grouped aggregates', async () => {
    const cf = mockCloudflare();
    const report = await websiteTraffic(config(), 7, cf.fetcher, NOW);
    // 7 complete days in windows of at most 3 days: 3 aliases in one request.
    expect(cf.calls.reports).toBe(1);
    const query = cf.calls.queries[0];
    expect(query.match(/httpRequestsAdaptiveGroups/g)).toHaveLength(3);
    expect(query).toContain('datetime_geq: "2026-11-08T00:00:00Z", datetime_lt: "2026-11-11T00:00:00Z"');
    expect(query).toContain('datetime_geq: "2026-11-14T00:00:00Z", datetime_lt: "2026-11-15T00:00:00Z"');
    expect(query).toContain('clientRequestHTTPHost_in: ["monisplit.com", "www.monisplit.com"]');
    expect(query).toContain('requestSource: "eyeball"');
    expect(query).toContain('clientRequestPath_in: ["/", "/help", "/get", "/privacy", "/support"]');
    expect(query).toContain('edgeResponseStatus_in: [200, 304]');
    expect(query).toContain('verifiedBotCategory: "", userAgentBrowser_notin: ["Unknown", "Curl", "ChromeHeadless"], userAgentBrowser_notlike: "%Bot%"');
    expect(query).not.toContain('clientIP');

    expect(report).toMatchObject({
      status: 'ready', hostname: 'monisplit.com', days: 7, from: '2026-11-08', to: '2026-11-14', limited: false,
      totals: { pageViews: 28, visits: 19 },
      pages: [
        { label: '/', pageViews: 13, visits: 6 }, { label: '/help', pageViews: 10, visits: 8 },
        { label: '/support', pageViews: 3, visits: 3 }, { label: '/get', pageViews: 2, visits: 2 },
      ],
      countries: [
        { label: 'US', pageViews: 16, visits: 14 }, { label: 'IN', pageViews: 7, visits: 0 },
        { label: 'Other countries', pageViews: 5, visits: 5 },
      ],
      devices: [{ label: 'mobile', pageViews: 17, visits: 8 }, { label: 'desktop', pageViews: 6, visits: 6 }, { label: 'other', pageViews: 3, visits: 3 }, { label: 'tablet', pageViews: 2, visits: 2 }],
    });
    if (report.status !== 'ready') throw new Error('expected ready');
    expect(report.trend.map(({ date }) => date)).toEqual(['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14']);
    expect(report.trend[1]).toEqual({ date: '2026-11-09', pageViews: 16, visits: 14 });
    expect(report.trend[0]).toEqual({ date: '2026-11-08', pageViews: 0, visits: 0 });
    const json = JSON.stringify(report);
    for (const value of [TOKEN, ZONE, 'private-id', 'T1', 'smarttv', 'clientRefererHost']) expect(json).not.toContain(value);
  });

  it('leaves out the configured IP addresses in every window and rejects anything that is not an address', async () => {
    const cf = mockCloudflare();
    const report = await websiteTraffic({ ...config(), ADMIN_TRAFFIC_EXCLUDE_IPS: ' 203.0.113.7, 2001:DB8::1\n198.51.100.20 ' }, 7, cf.fetcher, NOW);
    expect(cf.calls.queries[0].match(/clientIP_notin: \["203\.0\.113\.7", "2001:db8::1", "198\.51\.100\.20"\]/g)).toHaveLength(3);
    // The addresses go only into the Cloudflare query, never back to the admin.
    for (const ip of ['203.0.113.7', '2001:db8::1', '198.51.100.20']) expect(JSON.stringify(report)).not.toContain(ip);

    expect(excludedIps(undefined)).toEqual([]);
    expect(excludedIps(' , ')).toEqual([]);
    // Valid IPv6 forms are accepted and written the way Cloudflare compares them (RFC 5952).
    expect(excludedIps('::ffff:192.0.2.1 ::FFFF:C000:0201 2001:0db8:0000:0000:0000:0000:0000:0001 2001:db8:0:0:1:0:0:1 ::1 :: fe80::1:2:3:4:5:6 1:2:3:4:5:6:7:8 2001:db8::192.0.2.1')).toEqual([
      '::ffff:192.0.2.1', '::ffff:192.0.2.1', '2001:db8::1', '2001:db8::1:0:0:1', '::1', '::', 'fe80:0:1:2:3:4:5:6', '1:2:3:4:5:6:7:8', '2001:db8::c000:201',
    ]);
    const never = async () => { throw new Error('Network must stay unused'); };
    for (const bad of [
      '256.0.0.1', '1.2.3', '203.0.113.7/24', '"] }', 'example.com', ':', Array(21).fill('1.1.1.1').join(','),
      '1::2::3', '12345::', ':1:2:3:4:5:6:7', '1:2:3:4:5:6:7', '1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7::8', '::ffff:256.0.0.1', '::1.2.3.4:1', 'fe80::1%eth0', 'g::1',
    ]) {
      expect(() => excludedIps(bad)).toThrow();
      expect(await websiteTraffic({ ...config(), ADMIN_TRAFFIC_EXCLUDE_IPS: bad }, 7, never, NOW)).toEqual({ status: 'configuration_error' });
    }
  });

  it('follows the plan limits: shorter windows, retention cut-off and row caps', async () => {
    const cf = mockCloudflare({ settings: { enabled: true, maxDuration: DAY, maxPageSize: 6, notOlderThan: 10 * DAY } });
    const report = await websiteTraffic(config(), 30, cf.fetcher, NOW);
    // Retention of 10 days leaves 9 complete days, one window each, sent in one request.
    expect(report).toMatchObject({ status: 'ready', from: '2026-11-06', to: '2026-11-14', limited: true });
    expect(cf.calls.queries[0].match(/httpRequestsAdaptiveGroups\(limit: 6, orderBy: \[count_DESC\],/g)).toHaveLength(9);

    resetTrafficCache();
    const many = mockCloudflare({ settings: { enabled: true, maxDuration: DAY, maxPageSize: 10_000, notOlderThan: 31 * DAY } });
    await websiteTraffic(config(), 30, many.fetcher, NOW);
    expect(many.calls.reports).toBe(3); // 30 one-day windows, 10 per request
  });

  it('caches reports for five minutes and the plan for an hour, per environment', async () => {
    const cf = mockCloudflare();
    const first = await websiteTraffic(config(), 7, cf.fetcher, NOW);
    expect(await websiteTraffic(config(), 7, cf.fetcher, NOW + 1000)).toEqual(first);
    expect(cf.calls).toMatchObject({ zones: 1, settings: 1, reports: 1 });
    await websiteTraffic(config(), 30, cf.fetcher, NOW + 1000);
    expect(cf.calls).toMatchObject({ zones: 1, settings: 1, reports: 2 });
    expect(await websiteTraffic(config(), 7, cf.fetcher, NOW + 300_000)).toMatchObject({ fetchedAt: NOW + 300_000 });
    expect(cf.calls).toMatchObject({ zones: 1, settings: 1, reports: 3 });
    expect(await websiteTraffic(config('staging.monisplit.com'), 7, cf.fetcher, NOW)).toMatchObject({ hostname: 'staging.monisplit.com' });
    expect(cf.calls).toMatchObject({ zones: 2, settings: 2, reports: 4 });
    expect(cf.calls.queries[3]).toContain('clientRequestHTTPHost_in: ["staging.monisplit.com", "www.staging.monisplit.com"]');
  });

  it('distinguishes disabled, misconfigured and unavailable reports without exposing upstream text', async () => {
    const never = async () => { throw new Error('Network must stay unused'); };
    expect(await websiteTraffic({ ...config(), ADMIN_CF_ANALYTICS_TOKEN: undefined }, 7, never, NOW)).toEqual({ status: 'not_configured' });
    expect(await websiteTraffic(config('monisplit.com', 'short'), 7, never, NOW)).toEqual({ status: 'configuration_error' });
    expect(await websiteTraffic({ ...config(), ADMIN_ORIGIN: 'https://monisplit.com' }, 7, never, NOW)).toEqual({ status: 'configuration_error' });
    const cases: [Mock, string][] = [
      [{ zoneStatus: 403 }, 'configuration_error'],
      [{ zones: [] }, 'configuration_error'],
      [{ settings: { enabled: false, maxDuration: DAY, maxPageSize: 100, notOlderThan: DAY } }, 'configuration_error'],
      [{ errors: [{ message: 'not authorized for that account' }] }, 'configuration_error'],
      [{ errors: [{ message: 'timeout' }] }, 'unavailable'],
      [{ graphqlStatus: 503 }, 'unavailable'],
    ];
    for (const [mock, status] of cases) {
      resetTrafficCache();
      expect(await websiteTraffic(config(), 7, mockCloudflare(mock).fetcher, NOW)).toEqual({ status });
    }
    resetTrafficCache();
    expect(await websiteTraffic(config(), 7, mockCloudflare({ rows: [] }).fetcher, NOW)).toMatchObject({
      status: 'ready', totals: { pageViews: 0, visits: 0 }, pages: [], countries: [],
    });
  });
});
