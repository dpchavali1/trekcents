import { TRAFFIC_RANGES, type TrafficRange, type WebsiteTraffic } from '../../../src/domain/adminTraffic';
import { b64url } from '../crypto';
import { commandError } from '../errors';
import { log } from '../log';
import type { Fetch } from '../webauth/googleOidc';
import type { AdminEnv } from './env';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/analytics.readonly';
const PUBLIC_PATHS = ['/', '/help', '/get', '/privacy', '/support'];
const MIN_GEO_USERS = 5;
const CACHE_TTL_MS = 5 * 60_000;
const TREND_METRICS = ['totalUsers', 'sessions', 'screenPageViews'];
const TOTAL_METRICS = [...TREND_METRICS, 'newUsers', 'engagedSessions', 'engagementRate', 'averageSessionDuration'];
// GA source/medium fields can come from user-controlled UTM values. Only return registered labels.
const SAFE_SOURCES = new Set(['(direct)', 'google', 'bing', 'duckduckgo', 'yahoo', 'facebook', 'instagram', 'linkedin', 'reddit', 'youtube', 'tiktok', 'x', 'twitter']);
const SAFE_MEDIA = new Set(['(none)', 'organic', 'referral', 'social', 'email', 'cpc', 'paid_social']);

interface Config {
  propertyId: string;
  streamId: string;
  clientEmail: string;
  privateKey: string;
  hostname: string;
}

interface Row {
  dimensionValues?: { value: string }[];
  metricValues: { value: string }[];
}

interface Report {
  rows?: Row[];
  metadata?: { timeZone?: string; subjectToThresholding?: boolean; dataLossFromOtherRow?: boolean; samplingMetadatas?: unknown[] };
}

type Ready = Extract<WebsiteTraffic, { status: 'ready' }>;
const cache = new Map<string, Ready>();

export function trafficRange(url: URL): TrafficRange {
  const filters = url.searchParams.getAll('days');
  if (filters.length === 0) return 30;
  const range = TRAFFIC_RANGES.find((days) => String(days) === filters[0]);
  if (filters.length !== 1 || range === undefined) {
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Choose 7, 30 or 90 days.');
  }
  return range;
}

function configFrom(secret: string, hostname: string): Config {
  const { propertyId, streamId, client_email: clientEmail, private_key: privateKey } = JSON.parse(secret);
  const numericId = (value: unknown): value is string => typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value);
  if (!numericId(propertyId) || !numericId(streamId)
    || typeof clientEmail !== 'string' || !/^[a-z0-9_-]+@[a-z0-9.-]+\.gserviceaccount\.com$/.test(clientEmail)
    || typeof privateKey !== 'string' || !privateKey.startsWith('-----BEGIN PRIVATE KEY-----')) {
    throw new Error('Invalid GA4 configuration');
  }
  return { propertyId, streamId, clientEmail, privateKey, hostname };
}

class GoogleError extends Error {
  constructor(readonly status: number) { super('Google request failed'); }
}

async function googleJson(fetcher: Fetch, url: string, init: RequestInit): Promise<unknown> {
  const response = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(6_000) });
  if (!response.ok) {
    await response.body?.cancel();
    throw new GoogleError(response.status);
  }
  return response.json();
}

async function accessToken(config: Config, fetcher: Fetch, now: number): Promise<string> {
  const pem = config.privateKey.replace('-----BEGIN PRIVATE KEY-----', '').replace('-----END PRIVATE KEY-----', '').replace(/\s/g, '');
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from(atob(pem), (c) => c.charCodeAt(0)),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const encoder = new TextEncoder();
  const encode = (value: object) => b64url(encoder.encode(JSON.stringify(value)));
  const iat = Math.floor(now / 1000);
  const claims = encode({ iss: config.clientEmail, aud: TOKEN_URL, scope: SCOPE, iat, exp: iat + 300 });
  const payload = `${encode({ alg: 'RS256', typ: 'JWT' })}.${claims}`;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encoder.encode(payload));

  const data = await googleJson(fetcher, TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${payload}.${b64url(new Uint8Array(signature))}`,
    }),
  }) as { access_token?: unknown };
  if (typeof data.access_token !== 'string' || !/^[!-~]{1,4096}$/.test(data.access_token)) {
    throw new Error('Invalid Google token response');
  }
  return data.access_token;
}

function reportRequests(config: Config, days: TrafficRange) {
  const exact = (fieldName: string, value: string) => ({ filter: { fieldName, stringFilter: { matchType: 'EXACT', value, caseSensitive: true } } });
  const base = {
    dateRanges: [{ startDate: `${days}daysAgo`, endDate: 'yesterday' }],
    dimensionFilter: { andGroup: { expressions: [
      exact('streamId', config.streamId),
      exact('hostName', config.hostname),
      { filter: { fieldName: 'pagePath', inListFilter: { values: PUBLIC_PATHS, caseSensitive: true } } },
    ] } },
  };
  const report = (dimensions: string[], metrics: string[]) => ({
    ...base, dimensions: dimensions.map((name) => ({ name })), metrics: metrics.map((name) => ({ name })),
  });
  const ranked = (dimensions: string[], metricName: string) => ({
    ...report(dimensions, [metricName]), limit: '20', orderBys: [{ metric: { metricName }, desc: true }],
  });
  const geo = (dimensions: string[]) => ({
    ...ranked(dimensions, 'totalUsers'),
    metricFilter: { filter: { fieldName: 'totalUsers', numericFilter: { operation: 'GREATER_THAN_OR_EQUAL', value: { int64Value: String(MIN_GEO_USERS) } } } },
  });
  const sources = ranked(['sessionSource', 'sessionMedium'], 'sessions');
  const inList = (fieldName: string, values: string[]) => ({ filter: { fieldName, inListFilter: { values, caseSensitive: true } } });
  sources.dimensionFilter = { andGroup: { expressions: [
    ...base.dimensionFilter.andGroup.expressions,
    inList('sessionSource', [...SAFE_SOURCES]),
    inList('sessionMedium', [...SAFE_MEDIA]),
  ] } };
  return [
    [
      report([], TOTAL_METRICS),
      { ...report(['date'], TREND_METRICS), limit: String(days), orderBys: [{ dimension: { dimensionName: 'date' } }] },
      geo(['country']),
      geo(['country', 'region']),
    ],
    [
      ranked(['sessionDefaultChannelGroup'], 'sessions'),
      sources,
      ranked(['pagePath'], 'screenPageViews'),
      ranked(['deviceCategory'], 'sessions'),
    ],
  ];
}

function metric(row: Row, index: number): number {
  const raw = row.metricValues[index]?.value;
  const value = Number(raw);
  if (typeof raw !== 'string' || !raw.trim() || !Number.isFinite(value) || value < 0) throw new Error('Invalid GA4 metric');
  return value;
}

const trafficCounts = (row: Row) => ({
  totalUsers: metric(row, 0),
  sessions: metric(row, 1),
  screenPageViews: metric(row, 2),
});

function breakdown(report: Report, getLabel: (values: string[]) => string | undefined, minimum = 0) {
  return (report.rows ?? []).flatMap((row) => {
    const label = getLabel((row.dimensionValues ?? []).map(({ value }) => value));
    const value = metric(row, 0);
    return label && value >= minimum ? [{ label, value }] : [];
  });
}

const safeLabel = (value: string | undefined) => typeof value === 'string' && /^[\p{L}\p{M}0-9 .’',()&+-]{1,100}$/u.test(value);
const knownGeography = (value: string | undefined) => safeLabel(value) && value !== '(not set)' && value !== '(other)';

async function readReport(config: Config, days: TrafficRange, fetcher: Fetch, now: number): Promise<Ready> {
  const token = await accessToken(config, fetcher, now);
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${config.propertyId}:batchRunReports`;
  const batches = await Promise.all(reportRequests(config, days).map(async (requests) => {
    const result = await googleJson(fetcher, endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests }),
    }) as { reports?: Report[] };
    if (!Array.isArray(result.reports) || result.reports.length !== requests.length) throw new Error('Invalid GA4 batch');
    return result.reports;
  }));
  const reports = batches.flat();
  const [summary, daily, countries, regions, channels, sources, pages, devices] = reports;
  const row = summary.rows?.[0];
  return {
    status: 'ready',
    hostname: config.hostname,
    days,
    fetchedAt: now,
    timeZone: summary.metadata?.timeZone ?? null,
    limited: reports.some(({ metadata }) => Boolean(metadata?.subjectToThresholding || metadata?.dataLossFromOtherRow || metadata?.samplingMetadatas?.length)),
    totals: row ? {
      ...trafficCounts(row),
      newUsers: metric(row, 3),
      engagedSessions: metric(row, 4),
      engagementRate: metric(row, 5),
      averageSessionDuration: metric(row, 6),
    } : null,
    trend: (daily.rows ?? []).map((point) => {
      const raw = point.dimensionValues?.[0]?.value ?? '';
      if (!/^\d{8}$/.test(raw)) throw new Error('Invalid GA4 date');
      const date = `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6)}`;
      if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error('Invalid GA4 date');
      return { date, ...trafficCounts(point) };
    }),
    countries: breakdown(countries, ([country]) => knownGeography(country) ? country : undefined, MIN_GEO_USERS),
    regions: breakdown(regions, ([country, region]) => knownGeography(country) && knownGeography(region) ? `${region}, ${country}` : undefined, MIN_GEO_USERS),
    channels: breakdown(channels, ([channel]) => safeLabel(channel) ? channel : undefined),
    sources: breakdown(sources, ([source, medium]) => SAFE_SOURCES.has(source) && SAFE_MEDIA.has(medium) ? `${source} / ${medium}` : undefined),
    pages: breakdown(pages, ([page]) => PUBLIC_PATHS.includes(page) ? page : undefined),
    devices: breakdown(devices, ([device]) => ['desktop', 'mobile', 'tablet', 'smart tv'].includes(device) ? device : undefined),
  };
}

export async function websiteTraffic(env: AdminEnv, days: TrafficRange, fetcher: Fetch, now: number): Promise<WebsiteTraffic> {
  if (!env.ADMIN_GA4_CONFIG) return { status: 'not_configured' };
  let config: Config;
  try {
    // The admin origin is deployment-controlled. Only its matching public host can be reported.
    const { hostname } = new URL(env.ADMIN_ORIGIN);
    if (!hostname.startsWith('admin.')) throw new Error('Invalid admin hostname');
    config = configFrom(env.ADMIN_GA4_CONFIG, hostname.slice('admin.'.length));
  } catch {
    log('ga4-report-failed', { reason: 'invalid-config' });
    return { status: 'configuration_error' };
  }

  const key = JSON.stringify([env.ENVIRONMENT, config.hostname, config.propertyId, config.streamId, config.clientEmail, days]);
  const cached = cache.get(key);
  if (cached && now >= cached.fetchedAt && now - cached.fetchedAt < CACHE_TTL_MS) return cached;
  try {
    const result = await readReport(config, days, fetcher, now);
    if (cache.size >= 12) cache.clear();
    cache.set(key, result);
    return result;
  } catch (error) {
    const status = error instanceof GoogleError ? error.status : undefined;
    log('ga4-report-failed', { status, reason: 'upstream' });
    const configurationError = status === 400 || status === 401 || status === 403 || status === 404;
    return { status: configurationError ? 'configuration_error' : 'unavailable' };
  }
}
