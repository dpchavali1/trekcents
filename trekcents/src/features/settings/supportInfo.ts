// "Copy support diagnostics" (UX 9+ spec 28): a short block a tester can paste into a bug report. Every line comes
// from a fixed allowlist of fields with a fixed shape; nothing is copied from user data. Amounts, descriptions,
// names, email, receipt content and invite tokens are never read here, so they cannot leak by accident.
import { SYNC_RESULTS, type SyncResult } from '../../data/syncStatus';

export interface SupportInfoInput {
  appVersion: string;
  buildNumber: string;
  platform: string;
  apiEnv: string;
  schemaVersion: number;
  groupCount: number;
  pendingOps: number;
  lastSyncAt: number | null;
  lastSyncResult: SyncResult | null;
  pushRegistered: boolean;
  featureHash: string;
  uid: string | null;
}

// Order is the output order. Adding a field means adding it here and to the test.
export const SUPPORT_FIELDS = [
  'App version', 'Build', 'Platform', 'API environment', 'Schema version', 'Groups', 'Pending changes',
  'Last sync', 'Last sync result', 'Push registered', 'Feature config', 'Account',
] as const;

const safeText = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[^A-Za-z0-9._-]/g, '').slice(0, max) : '') || 'unknown';
const safeCount = (v: unknown): string => (typeof v === 'number' && Number.isInteger(v) && v >= 0 ? String(v) : 'unknown');

// A short, non-reversible tag for the enabled-feature set: enough to tell two builds' configs apart.
export function featureConfigHash(flags: Readonly<Record<string, boolean>>): string {
  const text = Object.keys(flags).sort().map((k) => `${k}=${flags[k] ? 1 : 0}`).join(',');
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, '0');
}

export function truncatedUid(uid: string | null): string {
  return uid ? `${safeText(uid, 6)}…` : 'none';
}

export function buildSupportInfo(i: SupportInfoInput): string {
  const lastSyncAt = i.lastSyncAt !== null && Number.isFinite(i.lastSyncAt) ? new Date(i.lastSyncAt).toISOString() : 'never';
  const values: Record<(typeof SUPPORT_FIELDS)[number], string> = {
    'App version': safeText(i.appVersion, 20),
    'Build': safeText(i.buildNumber, 20),
    'Platform': safeText(i.platform, 20),
    'API environment': safeText(i.apiEnv, 40),
    'Schema version': safeCount(i.schemaVersion),
    'Groups': safeCount(i.groupCount),
    'Pending changes': safeCount(i.pendingOps),
    'Last sync': lastSyncAt,
    'Last sync result': i.lastSyncResult !== null && SYNC_RESULTS.includes(i.lastSyncResult) ? i.lastSyncResult : 'none yet',
    'Push registered': i.pushRegistered ? 'yes' : 'no',
    'Feature config': safeText(i.featureHash, 8),
    'Account': truncatedUid(i.uid),
  };
  return ['MoniSplit support info', ...SUPPORT_FIELDS.map((f) => `${f}: ${values[f]}`)].join('\n');
}
