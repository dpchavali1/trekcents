// Light provider profiles: a cue that names the sender, the date order that sender uses, and
// optionally a merchant pattern for wording the generic rules read poorly. Best-effort from
// public message formats; extend from real redacted samples in tests/share/fixtures.
export interface ShareProfile {
  id: string;
  cue: RegExp;
  dayFirst?: boolean; // numeric dates are DD/MM/YYYY (otherwise MM/DD/YYYY); undefined = unknown
  merchant?: RegExp; // capture group 1 is the raw merchant
  currency?: string; // the sender's home currency, used only when an amount carries no currency marker at all
  global?: boolean; // the sender operates in both date-order regions, so an explicit currency outranks dayFirst
}

export const PROFILES: readonly ShareProfile[] = [
  { id: 'hdfc', cue: /\bhdfc\b/i, dayFirst: true, currency: 'INR', merchant: /\b(?:spent|debited|used)\b.*?\bat\s+([^:;|]+?)(?=\s+on\s+\d|\s*:|\s*$)/i },
  { id: 'icici', cue: /\bicici\b/i, dayFirst: true, currency: 'INR', merchant: /\binfo\s*:\s*([^.;|]+?)(?:\.|\s+available|$)/i },
  { id: 'sbi', cue: /\bsbi\b|\bstate bank of india\b/i, dayFirst: true, currency: 'INR', merchant: /\btrf\s+to\s+([^.;|]+?)(?=\s+ref|\.|$)/i },
  // Axis card alerts put the merchant on the line after the timestamp, before the limit line.
  { id: 'axis', cue: /\baxis\s*bank\b/i, dayFirst: true, currency: 'INR', merchant: /\d{1,2}:\d{2}:\d{2}(?:\s*IST)?\s+(?!IST\b)([^.]+?)(?=\s+Avl\b|$)/i },
  { id: 'kotak', cue: /\bkotak\b/i, dayFirst: true, currency: 'INR' },
  // Wallet and pay-app notifications. They are global products, so an explicit currency outranks any date order.
  { id: 'amazonpay', cue: /\bamazon\s*pay\b/i, global: true, merchant: /\b(?:paid|payment of)\b.*?\bto\s+(.+?)(?=\s+(?:successful|using|via|on|with)\b|\.|$)/i },
  { id: 'applepay', cue: /\bapple\s*(?:pay|card|cash)\b/i, global: true, merchant: /\bat\s+(.+?)(?=\s+(?:with|using|on|via)\b|\.|$)/i },
  { id: 'googlewallet', cue: /\bgoogle\s*wallet\b/i, global: true, merchant: /\bat\s+(.+?)(?=\s+(?:with|using|on|via)\b|\.|$)/i },
  { id: 'upi', cue: /\b(?:phonepe|google\s*pay|gpay|paytm|bhim|upi)\b/i, dayFirst: true },
  { id: 'chase', cue: /\bchase\b/i, dayFirst: false, merchant: /\btransaction was made (?:at|to)\s+(.+?)(?=\s+on\s+(?:card|your|[a-z]{3}\b)|\.|$)/i },
  { id: 'amex', cue: /\bamerican express\b|\bamex\b/i, dayFirst: false, global: true, merchant: /\bcharge of\b.*?\bat\s+(.+?)(?:\.|$)/i },
  { id: 'capitalone', cue: /\bcapital one\b/i, dayFirst: false, merchant: /\bpurchase was made at\s+(.+?)(?=\s+on\s|\.|$)/i },
  { id: 'citi', cue: /\bciti(?:bank)?\b/i, dayFirst: false, global: true },
  { id: 'bofa', cue: /\bbofa\b|\bbank of america\b/i, dayFirst: false, merchant: /\bcard\s*-?\s*\d{4},\s*([^,]+?)\s*,/i },
  { id: 'wellsfargo', cue: /\bwells fargo\b/i, dayFirst: false },
  // Merchant cues for receipts and trip/order summaries that name no bank. They say nothing about date order.
  { id: 'uber', cue: /\buber(?:\s*eats)?\b/i, merchant: /\b(uber(?:\s*eats)?)\b/i },
  { id: 'doordash', cue: /\bdoordash\b/i, merchant: /\b(doordash)\b/i },
  { id: 'amazon', cue: /\bamazon(?:\.com|\.in)\b|\bamazon\s+order\b/i, merchant: /\b(amazon(?:\.com|\.in)?)\b/i },
];

export const detectProfile = (text: string): ShareProfile | undefined => PROFILES.find((p) => p.cue.test(text));

// Without a profile, the currency is the best available hint about numeric date order.
const DAY_FIRST_CURRENCIES = new Set(['INR', 'GBP', 'AUD', 'SGD', 'AED', 'EUR', 'KWD']);
const MONTH_FIRST_CURRENCIES = new Set(['USD', 'CAD']);

export function dateOrderHint(profile: ShareProfile | undefined, currencyCode: string | undefined, assumed: boolean | undefined):
  { dayFirst: boolean; confidence: 'HIGH' | 'MEDIUM' } | null {
  const known = !!currencyCode && !assumed && (DAY_FIRST_CURRENCIES.has(currencyCode) || MONTH_FIRST_CURRENCIES.has(currencyCode));
  if (profile?.dayFirst !== undefined && !(profile.global && known)) return { dayFirst: profile.dayFirst, confidence: 'HIGH' };
  if (!currencyCode || assumed) return null; // a bare "$" could be anything
  if (DAY_FIRST_CURRENCIES.has(currencyCode)) return { dayFirst: true, confidence: 'MEDIUM' };
  if (MONTH_FIRST_CURRENCIES.has(currencyCode)) return { dayFirst: false, confidence: 'MEDIUM' };
  return null;
}
