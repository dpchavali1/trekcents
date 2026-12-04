# Turnstile on the emailed sign-in code (web + app)

Why: `/v1/auth/email/start` is anonymous, so a script can request codes for many addresses. Existing limits (5 per address
per hour, 20 per IP per hour, `startEmail` in `worker/src/webauth/email.ts`) don't stop a spread-out attempt. Turnstile checks
the visitor, not the address. Decided 12-03 (owner picked "web and app"); a web-only check would be bypassed through the
app endpoint, which is why the app must be covered too.

## Design

- **Worker** `worker/src/turnstile.ts`: `verifyTurnstile(env, token, ip)` posts to
  `https://challenges.cloudflare.com/turnstile/v0/siteverify` (secret `TURNSTILE_SECRET`, optional `remoteip`). Call it at the
  top of `startEmail` (shared by web and native), before any rate-limit write or email. Failure -> error code with
  `details.reason` (`ERROR_REASONS`, `src/domain/commandErrors.ts`) so the app shows a human message.
- **Rollout flag**: `TURNSTILE_ENFORCE` (wrangler var). Off = token optional (old app builds keep working). On = required.
  Turn it on only after the new app builds are live, otherwise old builds cannot sign in.
- **Web**: Turnstile widget (managed mode, invisible when possible) on the sign-in email step; token sent as
  `turnstileToken` in the start body (`web/src/auth/api.ts`). CSP must allow `https://challenges.cloudflare.com` (script + frame).
- **App**: no WebView in the app today. Use `expo-web-browser` (Expo-recommended): open
  `https://monisplit.com/verify` with `openAuthSessionAsync`, the page runs the widget and redirects to
  `monisplit://turnstile?token=...`; `src/data/emailAuth.ts` sends it as `turnstileToken`. Adds a native module -> new
  iOS (pod install; ios/ is hand-maintained) and Android builds.
- **Docs**: `docs/DATA_INVENTORY.md` (Cloudflare sees the visitor IP for the check) and `PRIVACY_POLICY.md` stay consistent.

Site key (public, safe to commit): `0x4AAAAAAGePwIe0iOQYH5F5`. The secret is never written to the repo.

## Needs from the owner

1. Create a Turnstile widget in Cloudflare (Turnstile page, hostname monisplit.com, managed). Site key is public; secret is not.
2. `wrangler secret put TURNSTILE_SECRET` for staging + prod; site key goes in a wrangler var / web env.
3. Deploy worker + web, ship new app builds, then set `TURNSTILE_ENFORCE`.

## Steps

- [x] 1 Worker verify + flag + tests (mock the siteverify fetch) — 629ac65
- [x] 2 Web widget + CSP + tests — `web/src/components/Turnstile.tsx` (reusable for step 3's /verify), SignIn sends `turnstileToken`, CSP adds script-src + frame-src for challenges.cloudflare.com. The button is never blocked by the check (jsdom/blocked script would strand it): no token -> Worker decides. New English strings ("Please wait for the security check…", "The security check did not pass…") need hi/te in step 4
- [x] 3 `/verify` page + app `expo-web-browser` flow + tests — web `routes/Verify.tsx` (outside Layout, noindex, redirects to `monisplit://turnstile?token=`); app `src/data/humanCheck.ts` (`openAuthSessionAsync`, any failure -> null token, Worker decides), wired in `EmailSignIn.tsx` (covers SignInGate too; enroll mode needs no check). Added the two missing `reasonMessage` cases (step 1 left tsc failing). hi/te for all new strings added, need native review. Native module added: new iOS (pod install) + Android builds needed; prod host is monisplit.com only, so the check cannot be tried on staging unless the widget lists that hostname
- [x] 4 DATA_INVENTORY / privacy (hi/te strings already done in step 3)
- [ ] 5 Staging check, builds, then enforce
  - [x] 12-03 staging deployed from turnstile-signin (worker b344b9f4); secret set staging + prod; widget lists monisplit.com + staging.monisplit.com
  - [x] 12-03 owner verified on staging: web sign-in and the Android app (staging APK from 4ce8036+) both passed the check invisibly and the code arrived
  - [x] 12-03 PR #269 merged (4308d06); worker + web deployed to prod by owner; prod CSP + /verify curl-verified; owner signed in on a phone with the prod 1.0.7 APK (check passed, code arrived)
  - [ ] iOS check on a device (pod install, new build); Android + iOS prod builds shipped
  - [ ] set `TURNSTILE_ENFORCE=true` (wrangler var, staging first) only once the new builds are live; old builds cannot sign in after that
