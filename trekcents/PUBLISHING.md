# MoniSplit: run it, then publish it

MoniSplit is an Expo (React Native) app for Android and iOS. Groups of friends create a group, share an 8-character code, add expenses (with an optional bill photo from the camera or gallery), and see live charts and who owes whom.

The Expo source supports both platforms and the automated money/settlement tests pass, but no signed Android or iOS app binary has been built yet. This project has **not** been tested on real phones or submitted to either store, so do step 2 before publishing.

## What you need

| Item | Cost | Used for |
|---|---|---|
| Node.js 24 or newer | free | running the app on your computer (Firebase's packages ask for it) |
| Android SDK + JDK 17 or newer | free | building Android release files locally |
| A Mac with Xcode | free | building and uploading the iOS app |
| Firebase project (Spark plan) | free | the shared database that keeps phones in sync |
| Google Play developer account | one-time fee, currently $25 | publishing on Android |
| Apple Developer Program | about $99 per year | publishing on iOS |

Confirm the two store fees on the sign-up pages, since they can change.

## 1. Confirm Firebase setup (client config already added)

1. Open [Firebase console](https://console.firebase.google.com/project/trekcents/overview) and check that your project is **trekcents**.
2. The Firebase Web SDK values you provided are **already saved** in `src/firebaseConfig.js`; do not paste them again.
3. In **Build > Firestore Database**, create or verify the **(default)** Firestore database in **`asia-south1` (Mumbai)**, using **production mode**. Database regions cannot be changed after creation.
4. Under **Firestore Database > Rules**, replace the draft rules with the *full contents* of `firestore.rules` from this folder and click **Publish**.
5. Perform the two-phone test in section 2 to verify a live connection. Client config alone does not prove Firestore is ready.

Bill photos are stored inside Firestore (shrunk to roughly 100 to 250 KB each), so you do not need Firebase Storage or a paid plan.

**How access works.** There are no accounts. A group is found only by its secret 8-character code, and the rules do not let anyone list all groups. Anyone who has the code can read and add to that group, so share it only with the people in the trip. If you later want stronger protection, turn on Firebase App Check and Authentication.

## 2. Run it on your phone

```
cd trekcents
npm install
npx expo start
```

Install **Expo Go** on two phones, scan the QR code, and test this:

1. New group "Test trip" with three names, tap Create group.
2. Add an expense with a bill photo (camera and gallery both).
3. Share the code to the second phone and join. Add an expense there and watch it appear on the first phone.
4. Open Insights and check the charts and Settle up.
5. Tap an expense in the Expenses tab, open its bill, edit it, delete it.

## 3. Make it yours

Edit `app.json`:

- `name`: the name shown under the icon (MoniSplit).
- `ios.bundleIdentifier` and `android.package` are both set to `com.trekcents.app`, the selected production identifier. Confirm it is available to register in Google Play and Apple Developer before publishing. Once your app is published, treat this identifier as permanent.
- `version`: 1.0.0. Build numbers are set by hand: `android.versionCode` and `ios.buildNumber` (see "Updating the app later").

The icon and Play Store graphics are in `assets/` and `store-assets/`. The Play feature graphic has been updated for MoniSplit; the original multicolour spending-wheel symbol is retained. The iOS icon must be a square PNG with no transparency, which `assets/icon.png` already is.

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

Open `ios/MoniSplit.xcworkspace` in Xcode, sign in with your Apple Developer account (Settings > Accounts), and turn on **Automatically manage signing** for both the `MoniSplit` and `MoniSplitShareExtension` targets. Then choose **Product > Archive**. `scripts/build-ios.sh device` checks that the release build compiles.

## 5. Publish on Google Play

1. Create a Play Console account (play.google.com/console) and complete identity verification.
2. Create app > name, default language, App, Free.
3. Upload `app-release.aab` (from step 4) under Testing > Internal testing. Later versions are uploaded the same way.
4. Fill in the store listing (copy below), upload `store-assets/play-icon-512.png`, `store-assets/play-feature-graphic-1024x500.png` and 2 to 8 phone screenshots taken from your own phone.
5. Complete App content: privacy policy URL, Data safety (answers below), content rating questionnaire, target audience (18 and over is simplest), ads (none).
6. **Production access for new personal accounts.** Google requires accounts created after 13 November 2023 to run a closed test first. At least 12 testers must stay opted in for 14 days in a row, then you apply for production access. Ask friends and family to join through the opt-in link, and start this early because it is the slowest step.
7. After approval, create a Production release with the same `.aab` and submit it for review.

Source: [Google Play testing requirements for new personal accounts](https://support.google.com/googleplay/android-developer/answer/14151465).

## 6. Publish on the App Store

1. Enroll in the Apple Developer Program at developer.apple.com/programs (individual or organization). Approval can take from a few hours to a couple of days.
2. In App Store Connect > Apps > New app: platform iOS, name, language, bundle ID (the one in `app.json`), SKU (any text, such as `trekcents1`).
3. Upload the build: in Xcode's Organizer (Window > Organizer), select the archive from step 4 and click **Distribute App > App Store Connect**.
4. Wait for the build to finish processing, then use TestFlight to try it on your own iPhone.
5. Fill in the version page: description, keywords, support URL, privacy policy URL, screenshots (App Store Connect shows the exact sizes it needs), category, age rating questionnaire, and App Privacy answers (below).
6. In **App Review Information** add notes for the reviewer, for example:
   > No sign-in is needed. Tap "New group", enter a name and two people, then tap Create group. Add an expense from the Add tab. The camera is only used if you choose "Take bill photo". A demo group you can join with "Join with code": XXXX-XXXX.

   Create a demo group first and put its real code in.
7. Add the build to the version and **Submit for Review**. Reviews usually take a day or two.

## Store listing copy

- **Name:** MoniSplit
- **iOS subtitle (30 characters):** Split trip costs, settle up
- **Play short description (80 characters):** Track shared trip expenses, see live charts and settle up fairly.
- **iOS keywords (100 characters):** expense,split,trip,group,bill,budget,travel,share,settle,friends,money
- **Category:** Finance (secondary: Travel)
- **Long description:**

> MoniSplit keeps everyone's spending in one place on trips, weekends away, shared flats and group outings.
>
> Create a group, share its code, and everyone sees the same live list.
>
> - Add an expense in seconds: amount, what it was for, who paid. The date is optional.
> - Expenses are sorted into categories automatically from what you type: food, travel, stay, temple and pooja, shopping, medical.
> - Photograph a bill with your camera or pick one from your gallery and attach it to the expense.
> - Live charts show where the money went, who paid how much, and spending by day.
> - Settle up shows exactly who owes whom, with the fewest payments. Share the summary to your group chat.
> - Rupee amounts use lakh and crore grouping. Also supports dollars, euros and pounds.
>
> No sign-up needed.

## Privacy policy

`PRIVACY_POLICY.md` is a template. Fill in your name and email, then host it at a public web address (a GitHub Pages page, a Google Sites page or a public Notion page all work) and paste that address into both stores. Both require it.

## Data safety and App Privacy answers

These are my best reading of what the app does. Answer according to the final app, and read each store's questions yourself.

What the app collects: group name, member names, expense amounts and descriptions, and optional bill photos. It has no accounts, no ads, no analytics, no tracking and no location access. Data travels over an encrypted connection to Google's Firebase and is shown only to people who have the group code.

- **Google Play Data safety:** declare Photos (optional), Other financial info, and Other user-generated content as collected. Purpose: app functionality. Data is encrypted in transit. Users can ask for deletion by email (put the address in your privacy policy). No data is sold.
- **Apple App Privacy:** Photos or Videos, Other Financial Info, and Other User Content, all "Data Not Linked to You", purpose "App Functionality", not used for tracking.

## Known limits (worth knowing before launch)

- Saving needs an internet connection. If the phone is offline, a save waits only while the app stays open.
- Costs are always split equally between everyone in the group.
- There is no in-app way to delete a whole group yet. People can remove it from their own phone (long press), and you can delete group data in the Firebase console.
- The group code is the only key to a group.
- Bill photos are not read automatically, so the amount still needs typing. Reading the amount from the photo needs an on-device text-recognition module, which means switching from Expo Go to a development build. It is a good version 1.1.

## Updating the app later

Each store upload needs a higher build number than the last one. Before each release:

- Android: raise `android.versionCode` in `app.json` (1, 2, 3, …). `scripts/build-android.sh` copies it into the build.
- iOS: raise the build number (`CURRENT_PROJECT_VERSION`) on the `MoniSplit` and `MoniSplitShareExtension` targets in Xcode. `ios/` is hand-maintained, so `app.json` does not reach it. Keep `ios.buildNumber` in `app.json` in step as a record.
- For a user-visible new version, also change `version` in `app.json` (Android) and the Marketing Version in Xcode (iOS).

Then build and upload again as in steps 4 to 6.

## If something goes wrong

- **"Firebase is not set up yet" banner:** Verify `src/firebaseConfig.js` contains the correct project values and restart the Metro server.
- **"Could not create the group":** check the phone's internet, that Firestore exists, and that the rules from step 1.5 are published.
- **Expenses fail to save with a permissions error:** the published rules are missing or have been edited. Re-paste `firestore.rules`.
- **Camera does not open on Android or iOS:** allow camera access in the phone's Settings for the app. The app offers an "Open Settings" button when permission is denied.

## V2 backend (in development, not live)

V2 groups use Firebase Auth (anonymous), Cloud Functions and Cloud Storage. None of it is deployed yet. Each environment is selected explicitly; `.firebaserc` defaults to `demo-trekcents`, which only exists in the emulator, so a bare `firebase deploy` reaches no real project.

| Env | Firebase project | Region | Status |
|---|---|---|---|
| emulator | `demo-trekcents` | local | used by tests and dev builds (`EXPO_PUBLIC_FIREBASE_ENV=emulator`, the default in dev) |
| staging | `trekcents-staging` | `asia-south1` (Functions) | **not created yet**, owner action |
| production | `trekcents` | Firestore `asia-south1`, Functions `asia-south1` | V1 live; V2 deploy needs owner approval (Blaze, budget alerts) |

**Run the emulator tests** (from `trekcents/`; needs Node 24 and JDK 21+):

```bash
npm ci && npm ci --prefix functions
npm run test:emulator
```

The Firestore emulator uses port 8181, Auth 9099, Storage 9199, Functions 5001. On a physical phone set `EXPO_PUBLIC_FIREBASE_EMULATOR_HOST` to your computer's LAN IP (Android emulator: `10.0.2.2`).

**Staging setup (owner):** create project `trekcents-staging` in the Firebase console, enable Anonymous sign-in, create Firestore in `asia-south1`, add a Web app, then send me its config so it goes into `STAGING_CONFIG` in `src/data/cloud.ts`. Deploy to staging only with an explicit project: `npx firebase deploy -P staging --only firestore:rules`. Storage and Functions need the Blaze plan, so `--only storage,functions` waits for your billing approval.

**Production rules:** `firestore.rules` keeps the V1 block unchanged and adds V2 rules that deny everything except authorized V2 reads. Publishing it to production is safe for V1 phones, but is still done only with your go-ahead: `npx firebase deploy -P production --only firestore:rules`.
