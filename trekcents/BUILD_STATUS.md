> **Status note (2026-10-22):** see the entry below for the latest Android APK (R3GL70JYLRW) and iOS device build (HV). No Android AAB has been built since Expo SDK 58 landed on `main`. Rebuild the AAB and run the upgrade matrix before submission.

# Android AAB for Play — November 13, 2026 (vc13)

- **AAB:** `scripts/build-android.sh aab` (Node 24.21.0) from branch `release-vc13` (off `main` at `04c7edb`, #206): versionCode 13 bump. Adds everything since vc12 (`4ad0494`), including the home redesign (#187), text size (#188), the app review batches (#190–#202) and the Settings + Help refresh (#203–#206). Version 1.0.0, **versionCode 13** (checked with `bundletool dump manifest`), `https://monisplit.com` in the Hermes bundle (no staging string). Signed with the upload key (`CN=MoniSplit`, SHA-256 `54:6A:CF:AB…:D0:B9`, same as vc6–vc12). File SHA-256 `95dd190e1f3f495b9863433b0a96829053102f767f16aadda7e821bfeea3707e`, 58 MB. Copied to `dist/MoniSplit-1.0.0-vc13-2026-11-13.aab` (git-ignored). Upload to Play Console is manual.

# Android AAB for Play — November 11, 2026 (vc12)

- **AAB:** `scripts/build-android.sh aab` (Node 24.21.0) from branch `release-vc12` (off `main` at `4ad0494`, #185): versionCode 12 bump. Adds everything since vc11 (`2601988`), including the design review DR-1..DR-6 (#176–#181), #183, #184 (Scan bill shows Take a photo / Choose from gallery, no auto camera) and #185 (payment actions layout). Version 1.0.0, **versionCode 12** (checked with `bundletool dump manifest`), `https://monisplit.com` in the Hermes bundle (no staging string). Signed with the upload key (`CN=MoniSplit`, SHA-256 `54:6A:CF:AB…:D0:B9`, same as vc6–vc11). File SHA-256 `fa520787f640a618f4f92930b67bc19349d21ed9f3c3b887c07f35ff7fad223e`, 58 MB. Copied to `dist/MoniSplit-1.0.0-vc12-2026-11-11.aab` (git-ignored). Upload to Play Console is manual.
- **iOS:** Release device build from `main` at `4ad0494` installed on HV 11-11 (`scripts/build-ios.sh device` + `xcrun devicectl device install app`).

# Android AAB for Play — November 11, 2026 (vc11)

- **AAB:** `scripts/build-android.sh aab` (Node 24.21.0) from branch `release-vc11` (off `main` at `2601988`, #174): versionCode 11 bump. Adds everything since vc10 (`7aa450c`), including #156–#174. Version 1.0.0, **versionCode 11** (checked with `bundletool dump manifest`), `https://monisplit.com` in the Hermes bundle (no staging string). Signed with the upload key (`CN=MoniSplit`, SHA-256 `54:6A:CF:AB…:D0:B9`, same as vc6–vc10). File SHA-256 `ad08543831e0ead79a7660bbc34ca3de04b8e1941e90f297919562959362569f`, 58 MB. Copied to `dist/MoniSplit-1.0.0-vc11-2026-11-11.aab` (git-ignored). Upload to Play Console is manual.

# Android AAB for Play internal testing — November 5, 2026 (vc8)

- **AAB:** `scripts/build-android.sh aab` (Node 24.21.0) from branch `release-vc8` (off `main` at `39cdadc`, #83): versionCode 8 bump. Adds everything since vc7: the review gap fixes #75–#78, #80 (group screen expense rows virtualized with FlatList), #81 (view-only links reused on the phone that made them, link-limit fixes) and #82 (stale link list can't delete a newer link). Version 1.0.0, **versionCode 8** (checked with `bundletool dump manifest`), `https://monisplit.com` in the Hermes bundle. Signed with the upload key (`CN=MoniSplit`, same SHA-256 as vc6/vc7, `54:6A:CF:AB…`). SHA-256 `a33c3ca28072e44008cb4d554c866a1191d6edeaf332044669f765d127410451`, 63 MB. Copied to `dist/MoniSplit-1.0.0-vc8-2026-11-05.aab` (git-ignored). Supersedes vc7.
- **Not done:** no device install of this code (the #80 and #81 device checks are still open); Play upload is manual.

# Android AAB for Play internal testing — November 5, 2026 (vc7)

- **AAB:** `scripts/build-android.sh aab` (Node 24.21.0) from branch `release-vc7` (off `main` at `bc0e11b`, #71): versionCode 7 bump. Adds everything since vc6: plan PR 6–7 (#52 OCR corpus harness, #53 camera framing guide/preview/retake) and the 2026-11-04 app/web review fixes #54–#70 (`docs/APP_WEB_REVIEW_PROGRESS.md`) plus #72 (review follow-ups on #69 and #66: photo sync outcome, recurring form identity). API `https://monisplit.com`. Signed with the upload key (same SHA-256 as vc6, `54:6A:CF:AB…`). Saved as `dist/MoniSplit-1.0.0-vc7-2026-11-05.aab` (bundle SHA-256 `3328bb30…`).
- **Not done:** no device install of this code; Play upload is manual.

# Android AAB for Play internal testing — November 4, 2026

- **AAB:** `scripts/build-android.sh aab` (Node 24.21.0) from branch `release-vc6` (off `main` at `5cc9bbb`, #50): versionCode 6 bump. Adds everything since vc5: the shared OCR job (#44–#46: cancel/Stop reading, part i of n, one-native-read gate, BUSY notices), OCR telemetry (#47), "Possible amount" + alternative-total chips on the share card (#48), and **every feature flag on by default** (#49). Version 1.0.0, **versionCode 6** (checked with `bundletool dump manifest`), `https://monisplit.com` in the Hermes bundle. Signed with the upload key (`CN=MoniSplit`). SHA-256 `159367d8590c22d201591334534ac21db49dccc96862f87597809fafa318fb79`, 63 MB. Copied to `dist/MoniSplit-1.0.0-vc6-2026-11-04.aab` (git-ignored). vc5 may never have been uploaded; vc6 supersedes it. Upload to Play Console > Testing > Internal testing is manual.
- **Device:** release APK of the same code installed on R3GL70JYLRW (locally signed).

# Android AAB for Play internal testing — November 3, 2026

- **AAB:** `scripts/build-android.sh aab` (Node 24.21.0) from `main` at `66f9373` (PR #24 squash-merged as `b8d28e0`): versionCode 5 bump (versionCode 4 was already uploaded to Play) plus the UPI share-amount fix (`src/share/upiAmount.ts`, including the review fix that prefers explicit amounts over digits in payee names). Version 1.0.0, **versionCode 5**, `EXPO_PUBLIC_API_URL=https://monisplit.com` (confirmed in the Hermes bundle). Signed with the upload key (`CN=MoniSplit`). SHA-256 `77c877c3030567274750e1dbfe01f1cdb56db9255861dda9b804678217fab337`, 66 MB. Copied to `dist/MoniSplit-1.0.0-vc5-2026-11-03.aab` (git-ignored). Upload to Play Console > Testing > Internal testing is manual.
- **Device check (R3GL70JYLRW, release APK of the same code):** PhonePe receipts that misread before now parse: Corner tea stall (OCR `7102` / `102`) → INR 102; Ravi Kumar Reddy (OCR `F4,600` / `74,600`, `T…` transaction ID) → INR 4600. The phone was switched from the Play build to a locally signed APK (uninstall, local data reset); reinstall from Play after this upload to go back.
- **OCR on this phone reads PhonePe's ₹ as ₹, `F`, `7`, or drops it.** That is why UPI detail screens are now read by cross-checking the payee row against the "Debited from" row rather than by symbol search. To see the OCR text (redacted: long numbers and UPI handles masked), run a dev build with `EXPO_PUBLIC_DEBUG_OCR_TEXT=1` set when starting Metro and read `adb logcat -s ReactNativeJS`; it is off by default even in dev and never on in release builds.

# Android AAB for Play internal testing — November 1, 2026

- **AAB:** `scripts/build-android.sh aab` (Node 24.21.0) from `main` at `9f4fbf1` plus the versionCode bump committed as `be986eb`: includes the PR #19 review fixes (receipt cleanup/upload races, reserved category ids, editor participants, spending labels). Version 1.0.0, **versionCode 3**, `EXPO_PUBLIC_API_URL=https://monisplit.com`. Signed with the upload key (`CN=MoniSplit`). SHA-256 `bdd935d209422ac6ca3515c9c0b6288104836f2c835f9cf9846bd6db7a0692b9`, 63 MB. Copied to `dist/MoniSplit-1.0.0-vc3-2026-11-01.aab` (git-ignored). Upload to Play Console > Testing > Internal testing is manual.
- **Web/Worker:** production deploy of these fixes pending (`scripts/deploy.sh production`, after CI passes on `main`).

# Android AAB for Play internal testing — October 24, 2026

- **AAB:** `scripts/build-android.sh aab` from `main` (smart-link share + Show QR), version 1.0.0, **versionCode 2**, `EXPO_PUBLIC_API_URL=https://monisplit.com`. Signed with the upload key (`CN=MoniSplit`). SHA-256 `878efa7c8d29e2ffd01b74b9f668acb68c933fc27b359d53dc71e73d5151d955`, 66 MB. Copied to `dist/MoniSplit-1.0.0-vc2-2026-10-24.aab` (git-ignored). Upload to Play Console > Testing > Internal testing is manual (66 MB is over the browser tool's upload limit; no Play API key set up).
- **APK:** same code installed on R3GL70JYLRW with `scripts/build-android.sh apk --install`.
- **Web:** deployed to staging; production deploy pending (`scripts/deploy.sh production`).

# Device builds — October 22, 2026

- **Production deploy (2026-10-22):** `scripts/deploy.sh production` of `2b81b57`: all app, Worker and web tests passed, D1 backup `backups/trekcents-20261023T011635Z.sql` (git-ignored), no migrations to apply, Worker `trekcents-api` version `199859fd`, smoke ok. The shell ran Node 22.22.2 though `package.json` asks for `>=24.12` (only warned); `~/.zshrc` forces `nvm use 22`.
- **Android (latest, supersedes the entry below):** `scripts/build-android.sh apk --install` from `8737a14` (`main`, includes the ¥/円/원/RM and "Amount due" parser changes), `EXPO_PUBLIC_API_URL=https://monisplit.com`. SHA-256 `2cc302d5d6f7b81bf607e568cf98d18a3945361443b1f3e5d0dc1b31da4e8cd8`. `adb install -r` on R3GL70JYLRW reported Success. Signing key not checked, app not launched, no flows exercised.
- **Android (earlier today):** `scripts/build-android.sh apk --install` from `d96b734` (branch `ci-admin-ui-typecheck`, clean tree), `EXPO_PUBLIC_API_URL=https://monisplit.com`. SHA-256 `4bff88d3cf8994cbccaa78320c9674966eda67598f412adebe177af91b8465c2`. `adb install -r` on R3GL70JYLRW reported Success. Which key signed it was not checked; the app was not launched and no flows were exercised.
- **iOS (first device build from current code):** `scripts/build-ios.sh device` from `f8766f0` (same branch), Release, installed on HV (iPhone 13 Pro Max, iOS 27.0.1) with `xcrun devicectl device install app` and launched (the script does not install to a device itself). No checksum recorded.
- **Verified on HV (owner):** Capture > Paste transaction > Paste read the clipboard text from another app, filled the box, and the transaction saved to the Inbox. No "Allow Paste" prompt appeared.
- **Not verified:** the iOS paste-denied case. Settings had no "Paste from Other Apps" option for the app, so a denial could not be triggered. If a tester reports "clipboard is empty" with text on the clipboard, add a Settings hint for that case. Also untested on iOS: Share Extension, app lock, two-account flows.
- **Tests:** PR-03 paste tests gained Cancel and two-amount review cases (`tests/share/pasteTransaction.test.tsx`, 31 pass). Still no paste-specific test for a participant who left the group.

# MoniSplit Android: first Play bundle (AAB) and tester APK — October 13, 2026

Both built from `e563c71` (`main`), version 1.0.0, versionCode 1, `EXPO_PUBLIC_API_URL=https://monisplit.com` (in the bundle; no staging string).

- **Upload key created:** `~/keys/monisplit-upload.jks`, alias `monisplit-upload`, RSA 2048, valid 10,000 days, certificate SHA-256 `54:6A:CF:AB:0E:7B:E1:7D:27:B2:E9:EB:0E:30:00:FE:0F:E4:38:CA:15:7F:B2:35:B6:3D:79:27:70:06:D0:B9`. Its random password is only in `~/.gradle/gradle.properties` (mode 600). **Back up the .jks and that password to a password manager**; neither is in the repo.
- **AAB:** `scripts/build-android.sh aab`, 3 min. Signed with the upload key (checked with `keytool -printcert`). SHA-256 `be045fa3b4e8b2299a5a33d52db7d7e98476dcc6f70e3b7e1ad408020b6c1ac7`, 61 MB. Copied to `dist/MoniSplit-1.0.0-vc1.aab` (git-ignored). Not uploaded to Play yet.
- **Tester APK, debug key at the time (superseded):** when this was built the phone's install was debug-signed, and an upload-signed APK cannot update it without an uninstall. The phone has since moved to an upload-signed install (see the status note above), so this debug-signed APK no longer matches what is on R3GL70JYLRW. `build-android.sh apk` picks the upload key; this one was built with `cd android && ANDROID_HOME=$HOME/Library/Android/sdk EXPO_PUBLIC_API_URL=https://monisplit.com ./gradlew :app:assembleRelease -PMONISPLIT_UPLOAD_STORE_FILE= --max-workers=2 -PreactNativeArchitectures=arm64-v8a,armeabi-v7a -x lint -x test` (the empty property falls back to the debug key). SHA-256 `22e2c487d63bfd9b47a451b7171051551322163e603e1c5be00c46d9c064b0eb`, 88 MB. Installed with `adb install -r` on R3GL70JYLRW and launched: the process is running, and logcat shows no fatal exception or `prepareAsync` error. The screen was off, so nothing was checked visually.
- Phones that install from Play get the Play-signed app, which cannot update a sideloaded debug build (and the reverse). Testers moving to the Play closed test must uninstall the sideloaded app first, so link the account to a web sign-in before that.

# MoniSplit iOS Simulator build — October 13, 2026 (invite-link fix, Maestro smoke test)

Built from `23a23fa` plus this commit's `AppDelegate.swift` change, with `scripts/build-ios.sh simulator` on Xcode 27.0 (27A266a), iPhone 18 Pro simulator, iOS 27.0. The first build failed: the codegen output in `ios/build/generated` lacked `rngesturehandler_codegen`. `pod install` regenerated it; `Podfile.lock` did not change. A clean Release build takes about 5.5 minutes.

- Fixed: invite links did nothing on iOS. With the UIScene lifecycle, iOS hands URLs to `SceneDelegate`, which ignored them, so `monisplit://join/<token>` (and the web join page that forwards to it) only opened Home. `SceneDelegate` now forwards launch URLs (`options.urlContexts`) and URLs opened while running (`scene(_:openURLContexts:)`) to the app delegate, and passes the launch URL in `launchOptions`. Checked on the production build: a cold and a warm link both open the Join sheet, and the server answered "This invite has expired or was turned off" for a made-up token.
- Production build (`EXPO_PUBLIC_API_URL=https://monisplit.com` in `main.jsbundle`, no staging string): installs, launches, Home renders, Share Extension embedded. No crash reports.
- New `tests/maestro/smoke.yaml` and `scripts/maestro-smoke.sh` (setup in the script header). Passed 3 runs in a row against a staging build: sample trip (₹8,500.00, 2 payments), cold and warm invite links, creating a cloud group, adding ₹1,000 split two ways ("You get back ₹500.00", "Bala pays Asha"), and Settings > Privacy and security > Privacy policy opening monisplit.com/privacy in Safari.
- Not tested: the Share Extension, app lock, push (iOS has none), two-account flows, and a real iPhone. Apple Developer portal setup and a TestFlight build are still needed.
- The simulator is left with the staging build installed.

# Worker and web deploy — October 13, 2026 (privacy policy links)

The owner deployed `c9b138a` (`main`; later commits change only `BUILD_STATUS.md`) to production with `scripts/deploy.sh`: version `688a945d-9948-47b5-9dff-7d0c06352984` (2026-10-13 23:21 UTC). The version ID comes from `wrangler deployments list`, because this session did not see the deploy output. Staging was then deployed from `9c51b50` (same app code): version `be9fbbcb-3cfb-4405-95e6-f9fd4dc2173a`. Its smoke test passed, and its sign-in chunk links to `/privacy`. No Worker code or migrations changed. Checked live: the sign-in chunk links to `/privacy`, the Hindi string is in the i18n chunk, and `/sign-in` returns 200.

# MoniSplit internal Android APK — rebuilt October 13, 2026 (privacy policy links)

Built from `c9b138a` (`main`) with `scripts/build-android.sh apk --install`, the first build from the new local script. Release APK, `EXPO_PUBLIC_API_URL=https://monisplit.com` (in the bundle; no staging string), debug-key signed because no upload key is configured. SHA-256 `3dd4fbb8da77885dc4962211f7a1463734f1073b4fa820885cd39cc127f1ebac`, 92.0 MB. Installed over the previous build on device R3GL70JYLRW and launched. The app process started, and logcat showed no fatal exception or `prepareAsync` error. The new Privacy policy buttons (Settings > Privacy and security, Help and about) were not tapped on the device.

# Worker and web deploy — October 13, 2026 (privacy policy at /privacy)

Commit `1ab7a3c` (`main`), deployed with `scripts/deploy.sh` to staging (version `26a1252c-597b-4cf4-a938-9796aae15d23`) and then production (version `27e72d5c-b9b0-4fb3-b78c-7ed2bb7f63e6`). Both smoke tests passed. The only change since `c8163af` is the web build rendering `PRIVACY_POLICY.md` to `https://monisplit.com/privacy`, which returns 200 with the policy dated 13 October 2026. No Worker code or migrations changed. Web tests 169, typecheck clean.

# MoniSplit internal Android APK — rebuilt October 13, 2026 (review fixes R01–R07 completed)

Built from `a8a4be0` (`main`, includes `c8163af`), release APK, `EXPO_PUBLIC_API_URL=https://monisplit.com` (in the bundle; no staging string), debug-key signed. Same command as the entry below. SHA-256 `14071ab3d34517bab5e8eb990b8d7a8ea49f51e1ce5ea58265ca1c5833f71ee4`, 92.0 MB. Bundle contains the new `request_results` migration. Installed with `adb install -r` on device R3GL70JYLRW over the previous build and launched: Home loaded with existing groups and logcat showed no crash or SQLite error, so the upgrade migration ran on real data. Approval flows were not exercised on the device.

# Worker and web deploy — October 13, 2026 (review fixes R01–R07 completed)

Commit `c8163af` (`main`), deployed with `scripts/deploy.sh`. Production Worker version `232673af-a9e1-4e5e-9821-b9c67469d231` (2026-10-13 22:35 UTC, two minutes after the commit; inferred from timing, since Cloudflare records no commit hash). Remote D1 `trekcents` reports no pending migrations, so `0009_request_outcomes.sql` is applied. Notes: `docs/FIXES_2026-10-13.md`.

- Closes the gaps left open below: R04 now reconciles by approval request ID for edits, deletes, restores and participant changes, and declined drafts can be retried or discarded; R05 offers prospective joining from a chosen day; R06 shows parties, date and balance effects on payment and restore approvals, and the web inbox refreshes on focus; R07 freezes all fields and close controls while saving. The new strings have Hindi/Telugu translations.
- Tests before commit: Worker 279, web 167, app 688 Jest + 9 Node, mobile↔Worker e2e 3; typecheck and lint clean. Playwright browser specs were not re-run in this session.
- Mobile followed in the APK entry above; the Worker went first as required.

# MoniSplit internal Android APK — rebuilt October 13, 2026 (review fixes R01–R07)

Built from `46f1bed` (`main`), release APK, `EXPO_PUBLIC_API_URL=https://monisplit.com`, debug-key signed. Command: `cd android && ANDROID_HOME=$HOME/Library/Android/sdk EXPO_PUBLIC_API_URL=https://monisplit.com ./gradlew :app:assembleRelease --max-workers=2 -PreactNativeArchitectures=arm64-v8a,armeabi-v7a -x lint -x test` (`ANDROID_HOME` is not set in the default shell). SHA-256 `c6f790de92e998d0ef80624372c7a4d3018fffaeaf49016ef6febb98e18b7860`, 91.9 MB. Installed with `adb install -r` on device R3GL70JYLRW; not launched, flows not exercised.

- Production Worker: latest deployment is version `970d3d2b-ffa0-4e9f-9b75-045746103534` (2026-10-13 21:40 UTC, two minutes after the commit). Inferred, not confirmed: Cloudflare records no commit hash and `deploy.sh` only refuses a dirty tree. Worker 275, web 160, app 675 tests passed. Report: `docs/REVIEW_2026-10-13.md`.
- Fixed: R01 recategorizing a confirmed repayment needs receiver consent; R02 an approved deletion goes stale if the expense changed after the vote; R03 account recovery no longer races ledger writes; R04 approved mobile edits/deletes settle and unblock later edits; R05 web Add person falls back to a participant-change request; R06 payment and restore requests show who paid whom and the date; R07 the web expense dialog freezes while saving.
- Open: R04 participant-change ops still have no completion handling, rejected edits/deletes still need "Use latest", and settling matches on revision, not request id. R05 has no joining date or prospective policy choice.
- Not verified on a device or in a browser. The new i18n strings ("{0} paid {1} {2} on {3}", "Confirm payment: {0} paid {1} {2} on {3}.") have no Hindi/Telugu translations yet.

# MoniSplit internal Android APK — rebuilt October 12, 2026 (security review fixes S01–S13)

Built from `7deddba` (`main`), release APK, `EXPO_PUBLIC_API_URL=https://monisplit.com` (confirmed in the bundle; no staging string), debug-key signed. Command: `cd android && EXPO_PUBLIC_API_URL=https://monisplit.com ./gradlew :app:assembleRelease --max-workers=2 -PreactNativeArchitectures=arm64-v8a,armeabi-v7a --rerun-tasks -x lint -x test`. SHA-256 `bb3e9de0b93e485e1e0746e437ebb9f653d26e9897b603510f7af644a0cdae79`, 91.9 MB. Installed with `adb install -r` on device R3GL70JYLRW and launched; flows not exercised yet.

- Production Worker deployed from `7deddba` with `./scripts/deploy.sh production`: version `31a4c396-7d1d-4a16-9c39-365432daf225`, no migrations, smoke test ok. Worker 268, app 480, web 158 tests passed first. Report: `docs/SECURITY_REVIEW_2026-10-12.md`.
- Repayments recorded by someone other than the receiver now return 412 `APPROVAL_REQUIRED` with a request id until the receiver confirms; restore and deleting a repayment can do the same. Rejected, cancelled, expired or stale requests send a `request` feed item that clears the app's parked copy.
- Older APKs (e.g. the `56b39e6` build) keep working for sign-in, groups, normal expenses and sync (they ignore the new feed item), but repayments, restore, delete-repayment and account recovery with a balance will show errors or stale copies. Not tested on a device; testers should install this APK.
- Not verified on a device: app-lock sheet hiding and privacy shield (S09), iOS share snapshot suppression (S10), deep links with query strings (vendored `decode-uri-component` in `vendor/`), the repayment confirm/reject flow between two accounts. Hindi/Telugu strings added by agents need a native check.
- Open: Google sign-in start cap (600/hour overall) can be drained to block sign-ins; per-account mutation budgets; the `NativeDatabase.prepareAsync` NPE below is still unexplained; `preview_urls` is not set in the Wrangler config.

# MoniSplit internal Android APK — rebuilt October 12, 2026 (Share to MoniSplit)

Built from `56b39e6` (`main`), release APK with the JS bundle embedded, `EXPO_PUBLIC_API_URL=https://monisplit.com`, debug-key signed (not Play-uploadable). SHA-256 `c93d7a75e40c50b6055115af2ce315bd5d6bcf01014be84daf59d75f52234e88`

- Installed with `adb install -r` on the Android test phone over the existing install; groups loaded fine afterwards.
- Share to MoniSplit, all merged to `main`:
  - Android share target: text, URL, and one JPEG/PNG; parser handles ₹, Rs, ISO codes; bare `$` is assumed USD with a required confirm; on-device ML Kit OCR for shared images (Android only).
  - Group picker (recent first, archived collapsed, view-only disabled), duplicate prompt, "Attach as receipt" switch, app-lock gating, `share_*` diagnostics, cleanup on cancel/reset/account switch.
  - iOS Share Extension + App Group + main-app import (config plugin `plugins/withMoniSplitShareExtension.js`, module `modules/monisplit-share`). Compiles for the simulator; never run on a device. iOS autolinking excludes the ML Kit OCR packages (they fail on the Xcode 27 SDK).
  - Privacy policy rewritten against the code (accounts, web sign-in, FCM, providers, retention, deletion).
- Not done: Apple Developer portal setup (App Group `group.com.trekcents.app`, App ID `com.trekcents.app.ShareExtension`) and a TestFlight device test (checklist in `docs/SHARE_TO_MONISPLIT_TESTING.md`); Play Data Safety form; Hindi/Telugu native review; OCR reads English month names only.
- Open bug, cause unknown: a tester saw "Couldn't read your groups: NativeDatabase.prepareAsync rejected (NullPointerException)" after upgrading an existing install (screenshot of 11 Oct, before the share code). It comes from expo-sqlite 57.0.4 native code. The Java stack trace from `adb logcat` is needed to find the cause; no workaround was added on purpose.
- Before building again on this machine: `pnpm exec expo prebuild --platform android --no-install` (the `android/` folder is generated, not committed) and keep disk space free.

---- Previous build (kept for history) ----

# TrekCents internal Android APK — rebuilt October 9, 2026 (expense history)

Built from `8bb3116` (branch `feat/expense-history`, same command and production URL). SHA-256 `564fad8c5b4df1d1a69e07cc504289b4a8ad708d35e908eb05c05177a4582d6b`, approximately 61 MB; the bundle contains the production URL.

- Adds expense history, restore, "This is me" links and change pushes.
- Production worker deployed from `8bb3116` after the APK was found failing with "Something in the request was not valid." (the old worker lacked `v2LinkSelf`, `v2GetHistory`, `v2RestoreExpense`). Version `a1e8e478-021d-46ec-b7fe-ddabbf4cb61b`, no migration; 91 worker tests passed first.
- Installed with `adb install -r` on the SM-S948U1 and launched (process running). The new flows have not been exercised on the device.

---- Previous build (kept for history) ----

# TrekCents internal Android APK — rebuilt October 9, 2026 (sample trip fixes)

Built from `fcd9328` (branch `fix/review-findings`, same command and production URL). SHA-256 `a3137c994e3c59264a97b1ec6fd0383145afb02be227a49b345fa053cb8e843b`; the bundle contains the production URL and no longer seeds the "Test ·" groups.

- "Try a sample trip locally" shows only when Home has no groups; reopening a removed sample restores it instead of an empty screen.
- Installed with `adb install -r` on the SM-S948U1 and launched (process running). The new flows have not been exercised on the device.

---- Previous build (kept for history) ----

# TrekCents internal Android APK — rebuilt October 9, 2026 (review fixes)

Built from `c05c019` (branch `fix/review-findings`, same command and production URL). SHA-256 `e6a61fada2f4bac1003ca926f6bddd72434aac32f6a1f471d36a7df1ad3b07de`; the bundle contains the production URL and the new join-confirm screen.

- An invite the server can't preview now asks before joining; unknown errors no longer leave Join spinning; archived revoked groups open their options sheet.
- Production worker deployed with per-attempt receipt keys (version `a91e2617-ac5e-4760-9bd4-2ba016790319`, no migration). Older receipts keep their stored keys.
- Installed with `adb install -r` on the SM-S948U1 and launched (process running). The new flows have not been exercised on the device.

---- Previous build (kept for history) ----

# TrekCents internal Android APK — rebuilt October 9, 2026 (tappable https invite links)

Built from `1edd200` (same command and production URL) and installed with `adb install -r`. SHA-256 `99d2f6d2ef1d4b823c7a33e3f48b72c2c75b78d477c79b8d71cd190543d2253f`.

- Invites are now shared as `https://trekcents-api.trekcents-contact.workers.dev/join/<token>`, which chat apps make tappable. The worker's `/join/<token>` page opens `trekcents://join/<token>` (an `intent:` URL on Android) and shows the link to paste if the app is missing. Worker version `1f9fc644-335d-46ab-862b-d12e7192aba5`.
- On-device check: opening such a link in Chrome on the SM-S948U1 opened TrekCents' Join sheet and requested the preview (a fake token, so `INVITE_INVALID` was shown as expected). Tapping a link inside WhatsApp itself is not yet tested.

---- Previous build (kept for history) ----

# TrekCents internal Android APK — rebuilt October 9, 2026 (invite preview)

Built from `6be80e9` with the same command and production URL as the entry below, and installed with `adb install -r`. SHA-256 `6c4abcc5dfeb86ecb1afbb996020781e1bc9511b4cc81362125b67389acae836`, approximately 64 MB.

- New: opening an invite link shows the group name, people count, inviter and expiry before **Join**.
- Production worker deployed with `v2PreviewInvite` (version `7b7cf053-b28e-4639-a5ee-d77d2cbaf883`, no migration). A smoke call with a fake token returned `INVITE_INVALID`. The real link-to-preview-to-join flow has not been tried between two phones yet.

---- Previous build (kept for history) ----

# TrekCents internal Android APK — rebuilt October 9, 2026 (production cloud, premium UI pass 1)

Built locally from `23f630f` (branch `feat/premium-ui-1`) with Node 22 and Java 17, reusing the existing generated `android/` (no new `expo prebuild`). Installed with `adb install -r` over the existing app on the Samsung SM-S948U1; local data kept.

- SHA-256: `af48a4ace711c264f6b8be9817bbd153f8bf33c475cec23796d6ce00c9b1b3bd`; approximately 64 MB, same package and debug signing key. Not a store build.
- Cloud: `EXPO_PUBLIC_API_URL=https://trekcents-api.trekcents-contact.workers.dev` (the `production` profile in `eas.json`), confirmed present in the extracted `index.android.bundle`. Groups and expenses created with this build go to **production**, not staging.
- The production worker answers its root URL with its own JSON 404. Sign-in, group create/join and sync have not been tested on the device, and it is unverified whether the deployed worker version matches this app.
- Gradle does not track `EXPO_PUBLIC_*` env vars: changing the backend URL leaves `createBundleReleaseJsAndAssets` UP-TO-DATE with the old URL. Rebuild with `--rerun-tasks` and grep the bundle for the URL.

```sh
EXPO_PUBLIC_API_URL=https://trekcents-api.trekcents-contact.workers.dev \
  ./gradlew :app:assembleRelease --max-workers=2 -PreactNativeArchitectures=arm64-v8a,armeabi-v7a --rerun-tasks
```

---- Previous build (kept for history) ----

# TrekCents internal Android APK — rebuilt October 8, 2026 (with local groups, Settings, app lock)

Rebuilt locally with Node 24 and Java 17 (Java 21 was not installed; Gradle accepted 17) after `expo prebuild`. Installed with `adb install -r` over the existing app on the Samsung SM-S948U1. Build time 2m 9s.

- New SHA-256: `00eb81e065164b1cd4c7ae62bfacdd0a42758b06dc10234f4a4ad685ace5984d` (replaces the checksum below); still approximately 61 MB, same package, version and debug signing key.
- New in this build: groups can be created and used on the phone with no cloud account; Settings sheet (account, app lock, language, delete all data); biometric/screen-lock app lock (`USE_BIOMETRIC` permission).
- Automated: 243 Jest tests and typecheck pass. On-device checks of the lock prompt, 30 s relock and delete-all are not yet done.
- `expo prebuild` rewrites the `android`/`ios` scripts in `package.json`; restore them to `expo start --android/--ios` afterwards.

---- Previous build (kept for history) ----

# TrekCents internal Android APK — first build, October 8, 2026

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
