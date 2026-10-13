// Turns bank-statement merchant strings into something a person would type, and into a stable
// matching key. Pure and local: the raw string is never stored, only the cleaned result.

// Longest/most specific first. Matched against the lower-cased, prefix-stripped name.
const ALIASES: readonly (readonly [RegExp, string])[] = [
  [/^(?:amzn|amazon)(?:\s*(?:mktp|marketplace|pay|prime|digital|web services))?\b/, 'Amazon'],
  [/^uber\s*(?:eats|\*?\s*eats)\b/, 'Uber Eats'],
  [/^uber\b/, 'Uber'],
  [/^lyft\b/, 'Lyft'],
  [/^(?:ola)\b(?:\s*(?:cabs|money))?/, 'Ola'],
  [/^(?:swiggy)\b/, 'Swiggy'],
  [/^(?:zomato)\b/, 'Zomato'],
  [/^(?:doordash|dd\s*doordash)\b/, 'DoorDash'],
  [/^(?:grubhub)\b/, 'Grubhub'],
  [/^(?:netflix)\b/, 'Netflix'],
  [/^(?:spotify)\b/, 'Spotify'],
  [/^(?:apple\.com\/bill|apple\s*services|itunes)\b/, 'Apple'],
  [/^(?:google\s*\*?\s*(?:play|youtube|one|storage)|goog\s*\*)/, 'Google'],
  [/^(?:wal[- ]?mart|wm\s*supercenter|walmart\.com)\b/, 'Walmart'],
  [/^(?:costco)(?:\s*(?:whse|wholesale|gas))?\b/, 'Costco'],
  [/^(?:target)\b(?!\s*of)/, 'Target'],
  [/^(?:starbucks|sbux)\b/, 'Starbucks'],
  [/^(?:mcdonald'?s?|mcd)\b/, "McDonald's"],
  [/^(?:big\s*basket|bigbasket)\b/, 'BigBasket'],
  [/^(?:blinkit|grofers)\b/, 'Blinkit'],
  [/^(?:dmart|d\s*mart|avenue supermarts)\b/, 'DMart'],
  [/^(?:irctc)\b/, 'IRCTC'],
  [/^(?:makemytrip|mmt)\b/, 'MakeMyTrip'],
  [/^(?:airbnb)\b/, 'Airbnb'],
];

// Payment-processor / POS prefixes that say nothing about the merchant.
const PREFIX = /^(?:sq\s*\*|tst\s*\*|sp\s*\*|pp\s*\*|paypal\s*\*|pos\s+(?:debit\s+)?|purchase\s+(?:at\s+)?|upi[-/]|vpa\s*:?\s*|ach\s+|debit\s+card\s+purchase\s+|checkcard\s+)\s*/i;
const STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC';
const TRAILING_NOISE = /^(?:india|pvt|ltd|inc|llc|us|usa|uk|com|store|stores|supercenter|whse|trip|help|eats?|[a-z]{2}|#?[a-z0-9-]*\d[a-z0-9-]*)$/;
const SMALL =new Set(['and', 'of', 'the', 'at', 'in', 'on', 'for', 'to', '&']);

const titleCase = (s: string) =>
  s
    .split(' ')
    .map((w, i) => {
      if (!w) return w;
      const lower = w.toLowerCase();
      if (i > 0 && SMALL.has(lower)) return lower;
      if (/^[A-Z0-9&.]{2,4}$/.test(w) && /\d|\./.test(w)) return w;
      // "O'Brien" keeps its second capital; "Joe's" must not become "Joe'S".
      return lower.replace(/(^|-|(?<=^[a-z]'))([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());
    })
    .join(' ');

/** "SQ *JOES COFFEE #3291 CHICAGO IL" -> "Joes Coffee". Returns undefined if nothing usable remains. */
export function normalizeMerchant(raw: string): string | undefined {
  let v = raw.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (!v) return undefined;
  v = v.replace(PREFIX, '');
  // Domains and help links that follow a name: "UBER *TRIP HELP.UBER.COM".
  // A name that is only a domain ("WWW.RIVERISLAND.COM") is kept.
  const withoutLinks = v.replace(/\b(?:help|www)\.[a-z0-9.-]+\.[a-z]{2,}\b/gi, '').trim();
  if (withoutLinks) v = withoutLinks;

  const lowered = v.toLowerCase().replace(/\s*\*\s*/g, ' ').trim();
  for (const [re, name] of ALIASES) {
    const hit = re.exec(lowered);
    if (!hit) continue;
    // "Target Hardware Store" is not Target: only store numbers, regions and processor refs may trail.
    const rest = lowered.slice(hit[0].length).split(' ').filter(Boolean);
    if (rest.length <= 3 && rest.every((w) => TRAILING_NOISE.test(w))) return name;
  }

  v = v
    .replace(/\s*\*\s*[A-Za-z0-9]{5,}\s*$/i, '') // trailing processor reference: "*AB12C3"
    .replace(/\s*#\s*\d+.*$/, '') // store number and everything after (usually city)
    .replace(new RegExp(`\\s+[A-Za-z .]{2,20}\\s+(?:${STATES})\\s*\\d{0,5}$`), '') // "CHICAGO IL", "AUSTIN TX 78701"
    .replace(/\s+\d{3,}\s*$/, '') // trailing store/branch digits
    .replace(/[*|]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (v.length < 2 || !/[A-Za-zऀ-෿]{2}/.test(v)) return undefined;
  // Only re-case shouting banking text; leave a name a person typed alone.
  const shouting = v === v.toUpperCase() && /[A-Z]{2}/.test(v);
  const out = shouting ? titleCase(v) : v;
  return out.length <= 60 ? out : undefined;
}

/** Stable lookup key: "Joe's Coffee" and "JOES COFFEE #12" meet in the middle. */
export function merchantKey(name: string): string {
  return (normalizeMerchant(name) ?? name)
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9ऀ-෿]+/g, ' ')
    .trim();
}
