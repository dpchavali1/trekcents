export interface Env {
  DB: D1Database;
  RECEIPTS: R2Bucket;
  JWT_SECRET: string;
  // HMAC key for receipt upload/read capability tokens (separate from the JWT secret).
  RECEIPT_SECRET: string;
  // Firebase service-account JSON for FCM pushes (optional: without it pushes are skipped).
  FCM_SERVICE_ACCOUNT?: string;
  // Previous secret kept during rotation (optional).
  JWT_SECRET_PREVIOUS?: string;
  // Web sign-in. SESSION_SECRET keys email-code hashes and CSRF tokens. WEB_AUTH_MODE='mock' enables the fake Google flow and the
  // console email sender for local dev and tests only; anything else (including unset) is live.
  SESSION_SECRET?: string;
  // Canonical https origin of the web app (no trailing slash); the legacy join page links there once set (OWNER D4).
  APP_ORIGIN?: string;
  // Static assets (the web app build). /join/<token>?web=1 is served from here so "Open in browser" reaches the SPA instead of this page again.
  ASSETS?: { fetch(request: Request): Promise<Response> };
  WEB_AUTH_MODE?: string;
  // Resend API key (secret) enables email-code sign-in in live mode; EMAIL_FROM overrides the default sender address.
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  // Comma list of client features to switch off remotely (served by GET /v1/config).
  FEATURES_OFF?: string;
  // Comma list of features whose new data shapes this Worker stores (off unless listed; FEATURES_OFF still wins).
  FEATURES_ON?: string;
}
export const jwtSecrets = (env: Env) => [env.JWT_SECRET, ...(env.JWT_SECRET_PREVIOUS ? [env.JWT_SECRET_PREVIOUS] : [])];
