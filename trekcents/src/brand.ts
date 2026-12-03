/**
 * MoniSplit's canonical brand layer.
 *
 * These values describe the public brand, not semantic UI states. UI palettes
 * may derive accessible functional colors from them (for example a darker cyan
 * for text) without changing the core identity.
 */
export const MONISPLIT_BRAND = {
  blue: '#1330D4',
  blueTop: '#2648E2',
  blueDeep: '#0E24B0',
  cyan: '#60CDD6',
  paper: '#F4F7FE',
  white: '#F7F8FC',
  ink: '#0E1436',
} as const;

// The only source of the taglines (docs/BRAND_GUIDELINES.md §2). Render them with tr(MONISPLIT_COPY.x) on the phone
// and t(MONISPLIT_COPY.x) on the web; web/index.html and the web manifest repeat them exactly
// (tests/ui/brandCopy.test.ts checks both).
export const MONISPLIT_COPY = {
  promise: 'Shared expenses, without the work.',
  hero: 'Stop entering expenses. Just share them.',
  payoff: 'Spend together. Settle clearly.',
} as const;

export const SUPPORT_EMAIL = 'support@monisplit.com';

// Store listings and the smart link (monisplit.com/get opens the right store for the visitor's phone).
export const PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=com.trekcents.app';
// Live 2026-11-25 (App Store Connect > App Information > Apple ID 6826449871).
export const APP_STORE_URL = 'https://apps.apple.com/app/monisplit/id6826449871';
// Until the listing is live the iPhone app is "coming soon": nothing links to the placeholder.
export const APP_STORE_LIVE = !APP_STORE_URL.includes('id0000000000');
export const GET_APP_URL = 'https://monisplit.com/get';
// Cloudflare human check for the emailed sign-in code (docs/TURNSTILE_PLAN.md): the page hands its token back to the app.
export const HUMAN_CHECK_URL = 'https://monisplit.com/verify';
export const HUMAN_CHECK_REDIRECT = 'monisplit://turnstile';
