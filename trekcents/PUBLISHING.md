# MoniSplit: run it, then publish it

MoniSplit is a React Native app (Android and iOS) with a web app, for sharing the costs of a trip, a home or any group. People create a group, invite others with a link, add expenses (typed, or shared from a bank/UPI message or screenshot), and see balances and a simple set of suggested payments that settles everyone.

**Where things stand:** the backend and web app are live at `https://monisplit.com`, and internal Android APKs are being tested. The app has not been submitted to either store. Before you publish, work through `docs/DEVICE_QA_CHECKLIST.md` on two phones. `BUILD_STATUS.md` records every build and deploy and lists open items.

## What you need

| Item | Cost | Used for |
|---|---|---|
| Node.js 24 or newer | free | the app, the web app and the Worker |
| Cloudflare account with the `monisplit.com` zone | free plan to start; R2 may need a payment method on file. Check the Workers, D1 and R2 limits before launch. | the API, web app, database (D1) and receipt storage (R2) |
| Resend account | free tier | web sign-in email codes |
| Firebase project (`google-services.json`) | free | Android push notifications (Firebase Cloud Messaging) only; iPhone pushes go straight to Apple (APNs key, see Secrets) |
| Android SDK + JDK 17 or newer | free | building Android release files locally |
| A Mac with Xcode | free | building and uploading the iOS app |
| Google Play developer account | one-time fee, currently $25 | publishing on Android |
| Apple Developer Program | about $99 per year | publishing on iOS |

Confirm the store fees on the sign-up pages, since they can change.

## 1. Backend (Cloudflare)

One Cloudflare Worker serves both the API and the web app. Its configuration is in `worker/wrangler.toml`.

| | Production | Staging |
|---|---|---|
| Address | `monisplit.com`, `www.monisplit.com` | `staging.monisplit.com` |
| Worker | `trekcents-api` | `trekcents-api-staging` |
| Database (D1) | `trekcents` | `trekcents-staging` |
| Receipt photos (R2) | `trekcents-receipts` | `trekcents-receipts-staging` |
| Daily cleanup | cron `17 3 * * *` (UTC) | same |

**Secrets** (set once per environment from `worker/` with `pnpm exec wrangler secret put <NAME>`, adding `--env staging` for staging): `JWT_SECRET`, `SESSION_SECRET`, `RECEIPT_SECRET`, `RESEND_API_KEY`, `FCM_SERVICE_ACCOUNT` (the Firebase service-account JSON, Android pushes), and for iPhone pushes `APNS_KEY_P8` (the contents of the APNs `.p8` key file), `APNS_KEY_ID` (its Key ID) and `APNS_TEAM_ID` (`LKBC2Y856Z`). Without the three APNs secrets, iPhones get no notifications and nothing else breaks. `JWT_SECRET_PREVIOUS` is only needed while rotating `JWT_SECRET`.

**Deploy** (from `trekcents/`, after `cd worker && pnpm exec wrangler login` once; needs [pnpm](https://pnpm.io/installation), version in `package.json` `packageManager`):

```
scripts/deploy.sh staging
scripts/deploy.sh production
```

The script runs the checks, builds the web app, applies D1 migrations, deploys and ends with a smoke test. It refuses to deploy from a dirty git tree.

**Deploy the Worker before shipping a new app build.** Older app builds keep working against a newer Worker, but a new app build may need Worker changes that are not live yet.

## 2. Run it on your phone (development)

The app uses native modules and an iOS Share Extension, so **Expo Go does not work**. Use a development build:

```
cd trekcents
pnpm install
pnpm exec expo run:android  # Android phone over USB, or an emulator
scripts/build-ios.sh simulator --install   # iOS Simulator
```

Development builds talk to a local `wrangler dev` unless you set `EXPO_PUBLIC_API_URL` (for example `https://staging.monisplit.com`). For a phone test against real servers, install a release APK with `scripts/build-android.sh apk --install --api-url https://staging.monisplit.com`.

Test with two phones (or a phone and the web app) using `docs/DEVICE_QA_CHECKLIST.md`. The checklist covers invites, approvals, repayments, account recovery, notifications, app lock, offline uploads, large text and screen readers.

## 3. Make it yours

Edit `app.json`:

- `name`: the name shown under the icon (MoniSplit).
- `ios.bundleIdentifier` and `android.package` are both `com.trekcents.app`. **Decide before the first store upload**, because after release this identifier is permanent. `docs/MONISPLIT_CUTOVER.md` §4 lists everything to change if you switch to something like `com.monisplit.app`. For iOS, `ios/` is maintained by hand, so the bundle IDs must also be changed in Xcode for both targets.
- `version` and `android.versionCode` are raised by `scripts/build-android.sh aab` on every bundle; `ios.buildNumber` is set by hand (see "Updating the app later").

The icon and Play Store graphics are in `assets/` and `store-assets/`. The iOS icon must be a square PNG with no transparency, which `assets/icon.png` already is.

## 4. Build on your computer

Everything is built locally. No Expo account or cloud build service is used.

### Android upload key (once)

Google Play signs the app that users download. You sign each upload with your own **upload key**. Make it once:

```
mkdir -p ~/keys
keytool -genkeypair -v -keystore ~/keys/monisplit-upload.jks -alias monisplit-upload \
  -keyalg RSA -keysize 2048 -validity 10000
```

`keytool` asks for a password and your name. Then add these four lines to `~/.gradle/gradle.properties` (outside the repo; create the file if needed). Use the full path, because `~` is not expanded:

```
MONISPLIT_UPLOAD_STORE_FILE=/Users/<you>/keys/monisplit-upload.jks
MONISPLIT_UPLOAD_STORE_PASSWORD=<password>
MONISPLIT_UPLOAD_KEY_ALIAS=monisplit-upload
MONISPLIT_UPLOAD_KEY_PASSWORD=<password>
```

Back up the `.jks` file and its password somewhere safe, such as a password manager. Never commit them (`*.jks` is git-ignored). If you lose the upload key, Play can reset it, but only through a support request that takes a few days. When you create the app in Play Console, accept **Play App Signing** (the default).

### Android builds

```
scripts/build-android.sh aab              # Play Store bundle: android/app/build/outputs/bundle/release/app-release.aab
scripts/build-android.sh apk --install    # installable APK for testers, installed on the connected phone
```

`--api-url https://staging.monisplit.com` builds against staging. The `aab` build refuses to run without the upload key. The `apk` build falls back to the debug key, with a warning.

### iOS build

Open `ios/MoniSplit.xcworkspace` in Xcode, sign in with your Apple Developer account (Settings > Accounts), and turn on **Automatically manage signing** for both the `MoniSplit` and `MoniSplitShareExtension` targets. Then choose **Product > Archive**. `scripts/build-ios.sh device` checks that the release build compiles. The Share Extension needs its own App ID and an App Group shared with the app. `docs/SHARE_TO_MONISPLIT_TESTING.md` lists the portal steps.

## 5. Publish on Google Play

1. Create a Play Console account (play.google.com/console) and complete identity verification.
2. Create app > name, default language, App, Free.
3. Upload `app-release.aab` (from step 4) under Testing > Internal testing. Later versions are uploaded the same way.
4. Fill in the store listing (copy below), upload `store-assets/play-icon-512.png`, `store-assets/play-feature-graphic-1024x500.png` and 2 to 8 phone screenshots taken from your own phone.
5. Complete App content:
   - privacy policy URL
   - Data safety (answers below)
   - account deletion URL (see "Privacy policy")
   - content rating questionnaire
   - target audience (18 and over is simplest)
   - ads (none)
   - Financial features: MoniSplit records shared costs and repayments, and does not move, hold or lend money. Answer accordingly.
6. **Production access for new personal accounts.** Google requires accounts created after 13 November 2023 to run a closed test first. At least 12 testers must stay opted in for 14 days in a row, then you apply for production access. Ask friends and family to join through the opt-in link, and start this early because it is the slowest step.
7. After approval, create a Production release with the same `.aab` and submit it for review.

**Status:** done. MoniSplit is on the Play production track since 2026-11-15, with 1.0.1 (versionCode 14). New Android builds go straight to a Production release.

Source: [Google Play testing requirements for new personal accounts](https://support.google.com/googleplay/android-developer/answer/14151465).

## 6. Publish on the App Store

1. Enroll in the Apple Developer Program at developer.apple.com/programs (individual or organization). Approval can take from a few hours to a couple of days.
2. In App Store Connect > Apps > New app: platform iOS, name, language, bundle ID (`com.trekcents.app`, or the one you chose), SKU (any text, such as `monisplit1`).
3. Upload the build: in Xcode's Organizer (Window > Organizer), select the archive from step 4 and click **Distribute App > App Store Connect**.
4. Wait for the build to finish processing, then use TestFlight to try it on your own iPhone.
5. Fill in the version page: description, keywords, support URL (`https://monisplit.com/support`, built from `SUPPORT.md`), privacy policy URL, screenshots (App Store Connect shows the exact sizes it needs), category, age rating questionnaire, and App Privacy answers (below).
6. In **App Review Information** add notes for the reviewer, for example:
   > The app requires signing in with an email address; there is no password. Enter the demo email below, tap the button to send a code, then enter the fixed code given in the Password field. To see a group with data, open this invite link on the device and choose Join: https://monisplit.com/join/XXXX. Add an expense with "Add expense". To try sharing, share any text containing an amount (for example "Paid Rs 450 to Cafe Coffee") from Notes to MoniSplit. The camera and photo library are used only when attaching a bill photo.
   >
   In the sign-in fields: **User name** `reviewdpapps@proton.me`, **Password** the fixed code (6 digits).

   Before submitting:
   - Reviewer sign-in: set the two worker secrets so that address always gets one fixed code instead of a random one (`worker/src/webauth/email.ts`, `reviewCode`): `cd worker && pnpm exec wrangler secret put REVIEW_LOGIN_EMAIL` (the address) and `... secret put REVIEW_LOGIN_CODE` (6 digits, not a guessable pattern like 123456). Normal limits still apply: the code works once per request, for 10 minutes, and 15 wrong guesses in a day lock the address until the next day. Test it on a fresh install. Keep only demo data in that account, and after approval change the code or delete both secrets.
   - Create a demo group with a few expenses and put a real invite link in. Invite links expire, so make one shortly before submitting and send a new one if the review is delayed.
   - The old "Try a sample trip locally" button is gone; new installs are not offered a sample trip, so do not mention one.
   - Rebuild the Android AAB and the iOS archive from the current `main`, so the reviewed binary has email sign-in and iOS text recognition.
7. Add the build to the version and **Submit for Review**. Reviews usually take a day or two.

## Store listing copy

- **Name:** MoniSplit
- **iOS subtitle (30 characters):** Scan bills, split UPI payments
- **iOS promotional text (170 characters, editable without review):** Snap a bill and tick what you shared, or share a bank or UPI message. MoniSplit fills in the expense, splits it item by item, and your group sees who owes whom.
- **Play short description (80 characters):** Scan a bill or share a UPI message. Split item by item and see who owes whom.
- **iOS keywords (100 characters, no spaces; don't repeat subtitle words):** expense,trip,travel,roommate,flat,friends,settle,owe,tracker,group,receipt,hisab,kharcha,share
- **iOS URLs:** support `https://monisplit.com/support`, marketing `https://monisplit.com`, privacy `https://monisplit.com/privacy`.
- **Category:** Finance (secondary: Lifestyle)
- **Long description:**

> Stop entering expenses. Just share them. MoniSplit keeps track of shared costs for trips, shared homes and any group: scan a bill, or share a bank or UPI message or screenshot, MoniSplit prepares the expense for you to review, and everyone gets a clear record of who owes whom.
>
> - Invite people with a link. They see the group name and who invited them before joining. You can also add people by name who have no account; they can claim their name later.
> - Add an expense in seconds: amount, what it was for, who paid, and who shared it: equally, by exact amounts, percentages or shares, with several payers if needed. Categories are suggested from what you type.
> - Share a bank or UPI message, or a screenshot of one, to MoniSplit on Android or iPhone. It fills in the amount, description and date for you, with text recognition on your phone. Nothing is uploaded for this. Text recognition reads English letters; Hindi and Telugu script can't be read yet.
> - Scan a bill: take or pick a photo of a restaurant or shop bill. MoniSplit reads the total and the items on your phone, you tick the items being shared, and it splits them item by item with tax and tip shared fairly. Check what it reads, because photos are not always read right.
> - See each person's balance and clear suggested payments to settle up. Record repayments when you pay each other.
> - Charts show total spending, spending by day, by category and by person.
> - Every change is kept in the history, and deleted expenses can be restored. Group owners can require approval before an expense is edited or deleted.
> - Works offline: changes are saved on your phone and upload when you are back online.
> - Export a group's expenses as a CSV file.
> - Optional app lock with your fingerprint, face or screen lock.
> - English, Hindi and Telugu, light and dark themes, adjustable text size. Indian rupee amounts use lakh and crore grouping.
> - Also on iPhone (App Store) and on the web at monisplit.com. Your groups stay in sync across Android, iPhone and the web.
>
> Sign in with your email address and a one-time code. MoniSplit never moves money; it only keeps the record.

Every feature flag in `src/config/features.ts` is on by default (since #49), so unequal splits, several payers, itemized receipts, recurring expenses, settlement requests and Splitwise import (web) are in production builds; the 1.0 hold (decision F5) no longer applies. Check every line against the build you submit, since store reviewers test what the description claims.

## Privacy policy

`PRIVACY_POLICY.md` describes the current app: Cloudflare storage, Resend email codes, Google sign-in and Firebase Cloud Messaging on the web and Android, Share to MoniSplit, account deletion and data retention. Before publishing:

1. Review it and update the date at the top.
2. It is published at **`https://monisplit.com/privacy`** (staging: `https://staging.monisplit.com/privacy`). The web build turns `PRIVACY_POLICY.md` into that page (`web/build/privacyPage.ts`), so edit only the markdown and deploy. Paste that address into both stores.
3. Google Play also asks for an **account deletion URL**: a page that explains how to delete an account and its data without installing the app. The "Keeping and deleting data" section of the hosted policy covers it. It explains in-app deletion (Settings > Delete my account), web deletion, and email requests to support@monisplit.com.

## Data safety and App Privacy answers

These answers describe the phone apps. They follow `PRIVACY_POLICY.md`, so re-check them whenever the policy changes. Data processed only on the phone (shared messages and screenshots, text recognition, app lock) is not collected and is not declared.

**Google Play Data safety**

| Data type | Collected | Why | Optional? |
|---|---|---|---|
| Financial info > Other financial info (expense amounts, balances, repayments) | Yes | App functionality | No |
| Personal info > Email address (sign-in and account) | Yes | App functionality, Account management | No |
| Personal info > Name (names of people in a group, as typed by users) | Yes | App functionality | No |
| Photos and videos > Photos (bill photos) | Yes | App functionality | Yes |
| App activity > Other user-generated content (descriptions, categories, history) | Yes | App functionality | No |
| Device or other IDs (the app's random account identifier; Android notification token) | Yes | App functionality, Account management | No |

- **Shared with third parties:** No. Cloudflare, Resend and Google act as service providers, which Play does not count as sharing.
- **Encrypted in transit:** Yes.
- **Users can request deletion:** Yes. Deletion is available in the app and on the web, and by email for a whole group. Deleting an account anonymizes the person's name in every group; the expenses stay so other members' totals remain correct (see "Deleting your account" in the policy).
- No data is used for advertising, analytics or tracking, and none is sold.

**Apple App Privacy**

| Data type | Linked to the user | Purpose |
|---|---|---|
| Financial Info > Other Financial Info | Yes | App Functionality |
| Contact Info > Email Address (sign-in and account) | Yes | App Functionality |
| Contact Info > Name (names typed for group members) | Yes | App Functionality |
| User Content > Photos or Videos (bill photos) | Yes | App Functionality |
| User Content > Other User Content | Yes | App Functionality |
| Identifiers > User ID (random account identifier) | Yes | App Functionality |
| Identifiers > Device ID (the notification token, only if the person allows notifications) | Yes | App Functionality |

- **Used for tracking:** No.
- Mark the data as linked, because it is tied to an account that a person can link to their web sign-in.
- The iPhone app registers its Apple notification token with the Worker so group activity reaches the phone. The token is deleted when the person signs out, when Apple reports the app uninstalled, or after 90 days unused.

## Known limits (worth knowing before launch)

- There is no in-app way to delete a whole group for everyone. Owners can ask by email, and you delete the group data from D1/R2 by hand.
- Text recognition in shared screenshots runs on the phone on both platforms (Apple Vision on iPhone, ML Kit on Android).
- The mobile app requires email sign-in. Accounts from older versions that had no email are asked to add one and keep their groups. Until an old account has an email, it can only be recovered with a single-use code from a phone that is still signed in; if that phone is lost first, its groups can only be recovered by being invited again.
- Changes that have not uploaded yet are lost if the app is reset or recovered onto another account.
- Hindi and Telugu translations are awaiting review by a native speaker.
- Open items in `BUILD_STATUS.md`: the Google sign-in start cap (600 per hour overall) can be exhausted and block everyone's sign-ins, there are no per-account limits on changes, and the `NativeDatabase.prepareAsync` error after an APK upgrade is still unexplained.

## Updating the app later

Each store upload needs a higher build number than the last one. Before each release:

- Android: `scripts/build-android.sh aab` raises `android.versionCode` by 1 and the patch of `version` by 1 (1.0.3 → 1.0.4) in `app.json` before every bundle, then copies them into the build. Commit that `app.json` change to `main` straight away, or the next AAB reuses the same numbers. Because every AAB has a new `version`, setting `MIN_APP_VERSION` on the Worker to the newest version forces older builds to update.
- iOS: raise the build number (`CURRENT_PROJECT_VERSION`) on the `MoniSplit` and `MoniSplitShareExtension` targets in Xcode. `ios/` is hand-maintained, so `app.json` does not reach it. Keep `ios.buildNumber` in `app.json` in step as a record.
- For a user-visible new version, also change `version` in `app.json` (Android) and the Marketing Version in Xcode (iOS).

Deploy the Worker first (`scripts/deploy.sh production`), then build the apps as in step 4. Before uploading them (steps 5 and 6), run `docs/DEVICE_QA_CHECKLIST.md` on those exact builds and record the run under "Release runs" there (at least section 7). Do not upload a build without a recorded run. Record the build in `BUILD_STATUS.md`.

## If something goes wrong

- **The app shows no cloud features in a release build:** the build was made without an API address. Use `scripts/build-android.sh` or `scripts/build-ios.sh`, which default to `https://monisplit.com`.
- **Deploy stops at the checks or migrations:** read the first error in the `scripts/deploy.sh` output. Nothing after a failed step runs, so the live Worker is unchanged.
- **Web email codes do not arrive:** check `RESEND_API_KEY` and that the sending domain in `EMAIL_FROM` is verified in Resend.
- **No Android notifications:** check `FCM_SERVICE_ACCOUNT` on the Worker, that `google-services.json` belongs to the same Firebase project, and the phone's notification permission (Settings > Notifications in the app opens the device settings).
- **No iPhone notifications:** check the three `APNS_*` secrets on the Worker (a `push-apns-unconfigured` log means they are missing; `push-auth-failed` with provider `apns` means the key, Key ID or Team ID is wrong), that the App ID has the Push Notifications capability, and the phone's notification permission. The Simulator cannot receive remote notifications; use a real iPhone.
- **An invite link opens the browser instead of the app:** the app is not installed, or the link was opened inside an app that blocks app links. The page shows the link to paste into MoniSplit's Join screen.
- **Camera does not open:** allow camera access in the phone's Settings for MoniSplit. The app offers an "Open Settings" button when permission is denied.
