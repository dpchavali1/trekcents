# 1.0.5 release checklist (iOS build 15, Android versionCode 19)

First iOS update after 1.0 (1.0.0 build 13, approved and released 2026-11-25,
https://apps.apple.com/app/monisplit/id6826449871). Android and iOS ship the same version, 1.0.5.

- iOS 1.0.4 build 14 (#255) was never archived; it is replaced by 1.0.5 build 15.
- Android 1.0.4 vc18 (#251) was never uploaded; it is replaced by 1.0.5 vc19
  (`dist/MoniSplit-1.0.5-vc19-2026-11-25.aab`, sha256 2677faeb…5c09, built 2026-11-25 by `scripts/build-android.sh aab`).
- Both carry the scan-bill highlights (#257, 9aba079): Highlights tile, What's new card (`2026-11-scan-bill`), Help.

iOS build 13 is assumed to be built from 5996234 (#209, 2026-11-14); the notes below cover app changes since then.

## iOS steps

1. Archive from `main` at or after the 1.0.5 bump in Xcode: open `ios/MoniSplit.xcworkspace`, select **Any iOS Device
   (arm64)**, **Product > Archive**, then upload from the Organizer. This is the only way to make an uploadable
   build. `scripts/build-ios.sh` has no archive mode: it builds a `.app` for the Simulator (default) or a device
   (`device`), so use it only as an optional build check before archiving.
2. **App Store Connect** > iOS App > + Version > `1.0.5`, select build 15, paste the notes below.
3. Check App Privacy labels still match `PRIVACY_POLICY.md` (see `docs/RELEASE_1.0.2_CHECKLIST.md` step 3).
4. Store listing (scan bill as a hero feature, copy in `PUBLISHING.md` > Store listing copy): on the 1.0.5 version page
   set the new **subtitle** "Scan bills, split UPI payments" (the subtitle only changes with a version submission),
   **promotional text** and the scan line of the **description**.
5. Submit for review.

## Android steps

1. **Play Console** > Production > Create release > upload the vc19 AAB from `dist/` > paste the Play notes below.
2. Main store listing (any time, no build needed): short description and full description from `PUBLISHING.md`.

## iOS: What's New in This Version (en, ~560 of 4000 characters)

```
What's new
• Scan a bill, tick the items you're sharing, and split it item by item.
• Groups can have a description, so everyone knows what the group is for.
• Group reports show recorded payments, so each person's total adds up.
• Shared bank and UPI messages get cleaner titles, using who you paid.
• If someone else changes an expense while you're editing it, your save no longer overwrites their change.
• Clearer messages: when something can't be done, MoniSplit says why and what to do next. Leaving a group, removing someone or handing over ownership now explain what happens.
• Hindi and Telugu wording improvements.
```

Sources: #249 (scan items), #216/#217 (group description), #243 (report payments), #242 (paste titles),
#244 (edit conflict), #213-#215 (error and leave/remove/ownership messages), #222 (hi/te fixes), #257 (highlights).

## Android: release notes (en-US, under Play's 500 characters)

```
What's new
• Scan a bill, tick the items you're sharing, and split it item by item, with tax and tip shared fairly.
• Group reports show recorded payments, so each person's total adds up.
• Shared bank and UPI messages get cleaner titles.
• Your edit no longer overwrites a change someone else made at the same time.
• Clearer help and messages.
```

Hindi and Telugu notes: not written; they need native review like the app strings. Without them the stores show English.

## Done

- [x] Android vc19 AAB built
- [ ] Version bump PR merged
- [ ] iOS build 15 archived and uploaded
- [ ] iOS 1.0.5 submitted, store listing updated
- [ ] Android vc19 uploaded to Play, listing updated
- [ ] Approved and released
