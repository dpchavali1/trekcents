// Feature flags for the high-value features roadmap (MoniSplit_High_Value_Features spec section 18).
// Each flag lets a broken experimental feature be turned off without touching normal expense entry.
// Defaults live here; a build can override them with EXPO_PUBLIC_FEATURES, a comma list such as
// "recurringExpenses,-smartParserV2" (a leading "-" turns a flag off). Unknown names are ignored.

export const FEATURE_DEFAULTS = {
  smartParserV2: true, // already shipped: one-tap card for high-confidence shares
  multiTransactionScreenshot: false,
  receiptItemization: false,
  advancedSplits: false,
  multiplePayers: false,
  recurringExpenses: false,
  expenseSearch: false,
  merchantMemory: false,
  settlementRequests: false,
  groupInsights: false,
  splitwiseImport: false,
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

export function isEnabled(feature: Feature): boolean {
  return overrides[feature] ?? FEATURE_DEFAULTS[feature];
}
