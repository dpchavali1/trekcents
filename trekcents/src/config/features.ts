// Feature flags for the high-value features roadmap (MoniSplit_High_Value_Features spec section 18).
// Each flag lets a broken experimental feature be turned off without touching normal expense entry.
// Defaults live here; a build can override them with EXPO_PUBLIC_FEATURES, a comma list such as
// "recurringExpenses,-smartParserV2" (a leading "-" turns a flag off). Unknown names are ignored.

export const FEATURE_DEFAULTS = {
  smartParserV2: true, // already shipped: one-tap card for high-confidence shares
  multiTransactionScreenshot: true,
  receiptItemization: true,
  advancedSplits: true,
  multiplePayers: true,
  recurringExpenses: true,
  expenseSearch: true,
  merchantMemory: true,
  settlementRequests: true,
  groupInsights: true,
  splitwiseImport: true,
  guestLinks: true, // read-only balance page for people without the app; needs the Worker's FEATURES_ON guestLinks
  dailyTips: true, // Home tip card, one feature tip a day (src/help/tips.ts)
  sampleGroup: true, // "Try with a sample group": a cloud group filled from the scenario plan, deletable with v2DeleteGroup
} as const;

export type Feature = keyof typeof FEATURE_DEFAULTS;

export function parseFeatureOverrides(raw: string | undefined): Partial<Record<Feature, boolean>> {
  const out: Partial<Record<Feature, boolean>> = {};
  for (const part of (raw ?? '').split(',')) {
    const token = part.trim();
    const off = token.startsWith('-');
    const name = off ? token.slice(1) : token;
    if (Object.prototype.hasOwnProperty.call(FEATURE_DEFAULTS, name)) out[name as Feature] = !off;
  }
  return out;
}

// Read once per bundle: Expo inlines EXPO_PUBLIC_* at build time, so this cannot change at runtime.
const overrides = parseFeatureOverrides(process.env.EXPO_PUBLIC_FEATURES);

// Remote kill switch (Worker GET /v1/config): names to switch off. It can only turn a feature off, never on, and
// unknown names are ignored. Set from the cached value at startup and again after each fetch.
let remoteOff: ReadonlySet<Feature> = new Set();

export function parseKillList(raw: unknown): Feature[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((n): n is Feature => typeof n === 'string' && Object.prototype.hasOwnProperty.call(FEATURE_DEFAULTS, n));
}

// Screens already showing re-render when the list changes (see ./useFeatures); a repeat of the same list is quiet.
let version = 0;
const listeners = new Set<() => void>();

export function subscribeFeatures(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const featuresVersion = () => version;

export function setRemoteOff(features: readonly Feature[]): void {
  const next = new Set(features);
  if (next.size === remoteOff.size && [...next].every((f) => remoteOff.has(f))) return;
  remoteOff = next;
  version += 1;
  for (const l of [...listeners]) l();
}

export function isEnabled(feature: Feature): boolean {
  return (overrides[feature] ?? FEATURE_DEFAULTS[feature]) && !remoteOff.has(feature);
}
