// Light provider profiles: a cue that names the sender, the date order that sender uses, and
// optionally a merchant pattern for wording the generic rules read poorly. Best-effort from
// public message formats; extend from real redacted samples in tests/share/fixtures.
export interface ShareProfile {
  id: string;
  cue: RegExp;
  dayFirst?: boolean; // numeric dates are DD/MM/YYYY (otherwise MM/DD/YYYY); undefined = unknown
  merchant?: RegExp; // capture group 1 is the raw merchant
}

export const PROFILES: readonly ShareProfile[] = [
  { id: 'hdfc', cue: /\bhdfc\b/i, dayFirst: true, merchant: /\b(?:spent|debited)\b.*?\bat\s+([^:;|]+?)(?=\s+on\s+\d|\s*:|\s*$)/i },
  { id: 'icici', cue: /\bicici\b/i, dayFirst: true, merchant: /\binfo\s*:\s*([^.;|]+?)(?:\.|\s+available|$)/i },
  { id: 'sbi', cue: /\bsbi\b|\bstate bank of india\b/i, dayFirst: true, merchant: /\btrf\s+to\s+([^.;|]+?)(?=\s+ref|\.|$)/i },
  { id: 'axis', cue: /\baxis\s*bank\b/i, dayFirst: true },
  { id: 'upi', cue: /\b(?:phonepe|google\s*pay|gpay|paytm|bhim|upi)\b/i, dayFirst: true },
  { id: 'chase', cue: /\bchase\b/i, dayFirst: false, merchant: /\btransaction was made (?:at|to)\s+(.+?)(?=\s+on\s+(?:card|your|[a-z]{3}\b)|\.|$)/i },
  { id: 'amex', cue: /\bamerican express\b|\bamex\b/i, dayFirst: false, merchant: /\bcharge of\b.*?\bat\s+(.+?)(?:\.|$)/i },
  { id: 'capitalone', cue: /\bcapital one\b/i, dayFirst: false, merchant: /\bpurchase was made at\s+(.+?)(?=\s+on\s|\.|$)/i },
  { id: 'citi', cue: /\bciti(?:bank)?\b/i, dayFirst: false },
];

export const detectProfile = (text: string): ShareProfile | undefined => PROFILES.find((p) => p.cue.test(text));

// Without a profile, the currency is the best available hint about numeric date order.
const DAY_FIRST_CURRENCIES = new Set(['INR', 'GBP', 'AUD', 'SGD', 'AED', 'EUR', 'KWD']);
const MONTH_FIRST_CURRENCIES = new Set(['USD', 'CAD']);

export function dateOrderHint(profile: ShareProfile | undefined, currencyCode: string | undefined, assumed: boolean | undefined):
  { dayFirst: boolean; confidence: 'HIGH' | 'MEDIUM' } | null {
  if (profile?.dayFirst !== undefined) return { dayFirst: profile.dayFirst, confidence: 'HIGH' };
  if (!currencyCode || assumed) return null; // a bare "$" could be anything
  if (DAY_FIRST_CURRENCIES.has(currencyCode)) return { dayFirst: true, confidence: 'MEDIUM' };
  if (MONTH_FIRST_CURRENCIES.has(currencyCode)) return { dayFirst: false, confidence: 'MEDIUM' };
  return null;
}
