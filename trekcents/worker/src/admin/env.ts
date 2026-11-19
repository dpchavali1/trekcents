// Bindings of the admin Worker (wrangler.admin.toml). Deliberately not the consumer Env: no JWT_SECRET, SESSION_SECRET or
// RECEIPTS, so a consumer token or cookie cannot verify here even by accident.
export interface AdminEnv {
  ADMINDOCK_ENABLED?: string;
  DB: D1Database;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  // "production" | "staging"; stored on every session and checked on every request.
  ENVIRONMENT?: string;
  // Canonical https origin of this admin host, no trailing slash. Mutations must come from it.
  ADMIN_ORIGIN: string;
  // Secret: keys the login-flow cookie and CSRF tokens.
  ADMIN_SESSION_SECRET: string;
  // Secrets/vars: this environment's own Google OAuth client (redirect is ADMIN_ORIGIN + /admin-api/v1/auth/callback).
  ADMIN_GOOGLE_CLIENT_ID: string;
  ADMIN_GOOGLE_CLIENT_SECRET: string;
  // Cloudflare Access: the team domain (<team>.cloudflareaccess.com) and the application's AUD tag.
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  // Optional Worker secret: Cloudflare API token with Zone Analytics Read + Zone Read on the public zone only.
  ADMIN_CF_ANALYTICS_TOKEN?: string;
  // Optional Worker secret: up to 20 exact IP addresses (comma or space separated) left out of website traffic, e.g. the owner's.
  ADMIN_TRAFFIC_EXCLUDE_IPS?: string;
  // Read-only copies of the consumer Worker's FEATURES_ON / FEATURES_OFF, shown in the feature overview. A test fails if they drift from wrangler.toml.
  FEATURES_ON?: string;
  FEATURES_OFF?: string;
}
export const adminEnvName = (env: AdminEnv) => env.ENVIRONMENT?.trim() || 'development';
