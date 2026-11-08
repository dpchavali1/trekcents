# Backup, restore and rollback

## Before every deploy
`scripts/deploy.sh` runs `wrangler d1 export` into `backups/` (git-ignored) before applying migrations and aborts if the dump is empty. Keep the latest dump until the release is verified.

## Restore D1
Migrations are forward-only, so recovery is a restore, not a down-migration.
1. D1 Time Travel (preferred, point in time): `pnpm exec wrangler d1 time-travel restore <db> --timestamp=<ISO time> [--env staging]`. Use `time-travel info` first to see the retention window and current bookmark.
2. From a dump: create a fresh database, `pnpm exec wrangler d1 execute <new-db> --remote --file backups/<dump>.sql`, then point `database_id` in `worker/wrangler.toml` at it and redeploy.
3. Rehearse on staging (`trekcents-staging`) before the first production release.

## Roll back the Worker
`cd worker && pnpm exec wrangler rollback [version-id]` reverts code only. If the bad release applied a migration, restore the database as above first or confirm the previous Worker tolerates the new schema.

## Switch a feature off without a release
Set `FEATURES_OFF` (and remove it from `FEATURES_ON` for server-gated features) in `worker/wrangler.toml`, then `wrangler deploy`. Clients cache `/v1/config` for 5 minutes.

## Require an app update (minimum supported version)
Set `MIN_APP_VERSION = "x.y.z"` in `worker/wrangler.toml` (empty, the default, means no minimum), then `wrangler deploy`. `GET /v1/config` serves it as `minAppVersion`; a phone whose `expo.version` is lower shows an update-required screen (local data is untouched). Unset, malformed or unreachable config never blocks. The check runs on each app start and is not cached, so an offline phone is not blocked. Web is unaffected. Only raise it after the fixed build is live in both stores; clear it to lift the block (clients see it within 5 minutes).

## Suggest an app update (soft, never blocks)
Nothing to configure: on opening Home the app asks the store whether a newer version exists (`expo-in-app-updates`,
`src/features/app/storeUpdate.ts`) and shows a dismissible "A new version of MoniSplit is available" note. Update opens
Google Play's full-screen in-app update on Android (Play installs only; sideloaded APKs and dev builds see nothing) and the
App Store page in a sheet on iOS (iTunes lookup by bundle ID, US storefront; the lookup can lag a release by hours). Not now
hides that store version on this phone. To force an update instead, use `MIN_APP_VERSION` above.

## Receipts (R2)
Deleted receipts are removed by the nightly cron. Enable R2 object versioning or a periodic copy if receipts must be recoverable; none is configured in this repo.

## Logs
Workers Logs are on (`[observability]`); live view: `pnpm exec wrangler tail`.

## Crash reporting (Sentry, optional)
Off everywhere until a DSN is set; nothing is sent and no network call is made without one. All three share `src/security/sentryScrub.ts`:
no user, request, headers, cookies, extra data, breadcrumbs, screenshots, view hierarchy or replay; tracing is 0; e-mails, amounts and
URL tokens (`/join/`, `/g/`, receipt upload paths, long opaque ids) are removed from messages and stack paths. Only crashes and unhandled
errors are reported (Worker: the `unhandled` 500 path only, never `AppError` 4xx).

**Before setting any DSN (staging excepted), update the disclosures first.** `PRIVACY_POLICY.md` ("What the app does
not do") says there is no crash-reporting service and does not list Sentry as a provider; that is true only while every
production DSN is unset (checked 11-08: no `SENTRY_DSN` worker secret, web CSP `connect-src 'self'`, build scripts set
no `EXPO_PUBLIC_SENTRY_DSN`). Ship a policy PR that names Sentry and what it receives, deploy the web (it builds
`/privacy`), and update the App Store privacy labels (Crash Data) and the Play Data safety form (Crash logs) before
the DSN goes live.

Create three Sentry projects (React Native, Browser JavaScript, Cloudflare Workers); each has its own DSN.
- App: set `EXPO_PUBLIC_SENTRY_DSN` in the shell before `scripts/build-android.sh` / `scripts/build-ios.sh`. The config plugin is deliberately NOT used (it adds source-map upload that needs `SENTRY_AUTH_TOKEN`), so stack traces are unsymbolicated unless you upload source maps yourself. After the first install, `pod install` in `ios/` is needed (see below).
- Web: set `VITE_SENTRY_DSN` when running `npm run build` in `web/`, AND add the DSN's exact ingest host to `connect-src` in `web/public/_headers`, e.g. `connect-src 'self' https://o123456.ingest.us.sentry.io` (host is the part of the DSN after `@`; `*.ingest.sentry.io` does not match the regional `ingest.us.` / `ingest.de.` hosts). Without that edit the browser blocks the report and the CSP stays strict.
- Worker: `pnpm exec wrangler secret put SENTRY_DSN` (add `--env staging` for staging).

