# Release 1.0.7

Turnstile human check on the emailed sign-in code (docs/TURNSTILE_PLAN.md, PR #269). Adds the `expo-web-browser` native module.

- Android: versionCode 21, AAB `dist/MoniSplit-1.0.7-vc21-2026-12-03.aab` (built 12-03, API https://monisplit.com).
- iOS: 1.0.7 build 17 (app.json, Info.plist, project.pbxproj). Owner archives in Xcode. `pod install` first (new pod).
- **Web must be deployed before these builds reach users**: the app opens `monisplit.com/verify`.
- Do not set `TURNSTILE_ENFORCE=true` until both builds are live and old builds are mostly gone.
