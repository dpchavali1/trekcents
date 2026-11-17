// Date ranges for the admin Growth charts (stored daily metrics).
export const TRAFFIC_RANGES = [7, 30, 90] as const;
export type TrafficRange = (typeof TRAFFIC_RANGES)[number];

// Website traffic comes from Cloudflare's zone analytics, which keeps about 31 days on every plan.
export const WEBSITE_RANGES = [7, 30] as const;
export type WebsiteRange = (typeof WEBSITE_RANGES)[number];

export interface TrafficCounts {
  /** Successful page loads (HTTP 200/304 GET) of the public pages. */
  pageViews: number;
  /** Cloudflare "visits": page loads whose referrer is another site or empty. */
  visits: number;
}

export interface TrafficBreakdown extends TrafficCounts {
  label: string;
}

export type WebsiteTraffic =
  | { status: 'not_configured' | 'configuration_error' | 'unavailable' }
  | {
    status: 'ready';
    hostname: string;
    days: WebsiteRange;
    fetchedAt: number;
    /** First and last UTC day covered (YYYY-MM-DD); `from` is later than requested when retention cut it short. */
    from: string;
    to: string;
    /** True when retention shortened the range or a row cap may have dropped rows. */
    limited: boolean;
    totals: TrafficCounts;
    trend: ({ date: string } & TrafficCounts)[];
    countries: TrafficBreakdown[];
    pages: TrafficBreakdown[];
    referrers: TrafficBreakdown[];
    devices: TrafficBreakdown[];
  };
