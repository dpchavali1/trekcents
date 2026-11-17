import { WEBSITE_RANGES, type TrafficBreakdown, type TrafficCounts, type WebsiteRange, type WebsiteTraffic } from '../../../src/domain/adminTraffic';
import { commandError } from '../errors';
import { log } from '../log';
import type { Fetch } from '../webauth/googleOidc';
import type { AdminEnv } from './env';

// Website traffic from Cloudflare's own zone analytics: the requests Cloudflare already serves for monisplit.com.
// Nothing runs in visitors' browsers and nothing new is collected. Only aggregate counts leave Cloudflare.
const API = 'https://api.cloudflare.com/client/v4';
const PUBLIC_PATHS = ['/', '/help', '/get', '/privacy', '/support'];
const DAY_MS = 86_400_000;
const REPORT_TTL_MS = 5 * 60_000;
const PLAN_TTL_MS = 60 * 60_000;
const MAX_ROWS = 10_000;
const MAX_CHUNKS = 62;
const CHUNKS_PER_REQUEST = 10;
const TOP_ROWS = 20;
// Countries with fewer page views than this are folded into "Other".
const MIN_GROUP = 5;
const DEVICES = new Set(['desktop', 'mobile', 'tablet']);
// Cloudflare's user-agent classes that are not people: scanners, scripts and link previews report as Unknown.
// Classes containing "Bot" (GoogleBot, BingBot, ...) catch crawlers that Cloudflare could not verify.
const NON_BROWSERS = ['Unknown', 'Curl', 'ChromeHeadless'];
const MAX_EXCLUDED_IPS = 20;
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const HEX_GROUP = /^[0-9a-f]{1,4}$/;

/** Parses an IPv6 address (RFC 4291 text forms, incl. one `::` and an embedded IPv4 tail) into its RFC 5952 form, or null. */
function canonicalIpv6(text: string): string | null {
  const ip = text.toLowerCase();
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const groups = (part: string) => (part === '' ? [] : part.split(':'));
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  const last = halves.length === 2 ? tail : head;
  let v4: number[] = [];
  if (last.length && last[last.length - 1].includes('.')) {
    const dotted = last.pop()!;
    if (!IPV4.test(dotted)) return null;
    const [a, b, c, d] = dotted.split('.').map(Number);
    v4 = [(a << 8) | b, (c << 8) | d];
  }
  if (![...head, ...tail].every((g) => HEX_GROUP.test(g))) return null;
  const known = head.length + tail.length + v4.length;
  if (halves.length === 2 ? known > 7 : known !== 8) return null;
  const words = [...head.map((g) => parseInt(g, 16)), ...Array(8 - known).fill(0), ...tail.map((g) => parseInt(g, 16)), ...v4];
  // IPv4-mapped addresses keep the dotted tail (RFC 5952 section 5).
  if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
    return `::ffff:${words[6] >> 8}.${words[6] & 255}.${words[7] >> 8}.${words[7] & 255}`;
  }
  // Compress the first longest run of two or more zero words.
  let best = -1, bestLen = 1;
  for (let i = 0; i < 8;) {
    let j = i;
    while (j < 8 && words[j] === 0) j++;
    if (j - i > bestLen) { best = i; bestLen = j - i; }
    i = j === i ? i + 1 : j;
  }
  const hex = words.map((w) => w.toString(16));
  if (best < 0) return hex.join(':');
  return `${hex.slice(0, best).join(':')}::${hex.slice(best + bestLen).join(':')}`;
}

/**
 * ADMIN_TRAFFIC_EXCLUDE_IPS: exact addresses (comma or space separated) whose requests are not counted, e.g. the owner's.
 * Returned in canonical form, because Cloudflare's `clientIP` filter compares text.
 */
export function excludedIps(value: string | undefined): string[] {
  const ips = (value ?? '').split(/[\s,]+/).filter(Boolean);
  if (ips.length > MAX_EXCLUDED_IPS) throw new Error('Invalid excluded IPs');
  return ips.map((ip) => {
    const canonical = IPV4.test(ip) ? ip : canonicalIpv6(ip);
    if (!canonical) throw new Error('Invalid excluded IPs');
    return canonical;
  });
}

interface Plan { zoneId: string; maxDurationMs: number; maxRows: number; notOlderThanMs: number }
interface Row {
  count: number;
  sum: { visits: number };
  dimensions: { date: string; clientRequestPath: string; clientCountryName: string; clientDeviceType: string };
}

type Ready = Extract<WebsiteTraffic, { status: 'ready' }>;
const reports = new Map<string, Ready>();
const plans = new Map<string, { plan: Plan; at: number }>();

class UpstreamError extends Error {
  constructor(readonly reason: string, readonly status?: number) { super('Cloudflare analytics request failed'); }
}

export function trafficRange(url: URL): WebsiteRange {
  const filters = url.searchParams.getAll('days');
  if (filters.length === 0) return 30;
  const range = WEBSITE_RANGES.find((days) => String(days) === filters[0]);
  if (filters.length !== 1 || range === undefined) {
    throw commandError('invalid-argument', 'INVALID_ARGUMENT', 'Choose 7 or 30 days.');
  }
  return range;
}

async function cfJson(fetcher: Fetch, token: string, path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetcher(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    redirect: 'manual', // Workers' fetch rejects 'error'; the API never redirects, and a 3xx fails the !ok check below.
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new UpstreamError('http', response.status);
  }
  return response.json();
}

async function graphql(fetcher: Fetch, token: string, query: string): Promise<Record<string, unknown>> {
  const body = await cfJson(fetcher, token, '/graphql', { method: 'POST', body: JSON.stringify({ query }) }) as {
    data?: { viewer?: { zones?: Record<string, unknown>[] } }; errors?: { message?: unknown }[] | null;
  };
  if (body.errors?.length) {
    // Error text is never returned to the dashboard; it only decides between "check the token" and "try again".
    const denied = body.errors.some(({ message }) => typeof message === 'string' && /authz|authoriz|permission|access/i.test(message));
    throw new UpstreamError('graphql', denied ? 403 : undefined);
  }
  const zone = body.data?.viewer?.zones?.[0];
  if (!zone) throw new UpstreamError('zone-missing', 403);
  return zone;
}

async function loadPlan(fetcher: Fetch, token: string, zoneName: string): Promise<Plan> {
  const zones = await cfJson(fetcher, token, `/zones?name=${encodeURIComponent(zoneName)}`) as { result?: { id?: unknown }[] };
  const zoneId = zones.result?.[0]?.id;
  if (typeof zoneId !== 'string' || !/^[0-9a-f]{32}$/.test(zoneId)) throw new UpstreamError('zone-not-found', 404);
  const zone = await graphql(fetcher, token, `{ viewer { zones(filter: { zoneTag: "${zoneId}" }) { settings {
    httpRequestsAdaptiveGroups { enabled maxDuration maxPageSize notOlderThan } } } } }`);
  const limits = (zone.settings as { httpRequestsAdaptiveGroups?: Record<string, unknown> } | undefined)?.httpRequestsAdaptiveGroups;
  const seconds = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : NaN;
  const maxDuration = seconds(limits?.maxDuration);
  const notOlderThan = seconds(limits?.notOlderThan);
  const maxPageSize = seconds(limits?.maxPageSize);
  if (limits?.enabled !== true || !maxDuration || !notOlderThan || !maxPageSize) throw new UpstreamError('dataset-unavailable', 403);
  return { zoneId, maxDurationMs: maxDuration * 1000, maxRows: Math.min(maxPageSize, MAX_ROWS), notOlderThanMs: notOlderThan * 1000 };
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const instant = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

/** Splits [start, end) into windows no longer than the plan allows, whole days when the plan allows a day or more. */
function windows(start: number, end: number, maxDurationMs: number): [number, number][] {
  const size = maxDurationMs >= DAY_MS ? Math.floor(maxDurationMs / DAY_MS) * DAY_MS : maxDurationMs;
  const out: [number, number][] = [];
  for (let from = start; from < end; from += size) out.push([from, Math.min(from + size, end)]);
  return out;
}

function chunkQuery(plan: Plan, hostname: string, chunks: [number, number][], skipIps: string[]): string {
  const list = (values: string[]) => values.map((value) => JSON.stringify(value)).join(', ');
  const paths = list(PUBLIC_PATHS);
  // Verified bots have a category; everyone else has "". Field names checked against the Free plan's dataset on 2026-11-16.
  const people = `verifiedBotCategory: "", userAgentBrowser_notin: [${list(NON_BROWSERS)}], userAgentBrowser_notlike: "%Bot%"`
    + (skipIps.length ? `, clientIP_notin: [${list(skipIps)}]` : '');
  // The consumer Worker also serves www.<host> without redirecting, so both names are the public site.
  const hosts = [hostname, `www.${hostname}`].map((host) => JSON.stringify(host)).join(', ');
  // Largest groups first, so a window that hits the row cap drops only the smallest groups.
  const aliases = chunks.map(([from, to], i) => `c${i}: httpRequestsAdaptiveGroups(limit: ${plan.maxRows}, orderBy: [count_DESC], filter: {
      datetime_geq: "${instant(from)}", datetime_lt: "${instant(to)}",
      clientRequestHTTPHost_in: [${hosts}], requestSource: "eyeball", clientRequestHTTPMethodName: "GET",
      clientRequestPath_in: [${paths}], edgeResponseStatus_in: [200, 304],
      ${people}
    }) { count sum { visits } dimensions { date clientRequestPath clientCountryName clientDeviceType } }`);
  return `{ viewer { zones(filter: { zoneTag: "${plan.zoneId}" }) { ${aliases.join('\n')} } } }`;
}

function validRow(row: unknown): row is Row {
  const r = row as Row;
  const n = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  return Boolean(r && n(r.count) && n(r.sum?.visits) && r.dimensions && /^\d{4}-\d{2}-\d{2}$/.test(r.dimensions.date));
}

class Tally {
  private readonly rows = new Map<string, TrafficCounts>();
  add(label: string, row: Row) {
    const current = this.rows.get(label) ?? { pageViews: 0, visits: 0 };
    this.rows.set(label, { pageViews: current.pageViews + row.count, visits: current.visits + row.sum.visits });
  }
  get(label: string): TrafficCounts { return this.rows.get(label) ?? { pageViews: 0, visits: 0 }; }
  /** Top rows by page views; small groups and the tail are folded into `other` so no row describes only a few visitors. */
  ranked(other?: string, minimum = 0): TrafficBreakdown[] {
    const sorted = [...this.rows].map(([label, counts]) => ({ label, ...counts })).sort((a, b) => b.pageViews - a.pageViews || a.label.localeCompare(b.label));
    const kept = sorted.filter((row) => row.label !== other && row.pageViews >= minimum).slice(0, TOP_ROWS);
    if (!other) return kept;
    const folded = sorted.filter((row) => !kept.includes(row));
    if (folded.length === 0) return kept;
    return [...kept, folded.reduce((acc, row) => ({ ...acc, pageViews: acc.pageViews + row.pageViews, visits: acc.visits + row.visits }), { label: other, pageViews: 0, visits: 0 })];
  }
}

function country(code: string): string {
  return /^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1' ? code : 'Unknown';
}

async function readReport(fetcher: Fetch, token: string, plan: Plan, hostname: string, days: WebsiteRange, now: number, skipIps: string[]): Promise<Ready> {
  const end = Math.floor(now / DAY_MS) * DAY_MS; // start of today, UTC: only complete days
  let start = end - days * DAY_MS;
  let limited = false;
  const earliest = now - plan.notOlderThanMs + 10 * 60_000; // margin so the oldest window is still readable when it runs
  if (start < earliest) {
    start = Math.ceil(earliest / DAY_MS) * DAY_MS;
    limited = true;
  }
  if (start >= end) throw new UpstreamError('retention-too-short', 403);
  const chunks = windows(start, end, plan.maxDurationMs);
  if (chunks.length > MAX_CHUNKS) throw new UpstreamError('window-too-small', 403);

  const batches: [number, number][][] = [];
  for (let i = 0; i < chunks.length; i += CHUNKS_PER_REQUEST) batches.push(chunks.slice(i, i + CHUNKS_PER_REQUEST));
  const results = await Promise.all(batches.map(async (batch) => {
    const zone = await graphql(fetcher, token, chunkQuery(plan, hostname, batch, skipIps));
    return batch.map((_, i) => {
      const rows = zone[`c${i}`];
      if (!Array.isArray(rows)) throw new UpstreamError('bad-shape');
      if (rows.length >= plan.maxRows) limited = true;
      return rows;
    });
  }));

  const daily = new Tally();
  const countries = new Tally();
  const pages = new Tally();
  const devices = new Tally();
  const totals = new Tally();
  for (const row of results.flat(2)) {
    if (!validRow(row) || !PUBLIC_PATHS.includes(row.dimensions.clientRequestPath)) continue;
    const { date, clientRequestPath, clientCountryName, clientDeviceType } = row.dimensions;
    totals.add('all', row);
    daily.add(date, row);
    pages.add(clientRequestPath, row);
    countries.add(country(clientCountryName ?? ''), row);
    devices.add(DEVICES.has(clientDeviceType) ? clientDeviceType : 'other', row);
  }

  const trend: Ready['trend'] = [];
  for (let at = start; at < end; at += DAY_MS) trend.push({ date: day(at), ...daily.get(day(at)) });
  return {
    status: 'ready',
    hostname,
    days,
    fetchedAt: now,
    from: day(start),
    to: day(end - DAY_MS),
    limited,
    totals: totals.get('all'),
    trend,
    countries: countries.ranked('Other countries', MIN_GROUP),
    pages: pages.ranked(),
    devices: devices.ranked(),
  };
}

export async function websiteTraffic(env: AdminEnv, days: WebsiteRange, fetcher: Fetch, now: number): Promise<WebsiteTraffic> {
  const token = env.ADMIN_CF_ANALYTICS_TOKEN;
  if (!token) return { status: 'not_configured' };
  let hostname: string;
  let skipIps: string[];
  try {
    skipIps = excludedIps(env.ADMIN_TRAFFIC_EXCLUDE_IPS);
    // The admin origin is deployment-controlled. Only its matching public host can be reported.
    const admin = new URL(env.ADMIN_ORIGIN).hostname;
    if (!admin.startsWith('admin.')) throw new Error('Invalid admin hostname');
    hostname = admin.slice('admin.'.length);
    if (!/^[!-~]{20,512}$/.test(token)) throw new Error('Invalid token');
  } catch {
    log('traffic-report-failed', { reason: 'invalid-config' });
    return { status: 'configuration_error' };
  }

  const key = JSON.stringify([env.ENVIRONMENT, hostname, days]);
  const cached = reports.get(key);
  if (cached && now >= cached.fetchedAt && now - cached.fetchedAt < REPORT_TTL_MS) return cached;
  try {
    const zoneName = hostname.split('.').slice(-2).join('.');
    const planKey = JSON.stringify([env.ENVIRONMENT, zoneName]);
    let entry = plans.get(planKey);
    if (!entry || now < entry.at || now - entry.at >= PLAN_TTL_MS) {
      entry = { plan: await loadPlan(fetcher, token, zoneName), at: now };
      plans.set(planKey, entry);
    }
    const result = await readReport(fetcher, token, entry.plan, hostname, days, now, skipIps);
    if (reports.size >= 12) reports.clear();
    reports.set(key, result);
    return result;
  } catch (error) {
    const { reason, status } = error instanceof UpstreamError ? error : { reason: 'unexpected', status: undefined };
    log('traffic-report-failed', { reason, status });
    const configurationError = status === 400 || status === 401 || status === 403 || status === 404;
    return { status: configurationError ? 'configuration_error' : 'unavailable' };
  }
}

/** Test hook: forget cached plans and reports. */
export function resetTrafficCache() {
  reports.clear();
  plans.clear();
}
