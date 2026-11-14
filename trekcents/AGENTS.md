This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

This repo uses **pnpm** (version pinned in `packageManager`), never npm: do not create `package-lock.json`.
The app, `web/`, `worker/` and `admin/ui/` are four independent pnpm projects, each with its own
`pnpm-lock.yaml` (no workspace); install each with `pnpm install` in its folder. The app uses
`node-linker=hoisted` (`.npmrc`) because Metro, autolinking and Gradle expect a flat `node_modules`.

```bash
pnpm exec expo install <package>  # ALWAYS use instead of pnpm add — resolves SDK-compatible versions
pnpm exec expo start              # start the dev server
pnpm exec expo lint               # lint
pnpm exec tsc --noEmit            # typecheck
pnpm dlx expo-doctor              # diagnose dependency and config issues
pnpm exec expo install --fix      # fix incompatible package versions
```

pnpm skips dependency install scripts unless the package is listed in `pnpm.onlyBuiltDependencies`
(`package.json`); add it there when a new dependency needs its postinstall.

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building (local only, no EAS)

The owner does not use EAS or any Expo cloud service: do not add `eas.json`, `eas-cli`, `expo-updates` or
`extra.eas`, and do not suggest EAS builds, submits or updates. Builds are local:

- Android: `scripts/build-android.sh [apk|aab] [--api-url URL] [--install]`. It re-runs `expo prebuild` for
  Android and signs release builds with the upload key from `~/.gradle/gradle.properties`
  (`plugins/withReleaseSigning.js`); `aab` refuses to build without it. `aab` also bumps `android.versionCode`
  and the patch of `version` in `app.json` every time; commit that bump to `main` (PR) right after the build.
- iOS: `scripts/build-ios.sh` with Xcode (see below). Upload to App Store Connect from Xcode's Organizer.

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `pnpm exec expo run:android` locally (iOS: `scripts/build-ios.sh`).
- A change that adds, moves or copies stored personal data (table, column, JSON snapshot, file, storage key, cache, third party) updates `docs/DATA_INVENTORY.md` in the same PR, with the deletion path and its test; keep `PRIVACY_POLICY.md` consistent with it.
- Every user action shows a result. A failure says why and what to do next: never silent, never raw server text. When one error code covers several causes, the worker sends `details.reason` (`ERROR_REASONS` in `src/domain/commandErrors.ts`) and the app passes it to `cloudErrorMessage(code, reason)`. A change saved on the phone to upload later says so.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## iOS is no longer generated (exception to the rules above)

`ios/` is committed and hand-maintained. Do NOT run `expo prebuild` for iOS: it would overwrite the UIScene
`SceneDelegate`/`UIApplicationSceneManifest` (required by the iOS 27 SDK) and the Share Extension target.
Build with `scripts/build-ios.sh` (Xcode only; `Pods/` and `build/` stay git-ignored). Expo native modules are
still linked through CocoaPods because the shared JS imports them; Android is unchanged.
