# TrekCents — Firebase connected in source, build still pending

## Already set in this ZIP

- `src/firebaseConfig.js` contains the Web SDK configuration you supplied for Firebase project **`trekcents`**.
- Expo app name: **TrekCents**.
- Android application ID and iOS bundle identifier: **`com.trekcents.app`**.
- `eas.json` preview Android build profile produces a directly-installable **APK**.

## What still requires your account

1. Visit https://console.firebase.google.com/project/trekcents/firestore and confirm the `(default)` Cloud Firestore database has been created in **asia-south1 (Mumbai)**. If not, create it in **production mode**.
2. Open **Firestore Database > Rules**, paste the contents of **`firestore.rules`** and click **Publish**. The rules have not been deployed from this chat.
3. Sign up or sign in to https://expo.dev with an account you control.
4. On a computer with **Node.js 24.12+**, unzip this project, open a terminal inside `trekcents`, and run:

   ```bash
   npm ci
   npm test
   npx eas-cli@latest login
   npx eas-cli@latest build --platform android --profile preview
   ```

   If EAS asks to create/link a project or to generate an Android keystore, accept the prompts. Keep the signing credentials in your Expo account.
5. After the build **succeeds**, Expo gives you an APK download/install URL. Open it on your Android phone and install the APK. The phone may ask for permission to install apps from the browser or Files app.
6. Test creating a group, attaching a bill photo, joining from a second phone, and verifying the Insights tab and settlement amounts.

## Important limitations

- This is **not** an APK; it is the configured application source.
- A live Firebase connection, actual Firestore region, and deployed rule set have **not** been verified from this chat.
- No Expo authenticated build or real-phone test has yet succeeded.
- The app uses **no user authentication**. Anyone who knows a valid group code can access its expenses and bills. Do not use it for sensitive receipts until access control is improved.
- The API key in `firebaseConfig.js` is a Firebase client-side identifier, **not** a service-account secret. Do not share account passwords or private keys.
- This app is not yet published on Google Play or the App Store.

Read `PUBLISHING.md` for the full Android/iOS release workflow.
