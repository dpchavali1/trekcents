// Cloudflare Turnstile for the emailed sign-in code (docs/TURNSTILE_PLAN.md). The app has no WebView, so the check runs
// on monisplit.com/verify in the system browser session; the page redirects to monisplit://turnstile?token=... and the
// token goes with the start request. Anything but a token (cancelled, offline, no browser) returns null and the Worker
// decides whether a missing token is acceptable (TURNSTILE_ENFORCE), saying why when it is not.
import * as WebBrowser from 'expo-web-browser';
import { HUMAN_CHECK_REDIRECT, HUMAN_CHECK_URL } from '../brand';
import { apiBaseUrl } from './cloud';

// The page lives on the same site as the API this build talks to, so a staging build tests staging's page. Only the
// two sites whose hostnames the Turnstile widget lists; anything else (a dev server) uses production's.
const SITES = new Set(['https://monisplit.com', 'https://staging.monisplit.com']);
export function humanCheckUrl(base: string | null = apiBaseUrl()): string {
  return base && SITES.has(base) ? `${base}/verify` : HUMAN_CHECK_URL;
}

/** The token in a redirect back from /verify, or null when the URL is not that redirect or carries none. */
export function tokenFromRedirect(url: string): string | null {
  if (!url.startsWith(HUMAN_CHECK_REDIRECT)) return null;
  const query = url.split('?')[1]?.split('#')[0] ?? '';
  const token = new URLSearchParams(query).get('token');
  return token && token.length <= 2048 ? token : null;
}

export async function getHumanCheckToken(open: typeof WebBrowser.openAuthSessionAsync = WebBrowser.openAuthSessionAsync): Promise<string | null> {
  try {
    const result = await open(humanCheckUrl(), HUMAN_CHECK_REDIRECT);
    return result.type === 'success' ? tokenFromRedirect(result.url) : null;
  } catch {
    return null;
  }
}
