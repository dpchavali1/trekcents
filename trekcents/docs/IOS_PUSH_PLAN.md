# iOS push delivery: plan (review finding 4)

Status 2026-11-04: plan only, nothing implemented. Source finding: `docs/APP_WEB_REVIEW_2026-11-04.md` §4.

Status 2026-11-05: **Option A implemented** on branch `ios-push-apns` (PRs 2–4 below combined; spike result under PR 1).
Code: `worker/migrations/0024_push_platform.sql`, `worker/src/apns.ts`, `worker/src/push.ts` (dispatch + contract),
`worker/test/apns.test.ts`, `src/data/pushNative.ts`/`push.ts` (`expo-application` added; same 58.1.2 pod that
expo-notifications already linked, so `ios/Podfile.lock` is unchanged). Two deliberate changes from the plan below:
the migration **relabels** existing 64-hex rows as `apns`/`production` instead of deleting them, and a token sent
without `platform` that is pure hex is taken as APNs/production, so iOS builds already installed start receiving
pushes as soon as the Worker has the keys; `apnsEnv` is optional (defaults to production; the env retry fixes a
sandbox token on its first send). Remaining (owner): S1–S3 below (APNs key + three Worker secrets, staging and
prod), deploy (migration, then Worker, then app builds), App Store Connect App Privacy: add Identifiers > Device ID
(`PUBLISHING.md`), and the real-device test plan.

## Current flow and where it breaks

1. `src/data/pushNative.ts` `token()` calls `Notifications.getDevicePushTokenAsync()` and keeps only `t.data`,
   dropping `t.type` (`'android'` = FCM registration token, `'ios'` = hex APNs device token).
2. `src/data/push.ts` `startPushRegistration` sends `v2RegisterPushToken { token }` (same for token rotation via
   `onTokenChange`). `rememberPushBinding` stores `{ token, uid }` only.
3. `worker/src/push.ts` `registerPushToken` stores `(token, uid, updated_at)` in `push_tokens`
   (`worker/migrations/0002_push.sql`): no platform column.
4. `sendPush` -> `sendOne` posts every token to FCM HTTP v1 `messages:send`.

**Break:** on iOS step 1 yields an APNs token. FCM v1 only accepts FCM registration tokens, so an iOS token
gets 400 `INVALID_ARGUMENT` (logged as `push-send-failed`, never delivered, never deleted). There is no APNs sender
and no Firebase iOS SDK to mint an FCM token. Every iOS phone that granted permission is a silent dead row.

What already works on iOS: `ios/MoniSplit/MoniSplit.entitlements` has `aps-environment = development` (Xcode
re-signs it to `production` for App Store / TestFlight exports), permission prompting, tap handling
(`onNotificationOpen`, including `getLastNotificationResponse` for cold start), and opaque `ref` routing.

## Options

| | A. Direct APNs from the Worker | B. Firebase iOS SDK -> FCM token | C. Expo push service |
|---|---|---|---|
| App change | send `type` + APNs env with the token | add Firebase pods/`GoogleService-Info.plist` to the hand-maintained `ios/`, swap `getDevicePushTokenAsync` for a Firebase `getToken` on iOS | `getExpoPushTokenAsync` |
| Worker change | new APNs sender (ES256 JWT from a .p8 key, `POST https://api[.sandbox].push.apple.com/3/device/<token>`), dispatch by platform | none (existing FCM path) | replace both senders with Expo's API |
| New dependency | none (WebCrypto ECDSA P-256) | Firebase iOS SDK + a JS binding (e.g. `@react-native-firebase/messaging`), method swizzling into an `ExpoAppDelegate` + `SceneDelegate` app | Expo cloud service |
| Third party sees iOS pushes | Apple only | Google + Apple | Expo + Google + Apple |
| Risk | Workers outbound `fetch` must negotiate HTTP/2 (APNs refuses HTTP/1.1); must be proven first | native integration in a non-CNG `ios/`; swizzling vs. expo-notifications' own delegate | **ruled out**: `AGENTS.md` forbids Expo cloud services |

Notes: Firebase also needs the same APNs .p8 uploaded to the Firebase console, so B does not avoid Apple setup.
A keeps one token per platform with its native provider and matches the review's suggestion.

## Recommendation

**Option A, gated by a spike.** PR 1 proves that a Worker `fetch` reaches APNs over HTTP/2 and gets a 200 from
the sandbox with a real device token. If the spike fails (HTTP/1.1 only, or connection refused), fall back to
**Option B**; the registration contract below still applies (platform stays `fcm` for both, nothing else changes).

## Registration contract

`v2RegisterPushToken { token, platform?, apnsEnv? }`

- `platform`: `'fcm' | 'apns'`, taken from `getDevicePushTokenAsync().type` (`android` -> `fcm`, `ios` -> `apns`).
  Absent means `fcm` (old Android builds keep working unchanged).
- `apnsEnv`: `'sandbox' | 'production'`, required when `platform = 'apns'`. Xcode Run builds use a development
  profile (sandbox tokens); TestFlight/App Store builds are production. Source: `expo-application`
  `getIosPushNotificationServiceEnvironmentAsync()` (`development` -> sandbox; `production` or null -> production;
  confirm against the SDK 58 docs before relying on null). Server safety net: on APNs 400 `BadDeviceToken`, retry
  once against the other host and, on success, update the row's `apns_env`.
- Validation: `apns` token = 64+ hex chars; `fcm` = current length check. Unknown values -> `INVALID_ARGUMENT`.
- `onTokenChange` gets the full `DevicePushToken`, not just `data`. `v2UnregisterPushToken` and
  `/v1/push/release` stay keyed by `token` (unique across providers), so `PushBinding` needs no change.
- **Corrected 2026-11-05:** `kind`/`ref` must go under a `body` key, not the top level: for remote notifications
  expo-notifications' iOS `content.data` is `userInfo["body"]` only (`NotificationRecords.swift`
  `serializedNotificationData`). Implemented payload: `{ aps: { alert: { title, body } }, body: { kind, ref } }`.
- Payload parity (original, superseded by the line above): APNs body `{ aps: { alert: { title: 'MoniSplit', body } }, kind, ref }` (no sound, as on Android), with
  headers `apns-topic: com.trekcents.app`, `apns-push-type: alert`, `apns-priority: 10`, `apns-expiration`
  = now + 86400 (matches `DELIVERY_TTL`). `ref` at top level so `content.data.ref` is read the same way.
- Dead tokens: APNs 410 `Unregistered` or 400 `BadDeviceToken` (after the env retry) -> delete the row, like FCM
  `UNREGISTERED`. 403 `ExpiredProviderToken`/`InvalidProviderToken` -> drop the cached JWT and retry once (mirrors
  the existing `'auth'` path).

## DB migration and backwards compatibility

`worker/migrations/0024_push_platform.sql`:

```sql
ALTER TABLE push_tokens ADD COLUMN platform TEXT NOT NULL DEFAULT 'fcm';
ALTER TABLE push_tokens ADD COLUMN apns_env TEXT; -- 'sandbox' | 'production', NULL for fcm
-- Existing rows from iOS phones are APNs hex tokens mislabeled as fcm; they can never be delivered via FCM.
-- FCM tokens contain ':' and are ~150+ chars, so a pure 64-hex token is an APNs token.
DELETE FROM push_tokens WHERE length(token) = 64 AND token NOT GLOB '*[^0-9a-fA-F]*';
```

- Existing Android rows default to `fcm` and keep working; old Android builds that omit `platform` too.
- Existing iOS rows: deleting is safer than guessing an env; the new build re-registers on next launch
  (`startPushRegistration` runs on every sign-in, and the `remember` record is unaffected). An old iOS build that
  re-registers without `platform` would recreate a dead `fcm` row; acceptable because iOS 1.0 is not yet live,
  but the Worker may also reject a 64-hex token without `platform` to be strict.
- `memberTokens`/`uidTokens` return `platform` and `apns_env`; `sendAll` dispatches per row.
- Deploy order: migration, then Worker (accepts both shapes), then app builds.

## Secrets and Apple-side setup (owner)

1. Apple Developer -> Certificates, IDs & Profiles -> Keys: create an APNs key (.p8). Note Key ID and Team ID
   (`LKBC2Y856Z`). One key serves sandbox and production and all apps on the team. Store the .p8 offline; it
   can be downloaded only once.
2. App ID `com.trekcents.app`: Push Notifications capability enabled; regenerate the development and
   distribution profiles so they include `aps-environment`.
3. Worker secrets (staging and production): `APNS_KEY_P8` (file contents), `APNS_KEY_ID`, `APNS_TEAM_ID`;
   optional var `APNS_TOPIC` (default `com.trekcents.app`). Add them to `worker/src/env.ts`.
4. Option B only: Firebase iOS app for the bundle ID, upload the same .p8 in Firebase Cloud Messaging settings,
   add `GoogleService-Info.plist` to `ios/MoniSplit`.
5. Check the App Privacy answers in `PUBLISHING.md` still hold (a push token is a device identifier, not tracking).

## PR breakdown

1. **Spike (throwaway or behind a staging-only admin route):** ES256 JWT + one APNs sandbox send from the
   staging Worker to a token pasted from a dev build. Outcome decides A vs B. Record the result here.
   **Result 2026-11-05: transport proven, A chosen.** A throwaway Worker (`apns-spike`, deployed then deleted) POSTed
   to both `api.sandbox.push.apple.com` and `api.push.apple.com` with no provider token and got APNs' own
   `403 {"reason":"MissingProviderToken"}` with an `apns-id` header, so outbound `fetch` negotiates HTTP/2 with APNs.
   Not yet exercised: a signed send that returns 200 (needs the .p8 key and a real device token): that is real-device
   test 1 below. The ES256 JWT is verified against its public key in `worker/test/apns.test.ts`.
2. **Worker contract + migration:** `0024`, `registerPushToken` accepts `platform`/`apnsEnv`, recipient queries
   return them, FCM sends only `fcm` rows. Tests in `worker/test/push.test.ts` (old shape, new shape, bad values).
3. **Worker APNs sender:** `worker/src/apns.ts` (JWT cached ~50 min, Apple rejects tokens older than 60 min and
   refreshes more often than every 20 min), dispatch in `sendPush`, dead-token and env-retry handling, logs
   without tokens. Tests with mocked `fetch`.
4. **App:** `pushNative.ts` returns `{ token, platform, apnsEnv }`, `push.ts` passes them through, add
   `expo-application` via `pnpm exec expo install`, pod install under `ios/` (no prebuild). Unit tests for
   `startPushRegistration`.
5. **Docs/ops:** secrets in staging + prod, `PUBLISHING.md`/progress notes, then real-device pass below.

## Real-device test plan

Run on a physical iPhone (simulator cannot receive remote pushes) against staging first, then a TestFlight
build against production. Use a second account/phone (Android is fine) to trigger events.

1. Fresh install, sign in: permission prompt once; `push_tokens` row with `platform='apns'` and the expected
   `apns_env` (Xcode Run = sandbox, TestFlight = production).
2. Foreground: a `joined` event shows only the in-app banner, no system banner; another kind shows a banner.
3. Background: lock screen shows generic text (no names/amounts); rename shows titles only to live members.
4. Warm tap: opens the right group via `v2OpenPushRef`.
5. **Cold-start tap:** force-quit the app (swipe up), send a push, tap it. The group must open once, with no
   double navigation. This exercises `getLastNotificationResponse` under the UIScene `SceneDelegate` in
   `ios/MoniSplit/AppDelegate.swift`; also test with app lock enabled (tap -> unlock -> group).
6. Cold-start tap after switching accounts on the phone: opens nothing (ref sealed for the previous uid).
7. Sign out: row deleted; a push to the old account does not arrive. Reset-offline path: `/v1/push/release`
   removes the row on next online launch.
8. Uninstall the app, trigger a push: APNs 410, row deleted.
9. Env mismatch: register a sandbox token, mark it `production` in D1, send: retry succeeds and fixes `apns_env`.
10. Android regression: an existing Android install still receives pushes without reinstalling.
