# TrekCents internal Android APK — October 8, 2026

A standalone Android test APK was compiled locally and installed on the attached Samsung SM-S948U1 (Android 17). EAS was not logged in, so Expo generated the Android project and the local Gradle/SDK toolchain built it. Generated native files remain ignored by Git.

- APK: `dist/TrekCents-1.0.0-test.apk`, approximately 61 MB.
- Application: TrekCents, `com.trekcents.app`, version 1.0.0 / code 1.
- Architectures: arm64-v8a and armeabi-v7a; minimum Android API 24, target 36.
- Standalone bundled Hermes JavaScript; no Metro server required.
- Signed with the local Android debug/test key. Suitable for internal testing; not a store-release signing identity.
- SHA-256: `9b09d761b53efedaf2ffedc26493ccd7f7c611aca2431b986e80948288bc4cc1`.

## Device smoke and crash fix

The initial APK crashed during Home's currency-sheet render because Hermes Intl.NumberFormat rejected a BigInt. `src/i18n/money.ts` now formats the safe integer whole part as a Number and appends the exact fractional string. A regression test simulates an Intl runtime that rejects BigInt and checks English/Hindi/Telugu, signed amounts, JPY, KWD and MAX_SAFE_INTEGER cents.

The corrected APK passed signature verification, installed successfully, opened Home, and opened the SQLite-backed sample trip displaying INR 8,500.00. These are limited native smoke checks, not completion of T13's full device matrix. Existing app removal was performed by the owner before the fresh install.

Automated validation: 229 Jest tests, 11 Node tests, typecheck passed; lint has zero errors and 23 existing legacy warnings. The adjusted regression test passed again after correcting its TypeScript getter typing.

## Testing scope

This APK has no configured cloud backend. It can exercise the read-only local sample, UI and export features. Friends cannot create/join shared groups or sync expenses with this file. A separate deployed test backend is needed for that testing; staging remains unconfigured. No production deployment or billing change occurred. T14 production release work remains deferred.

Build command, from the generated `android/` directory, with Node 24, Java 21 and the Android SDK configured:

```sh
./gradlew :app:assembleRelease --max-workers=2 -PreactNativeArchitectures=arm64-v8a,armeabi-v7a
```

Source prebuild: `expo prebuild --platform android --no-install`. Expo may rewrite package run scripts; retain the repository's intended scripts when preparing generated native files. Build logs are in `/private/tmp/trekcents-apk-build.log`. For further QA, see `docs/QA_REPORT.md` and `docs/TEST_GUIDE.md`.
