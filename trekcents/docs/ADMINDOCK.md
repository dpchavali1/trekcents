# AdminDock embedded-dashboard integration

Status: prepared for review; production configuration has not been changed.

The Android app renders the admin dashboard in its own isolated WebView profile. Google and Cloudflare sign-in use a Custom Tab. The Google callback returns only its short-lived code/state to `admindock://oauth/monisplit`; the original profile retains its HttpOnly flow cookie and performs the ordinary existing PKCE/nonce/allowlist/session validation. Browser session cookies are not copied into the app.

The short-lived browser marker is bound to the exact OAuth state, environment and admin origin. Only the known Google endpoint, client, callback, scopes and S256 requests can be opened. Ordinary browser login is unchanged when no valid marker is present. The feature is disabled by default. All routes still require Cloudflare Access first; callback/open routes keep the existing per-IP auth rate limit.

## Enable after review

1. Deploy this Worker change with `ADMINDOCK_ENABLED=true` in the intended environment. Staging and production remain separate. Keep the existing Google callback URI, client, allowlist, session lifetime and Access policy unchanged.
2. In the existing **production** Access application for `admin.monisplit.com`, enable Managed OAuth and dynamic registration with the **single exact** allowed redirect URI `admindock://oauth/monisplit-access`. Do not enable wildcard, localhost or loopback redirect permissions. Preserve every existing allowlist/MFA/identity rule and the application AUD.
3. Use a 15-minute OAuth access-token lifetime and a grant session no longer than the existing four-hour admin-session maximum (or the shorter existing Access session, if applicable). Refresh re-evaluates the existing Access policy. Existing website session expiry and recent-auth checks remain authoritative.
4. Install the matching AdminDock 0.2 test build. Verify first login, silent refresh, returning after background lock, real sensitive-action reauth, denied identities, logout/removal, revocation, cancellation and process death. Keep the change gated until those pass.
5. Roll back by disabling `ADMINDOCK_ENABLED` and Managed OAuth; ordinary browser authentication is unchanged. The previous Worker remains available through deployment history.

Validation: Worker typecheck passed; the focused handoff and existing admin suites passed (99 tests). Android synthetic OAuth/Keystore and WebView isolation tests passed. Live Managed OAuth/Google round-trip remains unverified until the owner enables/deploys these changes.

Reference: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/managed-oauth/
