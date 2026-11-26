# iOS 1.0.4 (build 14) release checklist

First iOS update after 1.0 (1.0.0 build 13, approved and released 2026-11-25,
https://apps.apple.com/app/monisplit/id6826449871). Version bump: #255 (596b0db). Version matches Android 1.0.4.

Build 13 is assumed to be built from 5996234 (#209, 2026-11-14); the notes below cover app changes since then.

## Steps

1. Archive from `main` at or after 596b0db in Xcode: open `ios/MoniSplit.xcworkspace`, select **Any iOS Device
   (arm64)**, **Product > Archive**, then upload from the Organizer. This is the only way to make an uploadable
   build. `scripts/build-ios.sh` has no archive mode: it builds a `.app` for the Simulator (default) or a device
   (`device`), so use it only as an optional build check before archiving.
2. **App Store Connect** > iOS App > + Version > `1.0.4`, select build 14, paste the notes below.
3. Check App Privacy labels still match `PRIVACY_POLICY.md` (see `docs/RELEASE_1.0.2_CHECKLIST.md` step 3).
4. Store listing (scan bill as a hero feature, copy in `PUBLISHING.md` > Store listing copy): on the 1.0.4 version page
   set the new **subtitle** "Scan bills, split UPI payments" (the subtitle only changes with a version submission),
   **promotional text** and the scan line of the **description**.
5. Submit for review.
6. Play Console (any time, no build needed): Main store listing > short description and full description from `PUBLISHING.md`.

## What's New in This Version (en, ~560 of 4000 characters)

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
#244 (edit conflict), #213-#215 (error and leave/remove/ownership messages), #222 (hi/te fixes).

Hindi and Telugu notes: not written; they need native review like the app strings. Without them the App Store shows English.

## Done

- [x] Version bump merged (#255, 596b0db)
- [ ] Build 14 archived and uploaded
- [ ] 1.0.4 submitted
- [ ] Approved and released
