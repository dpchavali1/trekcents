# App and web review — 10 October 2026

## Scope

Reviewed the Expo app, React web app, shared expense calculations/export code, and Cloudflare Worker. Checked authentication, account linking, authorization, sync lifecycle, data deletion, receipt handling, retries, navigation, loading/error states, accessibility, narrow-screen layout, and installed dependencies. Changes are committed (`ef1b5c9` and the follow-up below); no deployment or production database changes were performed.

## Issues fixed

| Priority | Area | Issue and correction |
| --- | --- | --- |
| P1 | Account linking | Replacing a phone linking code after the server lookup could still allow the old code to merge accounts. The merge transaction now rejects missing, expired, replaced, or consumed codes atomically. A test forces this race and verifies the web identity stays unchanged. |
| P1 | App lock | A failed storage read treated app lock as disabled. The gate now stays covered, displays an error, and offers a retry. |
| P1 | Web sessions | A delayed session refresh could revive the signed-in UI after logout. Refresh results now have a generation check; logout invalidates old requests. |
| P1 | Private caches | In-flight receipt uploads could restore private bytes after logout or discard. Cancelled uploads now stop before sending bytes and cannot restore their map entry. Cleared group stores also discard delayed feed results. |
| P1 | Mobile reset | Sync and polling could still write to SQLite while data was being deleted. Data deletion now stops new work and waits for current writes/receipt cleanup before wiping. Late token refreshes and registrations cannot restore a forgotten identity. |
| P2 | Mobile lifecycle | A stopped/backgrounded poller could apply responses and request further pages. Generation checks now discard these responses. Outbox/photo workers stop taking new items when paused. |
| P2 | Account/group transitions | App reads could temporarily show the previous group/account while a new read was pending. Mobile reads clear the displayed result when their identity changes. Web Home, Group, and Join state now resets for the relevant account/route. |
| P2 | Expense retries | A retry reused its operation ID while regenerating the expense ID and exchange-rate timestamp, violating server idempotency. IDs and timestamps now remain stable for an unchanged submission. Regression tests compare the complete request bodies. |
| P2 | Group creation retries | Retrying after a lost response could create another group. An unchanged submission now reuses its complete prepared request, including all IDs and the accounting date. Dates use the shared ISO date helper. |
| P2 | Offline session refresh | A temporary network failure removed CSRF while retaining the signed-in UI, breaking later mutations. Existing CSRF now survives a transient refresh failure; a confirmed 401 clears private state. |
| P2 | Invite onboarding | A failed participant read was treated as an empty list, skipping identity selection. The joined group is now retained and participant loading can be retried without redeeming again. All feed pages are read so later-added people are included. |
| P2 | Home/group loading | Temporary group-document failures silently removed groups from Home; an initial group failure looked like endless loading. Home retains its known list and reports failure; Group exposes an error and retry. |
| P2 | Modal accessibility | Nested dialogs only made their immediate siblings inert. Siblings at every ancestor level are now inert, and Escape uses the current close callback. Focus returns to the opener. |
| P2 | Receipt layout | Real browser measurements showed the photo button extending beyond a 64px row. Rows now fit receipt states and their buttons; failed-photo retry controls have their own line. |
| P2 | App lock availability | Phones with a PIN/pattern but no enrolled biometric were refused. Availability now uses Expo’s enrolled security level, including device credentials. See [Expo SDK 57 LocalAuthentication](https://docs.expo.dev/versions/v57.0.0/sdk/local-authentication/). |
| P2 | Request limits | JSON requests were fully buffered before size validation and counted characters rather than bytes. JSON now shares the receipt stream reader and rejects/cancels beyond 256 KiB of UTF-8 data. Tests cover multibyte input and cancellation. |
| P2 | Browser test setup | Production custom-domain configuration caused local receipt capabilities to point at the public hostname. Browser tests now use a separate local Worker configuration, disposable D1/R2 data, mock sign-in, and explicit local test secrets. The logout test also had a selector left over from the previous design; it now checks the current welcome heading. |

### Expo compatibility correction

The installed optional animation libraries were newer than SDK 57’s bundled versions: Reanimated 4.7.1 and Worklets 0.13.0. `expo install` pinned the supported versions, 4.5.1 and 0.10.1, and updated the lockfile. The offline SDK dependency check reports no mismatches; the current production audit still reports the same 62 affected entries. A fresh native build is required for the dependency change, followed by real-device checks.

## Remaining improvements, in priority order

1. **P1 — Dependency security remediation.** The app production dependency audit reported 62 affected dependency entries (46 high, 16 moderate, no critical) both before and after compatibility changes. These include propagated entries, not 62 independent vulnerabilities. Direct advisory roots include `node-forge`, `braces`, `decode-uri-component`, `sprintf-js`, and `uuid`. Several are used by build/test tooling pulled through Expo/React Native. Establish whether each advisory is reachable in shipping code or CI, then upgrade the compatible parent package or use a narrowly tested resolution. Automated forced fixes suggested downgrading Expo to 44 or React Native to 0.72 and are unsuitable. Web production dependencies and the Worker production dependency tree reported zero advisories. This does not audit hosting settings or prove application security.
2. **P1 — Native release verification.** Test a release build on iOS and Android with real biometric/PIN prompts, background/foreground transitions, interrupted sync, receipt upload, and reset. The review’s native UI tests mock platform modules. Add app-switcher privacy protection and verify snapshots are obscured on both platforms; the current app lock covers foreground UI only.
3. **P2 — Native account recovery and session management.** Phone-to-web linking works, but native sign-in/recovery after reinstall is missing. Add recovery through the linked identity, clear account-status wording, active session/device management, and remote sign-out. Consider rotating/revoking other web sessions when linking identities.
4. **P2 — Web group management.** Group creation currently starts with one person and the web UI has no participant/invite management. Add guided “add people → invite → add first expense” steps, role-aware member controls, and a way to select/change your participant identity after joining. These require new screens/product decisions, with server authorization preserved.
5. **P2 — Network and mutation recovery.** Give web fetches a bounded timeout and cancellation on navigation; retain a retry screen when the initial session lookup is unavailable. Persist pending web mutation receipts if retries must survive page reloads. For an ambiguous create followed by edited content, reconcile the existing expense before submitting an update. Refresh receipt metadata immediately when upload finishes.
6. **P2 — Database maintenance/operations.** Add expiry cleanup for auth flows, sessions, linking codes, and rate-limit keys alongside receipt cleanup. Verify production cron execution, backups/restores, alerting, rate-limit coverage, mock-auth configuration, and secret rotation using the deployment environment. Local tests do not confirm these operational settings.
7. **P2 — Accessibility and localization.** Add VoiceOver/TalkBack and physical keyboard testing, large text checks, complete Hindi/Telugu journey testing, translated role labels on web group cards, and safe adaptive row sizing for user font preferences. Automated axe checks cannot verify comprehension or screen-reader behavior.
8. **P3 — Performance and maintainability.** Measure startup/bundle size and pagination on slow devices/network; profile frequent full participant-feed reads. Resolve the existing legacy lint warnings and the test renderer’s React peer mismatch. Keep modern app/web design components aligned while retaining platform-native navigation.

## Follow-up (same day, re-verified)

- **Expired-row cleanup** (item 6, partly): the daily cron now also deletes expired web sessions, auth flows, email codes, link codes (24 h grace) and stale rate-limit keys (`worker/src/cleanup.ts`, logged as `auth-cleanup`, with a test). Production cron execution, backups and alerting still need checking in the deployment.
- **Mock auth** (verified 2026-10-10): `WEB_AUTH_MODE=mock` appears only in `worker/wrangler.e2e.toml`, `.dev.vars.example` and test config; `wrangler.toml` `[vars]` holds only `APP_ORIGIN`, and the deployed production secrets are `FCM_SERVICE_ACCOUNT`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `JWT_SECRET`, `RECEIPT_SECRET`, `SESSION_SECRET` (no `WEB_AUTH_MODE`). Staging was not listed.
- **Web request timeout** (item 5, partly): API requests abort after 20 s so a hung connection becomes a retryable failure. Navigation cancellation, persisted mutation receipts and upload metadata refresh remain.
- **Stale reads and byte timeouts** (item 5, partly): Home ignores a group read that was superseded or outlived the page; receipt upload/view byte transfers abort after 60 s so the photo shows Retry instead of hanging. A finished upload now triggers an immediate group re-read, so the photo is viewable without waiting for the poll. An add whose create answers CONFLICT (an earlier unacknowledged attempt landed) now resends as an update against the server revision instead of repeating the create. Group-feed reads are aborted when a store is disposed (sign-out) and Home reads are aborted when superseded or when Home unmounts (`request` takes an optional signal, combined with the 20 s timeout via `AbortSignal.any`, which needs Chrome 116 / Safari 17.4 / Firefox 124). Persisted mutation receipts remain.
- **Dependency audit** (item 1): the remaining advisory roots are `braces`/`sprintf-js` (via jest tooling), `node-forge` (via `@expo/cli`), `decode-uri-component` (via expo-router's `query-string`) and `uuid` (via `xcode`). All are build or test tooling reached through Expo/Jest; they appear to be build-time only (not traced into the app bundle; confirm with a bundle inspection). The audit's suggested fixes (Expo 44, a major jest bump) are not applied. Re-check after the next Expo SDK patch.
- Not done, needs product decisions or devices: native account recovery/session management, web participant/invite management, native release and app-switcher privacy verification, accessibility/localization device testing.

## Verification

- App: 295 tests passed across 40 suites after the dependency correction. Total after the final poller regression: 296 tests.
- Node tests: 9 passed.
- Web unit/component tests: 95 passed, including complete retry payloads, deferred logout responses, cancelled uploads, paginated onboarding, error recovery, and axe checks.
- Worker tests: 149 passed across 13 suites, including authentication/CSRF, authorization, linking races, receipts, feed pagination, and bounded JSON streams.
- Type checking: app, web, Worker passed. Web production build passed.
- Lint: zero errors and zero warnings (the 9 legacy warnings in `store.js`, `charts.js` and `InsightsTab.js` were cleared in a later follow-up).
- Browser testing: 4 scenarios × 3 engines (Chromium, Firefox, WebKit) = 12 runs passed, covering two-person join/edit/conflict/revocation and 320px light/dark layout, receipt upload/control bounds, and serious/critical axe violations. Logout/Back checks use the updated welcome selector.

Tests are local. Live Google/email delivery, production secrets/configuration, native binaries, real push delivery, device biometrics, and live recovery/deployment behavior were not exercised. Known test-harness console warnings include React act configuration, jsdom canvas, and Worker request-stream diagnostics; test assertions still complete successfully.
