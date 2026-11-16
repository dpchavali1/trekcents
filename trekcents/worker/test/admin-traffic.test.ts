import { beforeAll, describe, expect, it } from 'vitest';
import { fromB64url } from '../src/crypto';
import type { AdminEnv } from '../src/admin/env';
import { trafficRange, websiteTraffic } from '../src/admin/traffic';

const NOW = Date.UTC(2026, 10, 15);
const EMAIL = 'monisplit-reporting@example.iam.gserviceaccount.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
let privateKey: string;
let publicKey: CryptoKey;

beforeAll(async () => {
  const pair = await crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256',
  }, true, ['sign', 'verify']);
  publicKey = pair.publicKey;
  const bytes = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  privateKey = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...bytes))}\n-----END PRIVATE KEY-----\n`;
});

function config(propertyId: string, hostname = 'monisplit.com'): AdminEnv {
  return {
    ENVIRONMENT: hostname === 'monisplit.com' ? 'production' : 'staging',
    ADMIN_ORIGIN: `https://admin.${hostname}`,
    ADMIN_GA4_CONFIG: JSON.stringify({ propertyId, streamId: '12345', client_email: EMAIL, private_key: privateKey }),
  } as AdminEnv;
}

const row = (dims: string[], ...values: number[]) => ({
  dimensionValues: dims.map((value) => ({ value })), metricValues: values.map((value) => ({ value: String(value) })),
});
const fixtures: Record<string, object> = {
  '': { rows: [row([], 9, 12, 31, 2, 8, 2 / 3, 72.5)], metadata: { timeZone: 'America/Chicago' } },
  date: { rows: [row(['20261112'], 7, 8, 16), row(['20261114'], 6, 4, 15)] },
  country: { rows: [row(['United States'], 7), row(['Canada'], 2)], metadata: { subjectToThresholding: true } },
  'country,region': { rows: [row(['United States', 'Illinois'], 6), row(['Canada', 'Ontario'], 2), row(['(not set)', 'Unknown'], 6)] },
  sessionDefaultChannelGroup: { rows: [row(['Organic Search'], 9)] },
  'sessionSource,sessionMedium': { rows: [row(['google', 'organic'], 9), row(['a@example.com', 'organic'], 3)] },
  pagePath: { rows: [row(['/help'], 12), row(['/groups/sensitive-id'], 8), row(['/help?token=abc'], 2)] },
  deviceCategory: { rows: [row(['mobile'], 11), row(['desktop'], 1)] },
};

function mockGoogle(propertyId: string, hostname = 'monisplit.com', days = 7, reports = fixtures) {
  const requests: string[] = [];
  let tokenCalls = 0;
  const fetcher = async (url: string, init?: RequestInit) => {
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeDefined();
    if (url === TOKEN_URL) {
      tokenCalls++;
      const body = init?.body as URLSearchParams;
      expect(body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
      const [head, bodyPart, sig] = body.get('assertion')!.split('.');
      const decoder = new TextDecoder();
      expect(JSON.parse(decoder.decode(fromB64url(head)))).toEqual({ alg: 'RS256', typ: 'JWT' });
      expect(JSON.parse(decoder.decode(fromB64url(bodyPart)))).toMatchObject({ iss: EMAIL, aud: TOKEN_URL, scope: 'https://www.googleapis.com/auth/analytics.readonly' });
      expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, fromB64url(sig), new TextEncoder().encode(`${head}.${bodyPart}`))).toBe(true);
      return Response.json({ access_token: 'server-only-token' });
    }
    expect(url).toBe(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:batchRunReports`);
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer server-only-token');
    const input = JSON.parse(init!.body as string);
    expect(input.requests.length).toBeLessThanOrEqual(5);
    return Response.json({ reports: input.requests.map((request: { dimensions: { name: string }[] }) => {
      const key = request.dimensions.map(({ name }) => name).join(',');
      requests.push(key);
      expect(request).toMatchObject({
        dateRanges: [{ startDate: `${days}daysAgo`, endDate: 'yesterday' }],
        dimensionFilter: { andGroup: { expressions: expect.arrayContaining([
          { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: hostname, caseSensitive: true } } },
          { filter: { fieldName: 'streamId', stringFilter: { matchType: 'EXACT', value: '12345', caseSensitive: true } } },
          { filter: { fieldName: 'pagePath', inListFilter: { values: ['/', '/help', '/get', '/privacy', '/support'], caseSensitive: true } } },
        ]) } },
      });
      return reports[key] ?? {};
    }) });
  };
  return { fetcher, requests, tokenCalls: () => tokenCalls };
}

describe('GA4 website reports', () => {
  it('limits filters to the supported date ranges', () => {
    const url = (q: string) => new URL(`https://admin.monisplit.com/?${q}`);
    expect(trafficRange(url(''))).toBe(30);
    expect(trafficRange(url('days=7'))).toBe(7);
    expect(trafficRange(url('days=90'))).toBe(90);
    for (const q of ['days=7&days=90', 'days=7.0', 'days=91', 'days=']) expect(() => trafficRange(url(q))).toThrow();
  });

  it('signs Google requests, scopes every report, and returns only the permitted aggregates', async () => {
    const google = mockGoogle('100');
    const report = await websiteTraffic(config('100'), 7, google.fetcher, NOW);
    expect(google.requests.sort()).toEqual(Object.keys(fixtures).sort());
    expect(report).toMatchObject({
      status: 'ready', days: 7, timeZone: 'America/Chicago', limited: true,
      totals: { totalUsers: 9, sessions: 12, screenPageViews: 31, newUsers: 2, engagedSessions: 8, averageSessionDuration: 72.5 },
      trend: [
        { date: '2026-11-12', totalUsers: 7, sessions: 8, screenPageViews: 16 },
        { date: '2026-11-14', totalUsers: 6, sessions: 4, screenPageViews: 15 },
      ],
      countries: [{ label: 'United States', value: 7 }],
      regions: [{ label: 'Illinois, United States', value: 6 }],
      sources: [{ label: 'google / organic', value: 9 }],
      pages: [{ label: '/help', value: 12 }],
      devices: [{ label: 'mobile', value: 11 }, { label: 'desktop', value: 1 }],
    });
    const json = JSON.stringify(report);
    for (const value of [EMAIL, 'server-only-token', 'PRIVATE KEY', 'sensitive-id', 'a@example.com', 'token=abc']) expect(json).not.toContain(value);
  });

  it('caches successful reports by range and environment, and refreshes after five minutes', async () => {
    const production = mockGoogle('101');
    const staging = mockGoogle('101', 'staging.monisplit.com');
    const longRange = mockGoogle('101', 'monisplit.com', 90);
    const initial = await websiteTraffic(config('101'), 7, production.fetcher, NOW);
    expect(await websiteTraffic(config('101'), 7, production.fetcher, NOW + 1000)).toEqual(initial);
    expect(production.tokenCalls()).toBe(1);
    expect(await websiteTraffic(config('101', 'staging.monisplit.com'), 7, staging.fetcher, NOW)).toMatchObject({ hostname: 'staging.monisplit.com' });
    expect(staging.tokenCalls()).toBe(1);
    expect(await websiteTraffic(config('101'), 90, longRange.fetcher, NOW)).toMatchObject({ days: 90 });
    expect(longRange.tokenCalls()).toBe(1);
    expect(await websiteTraffic(config('101'), 7, production.fetcher, NOW + 300_000)).toMatchObject({ fetchedAt: NOW + 300_000 });
    expect(production.tokenCalls()).toBe(2);
  });

  it('distinguishes disabled, misconfigured, failed, and empty reports', async () => {
    const never = async () => { throw new Error('Network must stay unused'); };
    expect(await websiteTraffic({} as AdminEnv, 7, never, NOW)).toEqual({ status: 'not_configured' });
    expect(await websiteTraffic({ ...config('101'), ADMIN_GA4_CONFIG: '[bad' }, 7, never, NOW)).toEqual({ status: 'configuration_error' });
    const unavailable = async () => new Response('private upstream error', { status: 429 });
    expect(await websiteTraffic(config('102'), 7, unavailable, NOW)).toEqual({ status: 'unavailable' });
    const denied = async () => new Response('private upstream error', { status: 403 });
    expect(await websiteTraffic(config('102'), 7, denied, NOW)).toEqual({ status: 'configuration_error' });
    const empty = mockGoogle('102', 'monisplit.com', 7, {});
    expect(await websiteTraffic(config('102'), 7, empty.fetcher, NOW)).toMatchObject({ status: 'ready', totals: null, trend: [], countries: [] });
  });
});
