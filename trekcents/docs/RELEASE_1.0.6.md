# 1.0.6 release checklist (iOS build 16, Android versionCode 20)

Follows 1.0.5 (iOS build 15, Android vc19, #259). Android and iOS ship the same version, 1.0.6.

- Android: `dist/MoniSplit-1.0.6-vc20-2026-11-28.aab` (sha256 d9814d2b…8a02), built 2026-11-28 by `scripts/build-android.sh aab`.
- App changes since 1.0.5: category guessing only, #264 (dbd56ad) and #265 (dd05be2).
  Worker+web for #264 are already in prod (c915f079, 2026-11-28); the web never guesses categories.
- If 1.0.5 was never submitted, replace it with 1.0.6 and use the 1.0.5 notes (`docs/RELEASE_1.0.5.md`) with the
  lines below added.

## iOS steps

1. Archive from `main` at or after the 1.0.6 bump in Xcode: open `ios/MoniSplit.xcworkspace`, select **Any iOS Device
   (arm64)**, **Product > Archive**, then upload from the Organizer.
2. **App Store Connect** > iOS App > + Version > `1.0.6`, select build 16, paste the notes below, submit for review.

## Android steps

1. **Play Console** > Production > Create release > upload the vc20 AAB from `dist/` > paste the Play notes below.

## iOS: What's New in This Version (en)

```
What's new
• Smarter categories: MoniSplit now understands common spelling slips (brekfast, coffe, acomodation) and meal words in Hindi, Telugu, Tamil and Kannada (khana, nasta, bhojanam, saapadu, oota).
• New category: Functions & events, for weddings, mehendi, catering, decoration, housewarming and other family functions.
• Better picks for trips and homes: darshan tickets go to Pooja & temple, a meal at a hotel goes to Food, and maid, dhobi, society maintenance and driver bata land in the right place.
```

## Android: release notes (en-US, under Play's 500 characters)

```
What's new
• Smarter categories: understands spelling slips and meal words in Hindi, Telugu, Tamil and Kannada.
• New category: Functions & events, for weddings and family functions.
• Better picks for darshan tickets, hotel meals, maid, dhobi, society bills and driver bata.
```

Sources: #264 (typo tolerance, Indian-language food words, Functions & events, household and trip words), #265 (weak
words stay weak when misspelt). Hindi and Telugu notes: not written; the new category's hi/te label needs native
review first.

## Done

- [x] Android vc20 AAB built
- [x] Version bump PR merged (#266, 40748fe)
- [x] iOS build 16 archived and uploaded
- [x] iOS 1.0.6 submitted for review (2026-11-28)
- [x] Android vc20 uploaded to Play production, in review (2026-11-28)
- [ ] Approved and released
