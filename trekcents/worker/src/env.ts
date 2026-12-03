import type { TokenKeys } from './jwt';
export interface Env {
  DB: D1Database;
  RECEIPTS: R2Bucket;
  JWT_SECRET: string;
  // HMAC key for receipt upload/read capability tokens (separate from the JWT secret).
  RECEIPT_SECRET: string;
  // Firebase service-account JSON for FCM pushes (optional: without it pushes are skipped).
  FCM_SERVICE_ACCOUNT?: string;
  // APNs token auth for iOS pushes (secrets; all three or iOS pushes are skipped): the .p8 key file's contents, its Key ID,
  // and the Apple Developer Team ID. APNS_TOPIC (var) is the app's bundle ID, default com.trekcents.app (apns.ts).
  APNS_KEY_P8?: string;
  APNS_KEY_ID?: string;
  APNS_TEAM_ID?: string;
  APNS_TOPIC?: string;
  // Previous secret kept during rotation (optional).
  JWT_SECRET_PREVIOUS?: string;
  // Web sign-in. SESSION_SECRET keys email-code hashes and CSRF tokens. WEB_AUTH_MODE='mock' enables the
  // console email sender, only where ENVIRONMENT is development or test and no live keys exist (webauth/mock.ts); otherwise live.
  SESSION_SECRET?: string;
  // Canonical https origin of the web app (no trailing slash); the legacy join page links there once set (OWNER D4).
  APP_ORIGIN?: string;
  // Static assets (the web app build). /join/<token>?web=1 is served from here so "Open in browser" reaches the SPA instead of this page again.
  ASSETS?: { fetch(request: Request): Promise<Response> };
  WEB_AUTH_MODE?: string;
  // Resend API key (secret) enables email-code sign-in in live mode; EMAIL_FROM overrides the default sender address.
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  // Cloudflare Turnstile on the emailed sign-in code (docs/TURNSTILE_PLAN.md): TURNSTILE_SECRET is a secret; the check is
  // required only when TURNSTILE_ENFORCE is "true", so old app builds without a token keep working until then.
  TURNSTILE_SECRET?: string;
  TURNSTILE_ENFORCE?: string;
  // App Review sign-in (secrets, both optional): REVIEW_LOGIN_EMAIL is given REVIEW_LOGIN_CODE (6 digits) instead of a random
  // code, so a store reviewer can sign in without reading that inbox. Same limits, attempts, expiry and single use as any code.
  REVIEW_LOGIN_EMAIL?: string;
  REVIEW_LOGIN_CODE?: string;
  // Comma list of client features to switch off remotely (served by GET /v1/config).
  FEATURES_OFF?: string;
  // Oldest supported app version, e.g. "1.2.0" (served by GET /v1/config). Unset or malformed: no minimum.
  MIN_APP_VERSION?: string;
  // Comma list of features whose new data shapes this Worker stores (off unless listed; FEATURES_OFF still wins).
  FEATURES_ON?: string;
  // "on": creating or joining a cloud group needs a sign-in method (identity isolation 2.6). Off until the app release
  // that can add email sign-in (2.4) is out, or device-only accounts on older builds could not start anything.
  REQUIRE_SIGN_IN?: string;
  // Deployment name ("production", "staging"), put in every access token and checked on every request. Unset (a bare
  // `wrangler dev` without the toml) is "development".
  ENVIRONMENT?: string;
  // Sentry DSN (secret or var). Unset: error reporting is off and nothing is sent. Only unhandled 500s are reported, scrubbed (sentryScrub.ts).
  SENTRY_DSN?: string;
  // Per-IP in-memory rate limit binding (wrangler.toml [[ratelimits]]); unset means no edge gate (edgeLimit.ts).
  EDGE_LIMIT?: RateLimit;
}
export const jwtSecrets = (env: Env) => [env.JWT_SECRET, ...(env.JWT_SECRET_PREVIOUS ? [env.JWT_SECRET_PREVIOUS] : [])];
export const environmentName = (env: Env) => env.ENVIRONMENT?.trim() || 'development';
export const tokenKeys = (env: Env): TokenKeys => ({ secrets: jwtSecrets(env), environment: environmentName(env) });
