# MoniSplit rebrand: owner checklist

Code is rebranded (user-visible name, `monisplit://` link scheme, `monisplit.com` routes). These steps are dashboard work only the owner can do. Deploy with `scripts/deploy.sh staging|production`.

## Deliberately NOT renamed (invisible, and renaming breaks things)
- Firebase project id `trekcents` (ids are permanent; only the display name can change). Firebase is used for FCM push only.
- Android package / iOS bundle id `com.trekcents.app` (see "Bundle id" below), Expo slug `trekcents`.
- Cloudflare resource names: Worker `trekcents-api`, D1 `trekcents`, R2 `trekcents-receipts`. Renaming a Worker drops its secrets; a D1 rename means a new database.
- Local storage keys, cookie names, `X-TrekCents-CSRF`, SQLite file name. Renaming logs people out / orphans local data.
- Old `trekcents://` links are no longer generated; pasted links are parsed by their `/join/<token>` part, so old shared https links keep working.

## 1. Cloudflare (domain already there)
1. First deploy creates DNS + certificates for `monisplit.com`, `www.monisplit.com` (production) and `staging.monisplit.com` (staging) from `wrangler.toml`. The zone must be in the same account as the Worker.
2. SSL/TLS mode: Full (strict). Optional: add a redirect rule `www` -> apex.
3. Staging only: `cd worker && npx wrangler d1 create trekcents-staging`, paste the id into `[env.staging]` in `wrangler.toml`; `npx wrangler r2 bucket create trekcents-receipts-staging`; set secrets with `--env staging`.
4. Production R2 bucket `trekcents-receipts` is not created yet: `npx wrangler r2 bucket create trekcents-receipts`.
5. Secrets (per environment): `JWT_SECRET`, `RECEIPT_SECRET`, `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optional `FCM_SERVICE_ACCOUNT`.

## 2. Google Cloud console (Google sign-in) — required
APIs & Services > Credentials > your OAuth client:
- Authorized JavaScript origins: `https://monisplit.com`, `https://staging.monisplit.com`
- Authorized redirect URIs: `https://monisplit.com/api/v1/auth/google/callback`, `https://staging.monisplit.com/api/v1/auth/google/callback`
- OAuth consent screen: app name `MoniSplit`, app domain / authorized domain `monisplit.com`, support + privacy-policy URLs on the new domain.
Sign-in fails with `redirect_uri_mismatch` until the redirect URIs are added.

## 3. Firebase console (project `trekcents`)
- Project settings > General: rename display name to MoniSplit (optional, id stays).
- Android app `com.trekcents.app`: change the app nickname to MoniSplit (optional).
- Nothing else depends on the domain; push goes through the service-account secret.

## 4. App builds / app stores
- `scripts/build-android.sh` and `scripts/build-ios.sh` point app builds at `https://monisplit.com` by default (`--api-url https://staging.monisplit.com` for staging). Rebuild the apps after deploying.
- Store listings, icon text, screenshots, privacy-policy URL: use MoniSplit and the new domain.
- **Bundle id decision (do before the first store upload):** nothing is published yet, so `com.trekcents.app` can still become e.g. `com.monisplit.app`. After a store release it is permanent. To change: edit `app.json` (`ios.bundleIdentifier`, `android.package`), `worker/src/joinPage.ts` (`PACKAGE`), `tests/branding.test.mjs`, then in Firebase add a new Android app with the new package and replace `google-services.json`.

## 5. Email / misc
- Cloudflare Email Routing for `support@monisplit.com` (needed for store listings and the privacy policy contact).
- Fill the real contact email into `PRIVACY_POLICY.md` before hosting it.

## Verify after deploy
`scripts/deploy.sh` ends with a smoke test. Then by hand: open `https://monisplit.com`, sign in with Google, create a group, open `https://monisplit.com/join/<token>` on a phone.
