export const TRAFFIC_RANGES = [7, 30, 90] as const;
export type TrafficRange = (typeof TRAFFIC_RANGES)[number];

export interface TrafficCounts {
  totalUsers: number;
  sessions: number;
  screenPageViews: number;
}

export interface TrafficTotals extends TrafficCounts {
  newUsers: number;
  engagedSessions: number;
  engagementRate: number;
  averageSessionDuration: number;
}

export interface TrafficBreakdown {
  label: string;
  value: number;
}

export type WebsiteTraffic =
  | { status: 'not_configured' | 'configuration_error' | 'unavailable' }
  | {
    status: 'ready';
    hostname: string;
    days: TrafficRange;
    fetchedAt: number;
    timeZone: string | null;
    limited: boolean;
    totals: TrafficTotals | null;
    trend: ({ date: string } & TrafficCounts)[];
    countries: TrafficBreakdown[];
    regions: TrafficBreakdown[];
    channels: TrafficBreakdown[];
    sources: TrafficBreakdown[];
    pages: TrafficBreakdown[];
    devices: TrafficBreakdown[];
  };
