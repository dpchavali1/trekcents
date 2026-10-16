# Account linking: phone identity <-> web (Google) identity

Status: IMPLEMENTED and DEPLOYED to production 2026-10-10 (commits 1a8162b, 8efa98b). Written after the MoniSplit rebrand/deploy.

Superseded 2026-10-15 (IDENTITY_ISOLATION_DESIGN.md phase 1 item 7): linking and recovery no longer merge. A web uid (or recovering phone) with any membership or history is refused with `IDENTITY_IN_USE`; `webauth/merge.ts` is gone.

Original decisions: merge the web-only uid's groups onto the phone uid (the phone's own access row wins when both belong to a group; a revoked phone row stays revoked); one web account per phone (`ALREADY_LINKED`). Migration is `0004_link_codes.sql` (0002/0003 were taken). Not done: audit log event for linking (needs a logging-allowlist entry), Playwright path. Phone needs a build that includes Settings > "Use MoniSplit on the web".

## Problem
- Phone app signs in anonymously (`POST /v1/auth/register`) -> a device uid.
- Web signs in with Google (`worker/src/webauth/google.ts`) -> `upsertIdentity('google', sub)` mints a different uid (`worker/src/webauth/identity.ts`: "Never merges by email or name").
- So the web does not see the phone's groups. Joining the same group by invite creates a second member.
- The "Which person are you?" step (`web/src/routes/Join.tsx` -> `linkSelf`) fails with `PARTICIPANT_CLAIMED` (`worker/src/groups.ts:190-193`) when the phone uid already holds that participant (always true for the group creator).

## Proposed design (recommended)
1. Phone: Settings > "Use MoniSplit on the web" calls a new command (e.g. `v2CreateWebLinkCode`) -> returns a short-lived (about 5 min), single-use code, stored hashed in D1 (new migration, e.g. `0002_link_codes.sql`) with the phone uid.
2. Web (signed in with Google): "Link my phone" screen -> `POST /api/v1/auth/link` with the code (CSRF header `X-TrekCents-CSRF` is required, unchanged).
3. Server, in one D1 batch: verify code (unused, unexpired, constant-time), then point the Google identity row at the phone uid (`identities` table), mark the code used, revoke/migrate the web-only uid's rows. Define what happens if the web uid already owns groups (merge access rows or refuse with a clear error).
4. Rate-limit code creation and redemption; audit-log without the code value (logging allowlist from W8 applies).
5. Tests: worker (vitest pool), web (vitest), one Playwright path. The phone app needs a new build/install after this.

## Open questions for the owner
- What to do if the Google account already has its own groups before linking (merge vs refuse)?
- One Google account per phone, or several phones per account?

## State of the project (so the next session needn't rediscover it)
- App is rebranded MoniSplit; domain `monisplit.com` (+ www, staging.monisplit.com in wrangler.toml). Internal ids deliberately unchanged (see `MONISPLIT_CUTOVER.md`).
- Production Worker `trekcents-api` has secrets: JWT_SECRET, RECEIPT_SECRET, SESSION_SECRET, GOOGLE_CLIENT_ID/SECRET, FCM_SERVICE_ACCOUNT. Staging Worker does not exist yet.
- Deploy: `cd trekcents && ./scripts/deploy.sh production` (NEVER with sudo; it once left root-owned files in node_modules).
- Join-link fix `26fd7bf` (`/join/<token>?web=1` serves the SPA) is on `main` and DEPLOYED to production (owner confirmed the invite link works).
- Local Android build works: `android/` is generated (gitignored); needs `android/local.properties` with `sdk.dir=/Users/dchavali/Library/Android/sdk`, then
  `cd android && EXPO_PUBLIC_API_URL=https://monisplit.com ./gradlew app:assembleRelease -x lint -x test` and `adb install -r app/build/outputs/apk/release/app-release.apk`. Keep Gradle at 9.3.1 (9.4.1 breaks the Kotlin plugins). `expo prebuild` rewrites `package.json` scripts: `git checkout package.json` afterwards.
- Known leftovers: some root-owned files remain (run `sudo chown -R dchavali:staff ~/GitHub/trekcents` in a real Terminal). Cloudflare auto-injected Web Analytics beacon is blocked by CSP (harmless; disable auto-injection in the dashboard).
- Bundle id is still `com.trekcents.app`; change before first store upload if wanted.
