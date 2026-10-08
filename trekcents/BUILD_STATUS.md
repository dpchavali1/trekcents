# TrekCents build readiness (October 8, 2026)

## Verified here

- Unpacked complete project: Expo SDK 57 / React Native 0.86; Android/iOS sources and image assets included.
- Android preview profile in `eas.json` already requests an installable `.apk`.
- Rebranded Expo display name, slug, package name, Android/iOS identifiers, UI, sharing text, privacy and publishing docs, and Play feature graphic to **TrekCents**.
- Added backward-compatible reads for local group/payer keys from early test installs; Firebase collection paths were intentionally unchanged.
- Fixed loss of cents/paise in formatted amounts and settle-up calculations; exact minor-unit settlement is deterministic.
- Fixed an Insights render-time state update.
- Tightened Firestore validation for existing groups, category, payer membership, and expense field types. This is **not** an authentication system.
- Added standalone calculation tests (`npm test` / `node --test tests/*.test.mjs`).

## NOT completed, and why

- Firebase project `trekcents` has user-supplied web app configuration. Its Firestore database (`asia-south1`, Mumbai) has not been checked from this chat; account access is required to verify its status.
- Firebase config: populated `src/firebaseConfig.js` with user-provided web SDK configuration for project `trekcents` (not verified against a live Firebase connection).
- Firestore rules: updated local file, **not** published or emulator-tested. Test and deploy to your Firebase project.
- Package / bundle identifier: set to `com.trekcents.app` in `app.json`, but not confirmed as registered/available in either developer console.
- Android APK / iOS IPA: **not built**. No authenticated EAS session, Apple signing, or native Android build toolchain in this environment. Node 22 is installed here but Firebase dependencies require at least Node 24.12.
- Real-device test: not performed. Device availability and real Firebase backend required.
- Privacy policy: `PRIVACY_POLICY.md` still has publisher/contact placeholders. Replace and host it before store publication.

## Build after configuring accounts

1. Firebase client configuration is already supplied in `src/firebaseConfig.js`. In the Firebase console, verify the `(default)` Firestore database exists in `asia-south1` (Mumbai).
2. Carefully test then publish `firestore.rules` in Firestore > Rules. **WARNING**: This app has no login. Group codes act as bearer secrets. Anyone knowing a code can read, add, edit, or delete expenses and bill photos. Firestore's group-list denial is not equivalent to user privacy or authorization. Consider authentication and group membership enforcement for public release.
3. Verify and reserve the selected `com.trekcents.app` identifier in the Google Play and Apple Developer consoles before first publication; update `app.json` on both platforms if unavailable.
4. Use Node 24.12+ and run `npm ci && npm test && npx expo-doctor` and verify `npx expo start` on two physical phones.
5. Log into [Expo](https://expo.dev) using `npx eas-cli@latest login`; if needed, run `npx eas-cli@latest build:configure` and keep the preview APK profile in `eas.json`.
6. Android APK: `npx eas-cli@latest build --platform android --profile preview`.
7. iPhone preview: enroll in Apple Developer Program, register test phone using `npx eas-cli@latest device:create`, then `npx eas-cli@latest build --platform ios --profile preview`. Alternatively use a store-signed iOS build and TestFlight.
8. Follow `PUBLISHING.md` for the complete phone test flow: create group, attach bill, join from second device, expense synchronization, Insights and settle-up, editing and deleting expenses and photos.

For both platforms, EAS will create a download/install page **after** an authenticated successful cloud build. Do not distribute untested builds or real receipts in public test groups.
