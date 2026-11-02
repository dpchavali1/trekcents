# App Store 1.0 submission: progress

Status as of 2026-11-01. Listing copy and App Privacy answers live in `PUBLISHING.md` (§6, "Store listing copy", "Apple App Privacy"); this file tracks what is done and what is left.

## Done

- **Screenshots:** `store-assets/app-store-iphone-6.9/` (1320x2868) and `store-assets/app-store-iphone-6.3/` (1206x2622), both flattened (no alpha). Uploading the 6.9" set failed with "File dimensions are invalid", most likely because Connect asked for the 6.3" slot; use the 6.3" set there.
- **Support page:** `SUPPORT.md` -> `https://monisplit.com/support` (live in production since worker version `8b008ef3`).
- **Version:** `MARKETING_VERSION` is 1.0.0 on the app and the Share Extension targets (they had differed: ITMS-90473).
- **Reviewer sign-in:** production worker secrets `REVIEW_LOGIN_EMAIL` (`reviewdpapps@proton.me`) and `REVIEW_LOGIN_CODE` are set; that address always gets the fixed code (`worker/src/webauth/email.ts`, `reviewCode`). Verified on production: the code signs in on a fresh request. The code itself is not in the repo; it goes in Connect's App Review Password field. Rotate it after approval.
- **Decided in Connect:** categories Finance + Lifestyle; age rating 4+ (all content "None"; user-generated content, messaging, web access, ads: No; not Made for Kids); data collection Yes, six types, all linked, none for tracking (table in `PUBLISHING.md`). Header and search-results assets skipped (optional).
- **Copy:** subtitle, promotional text, keywords, description and URLs in `PUBLISHING.md`. For the iOS description, drop the Android mentions and say "Face ID or Touch ID" for app lock.
- **Copyright:** `2026 <seller name>`. With an individual account Apple shows the legal name as seller regardless; `2026 MoniSplit` works in practice.

## Left

1. Rename the Connect version from 1.0 to **1.0.0** so the uploaded build matches.
2. Archive in Xcode and upload. The app icon on the Connect page only appears after the first build is processed.
3. Apple Developer portal: App ID `com.trekcents.app.ShareExtension` and App Group `group.com.trekcents.app` (`docs/SHARE_TO_MONISPLIT_TESTING.md`), needed to sign the archive.
4. TestFlight on a real iPhone, especially Share to MoniSplit (never run on a device) and app lock (does it fall back to the passcode? adjust the description).
5. Done 2026-11-02: demo group "Goa Trip" with expenses in the reviewer account.
6. Optional: replace `LICENSE` (it is Expo's MIT template naming 650 Industries); have Hindi/Telugu strings reviewed by native speakers.

## Review history

- 2026-11-02: first submission returned under Guideline 2.1 (Information Needed): Apple wants a device screen recording plus six answers in the Notes field. Draft answers: `docs/APP_REVIEW_NOTES.md` (paste as is). Demo group "Goa Trip" created by hand in the reviewer account (production seeding is blocked by design), so no invite link is needed.
