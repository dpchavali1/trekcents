# Store assets

Screenshots are real captures of the staging build with the demo groups "Goa Trip" and "Flat 4B" (`npm run seed:test-group -- --marketing --invite-hours 72`). Amounts, names and totals agree between screens. Only 1.0 features are shown (no unequal splits, itemizing, recurring, settlement requests or Splitwise import).

| Folder | Store slot | Size | Count |
|---|---|---|---|
| `app-store-iphone-6.9/` | App Store Connect > iPhone 6.9" Display (also scales to the smaller iPhone sizes) | 1320 x 2868 | 10 (the maximum) |
| `app-store-iphone-6.3/` | App Store Connect > iPhone 6.3" Display. Use this if Connect shows a 6.3" slot (newer Connect versions require it; 1320 x 2868 there fails with "File dimensions are invalid"). Resized from the 6.9" set | 1206 x 2622 | 10 |
| `play-phone/` | Play Console > Phone screenshots | 1080 x 2160 (2:1, the Play limit) | 8 (the maximum) |
| `extras-ios/`, `extras-android/` | spare shots: expense detail, settings, appearance and language, dark and Hindi/Telugu Home | same | not for upload by default |
| `play-icon-512.png` | Play > App icon | 512 x 512 | 1 |
| `play-feature-graphic-1024x500.png` | Play > Feature graphic | 1024 x 500 | 1 |

`share-card.png` (1080 x 1350, English only) is a printable or postable MoniSplit card (QR + links) for social posts and posters. The app no longer ships it: Share MoniSplit sends the `monisplit.com/get` link, and the in-app Show QR screen draws its QR live. Its source is `src/share-card.svg` here; rebuild with `node scripts/make-share-card.mjs` (needs Brave/Chrome and Pillow; it generates the QR with `toqr` and re-decodes the PNG with `zxing-wasm` to prove it scans). Change the links in the SVG and `GET_APP_URL` together.

The App Store icon is `assets/icon.png` (1024 x 1024, no transparency); Xcode uploads it with the build. The iPhone screenshots are flattened (no alpha channel), as App Store Connect expects; flatten any retaken ones the same way.
There is no iPad set because `supportsTablet` is false; Play tablet screenshots are optional.

## Order (first three show in search results)
1. Home: all your groups and what you owe
2. Group overview: who pays whom
3. All expenses
4. Where the money went
5. Add an expense
6. Capture: bank/UPI message or bill scan
7. Privacy and security (iPhone) / dark mode (Play)
8. Help (iPhone) / Hindi (Play)
9-10. iPhone only: dark mode, Hindi

## Retaking
Both builds point at staging. Rebuild with `scripts/build-ios.sh simulator --api-url https://staging.monisplit.com --install` and `scripts/build-android.sh apk --api-url https://staging.monisplit.com --install`, run the seed, join the groups with the invite links it prints, then use `xcrun simctl io booted screenshot` and `adb exec-out screencap -p`. For Play, set `adb shell wm size 1080x2160` first (the phone is 1080x2340, taller than 2:1) and `adb shell wm size reset` afterwards. On the simulator, `xcrun simctl status_bar booted override --time 9:41 ...` gives a clean status bar.

The Android shots keep the phone's real clock and status icons (Samsung ignores system UI demo mode).

Notes from the 2026-11-14 Play retake (1.0.1, light mode + one dark shot):
- With pnpm the seed command is `pnpm run seed:test-group --marketing --invite-hours 72` (no `--`; the script rejects it). Join each group with "Join" > paste the code; the script approves the claim while it waits.
- Staging has no reviewer login, so sign-in needs a real emailed code. If the staging account already has older demo or QA groups, archive them so Home shows only Goa Trip and Flat 4B.
- Check `adb shell cmd uimode night` before shooting: the app follows the system theme. Shot 7 is the same group screen with `night yes`; shot 8 uses Settings > Language > हिन्दी.
- The status bar is see-through, so a scrolled screen shows content under the clock. Shots 3 and 4 get the top 112 px (the status bar frame) copied from the Home shot.
- The tip card on Home is dismissed for shot 1. Shot 6 is Home > Add expense with Goa Trip picked.
