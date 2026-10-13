# Share to MoniSplit — Test Status

Branch: `feature/share-to-monisplit`

## What this branch implements

- Android Share target using Expo SDK 57's `expo-sharing` receiving support.
- Narrow Android receive types: `text/plain`, `image/jpeg`, `image/png`.
- Incoming text is parsed locally; raw shared content is not sent to the Worker.
- Incoming images are sanitized through the existing receipt pipeline before they can become an expense receipt.
- User selects an existing owner/editor group.
- Viewer/revoked groups cannot be used for Add Expense.
- Review uses the existing MoniSplit expense composer and therefore the existing exact-money validation, participant/date rules, SQLite save, outbox/idempotency, and receipt upload flow.
- User must explicitly tap Add expense.
- Basic duplicate warning compares the candidate to recent group expenses.
- App lock remains outside the router and therefore gates the share review screen.
- Synthetic parser tests cover completed expenses, OTPs, reversals, failures, incoming credits, ambiguous dollar symbols, and duplicate detection.

## iOS status

iOS uses a real Apple-supported Share Extension (`MoniSplitShareExtension`, `com.apple.share-services`). Expo's experimental `expo-sharing` iOS receiver stays **disabled** (`ios.enabled: false`): it opens the containing app from the extension, which Apple does not support. Nothing in the iOS path opens the app from the extension or uses private APIs.

Flow: the extension (separate process, Swift) reads a tiny group snapshot from the App Group, the user picks a writable group and taps **Save to MoniSplit**, the extension writes one pending envelope and completes. The next time MoniSplit starts or returns to the foreground it validates the envelope, deletes it, and shows the SAME Share Review screen as Android (`ShareImportScreen`: same parser, duplicate check, review form, outbox save). Nothing is saved until the user taps Add expense.

### Architecture

- `plugins/withMoniSplitShareExtension.js` (Expo config plugin, CNG; nothing is edited after prebuild): adds the extension target, embeds it in the app, writes its Info.plist and entitlements, adds the App Group to the app entitlements, writes `MoniSplitAppGroup` into both Info.plists, and adds EAS `appExtensions` metadata. The extension links no pods, so the Podfile is unchanged.
- `plugins/share-extension/*.swift`: `ShareViewController` (reads the item from `NSExtensionItem`), `ShareView` (SwiftUI picker), `ShareStore` (snapshot read, validation, envelope write).
- `modules/monisplit-share` (local Expo module, iOS only): publishes/clears the snapshot, lists/deletes pending envelopes, copies the attachment into the app cache. The App Group id is read from Info.plist, not hardcoded.
- `src/share/envelope.ts`, `src/data/shareInbox.ts`: pure, unit-tested contract and policy. `src/data/shareBridge.ts` is `null` off iOS, so Android is unaffected.
- `src/features/sharing/ShareSnapshotSync.tsx` (publish), `ShareInboxGate.tsx` (scan on start/foreground), `useInboxShare.ts` (claim after unlock).

Identifiers (all derived from `ios.bundleIdentifier`, currently `com.trekcents.app`):

| Item | Value |
| --- | --- |
| App Group | `group.com.trekcents.app` |
| Extension App ID | `com.trekcents.app.ShareExtension` |
| Extension target / folder | `MoniSplitShareExtension` |

Deviation from the spec envelope: the extension does not parse. It stores the raw shared text (or a re-encoded JPEG) and the main app runs the same TypeScript parser as Android, so there is a single parser and no Swift copy to drift. The envelope is `{schemaVersion, candidateId, uid, targetGroupId, sourceKind, text | attachmentRelativePath, createdAt, expiresAt}`.

Limits: text 64,000 chars; image input 25 MB, decoded and re-encoded by ImageIO as JPEG max 2000 px with metadata dropped (accepts anything ImageIO decodes, including HEIC), output max 10 MB; one item per share; max 10 pending envelopes; envelope life 24 h (`expiresAt - createdAt` over 24 h is rejected as tampered); envelope file max 512 KB; files written atomically with `completeUntilFirstUserAuthentication` protection. Snapshot: soft age 24 h (extension warns), hard age 30 days (extension refuses to list groups), schema 1, uid-scoped.

Cleared: snapshot on account change/sign-out/no writable group; snapshot + all envelopes + imported-id ledger on "Reset"/"Delete all data" (`clearShareState`); envelope on import, expiry, wrong account, bad schema, tampering or duplicate id; app-cache image copy on leaving the review screen and on next scan.

### Apple Developer portal (manual, required before any device or TestFlight build)

1. Register App Group `group.com.trekcents.app`.
2. Enable the App Groups capability on App ID `com.trekcents.app` and add the group.
3. Register App ID `com.trekcents.app.ShareExtension` with App Groups enabled and the same group.
4. Regenerate provisioning profiles for both (EAS creates them on `eas build` once logged in with an Apple account that has these identifiers; `extra.eas.build.experimental.ios.appExtensions` is set by the plugin).
5. If the bundle id changes, everything above derives from it automatically; re-register in the portal.

### Verified without a device

- `CI=1 npx expo prebuild --platform ios --no-install`, `pod install`, then `xcodebuild -workspace MoniSplit.xcworkspace -scheme MoniSplit -configuration Debug -destination 'generic/platform=iOS Simulator' ARCHS=arm64 ONLY_ACTIVE_ARCH=YES CODE_SIGNING_ALLOWED=NO build` gave `** BUILD SUCCEEDED **`; the app contains `PlugIns/MoniSplitShareExtension.appex` with bundle id `com.trekcents.app.ShareExtension` and the expected activation rule. Unsigned, so entitlements are not embedded and the App Group container is not reachable on the simulator build.
- Jest: envelope/snapshot/inbox policy, review-screen integration with a fake bridge, and the config plugin (real prebuild into a temp dir; asserts target, embedding, dependency, plists, entitlements, build settings, idempotency).
- ML Kit is excluded from iOS autolinking in `package.json` (`expo.autolinking.ios.exclude`): `@infinitered/react-native-mlkit-text-recognition` does not compile with the Xcode 27 SDK (`'Text' is ambiguous`) and Android OCR uses ML Kit; iOS OCR uses Apple Vision (`recognizeText` in `modules/monisplit-share`, wired in `ocrNative.ts`), on-device and never uploaded. Not yet run on a device: see the iOS OCR checklist below.

### NOT verified (needs a physical iPhone, signed build, TestFlight)

The extension has never run. The share sheet entry, SwiftUI layout, App Group read/write, entitlements at runtime, file protection, ImageIO re-encode on real photos, and the main app's import on a real device are unproven. Manual checklist:

- [ ] Signed dev/TestFlight build installs; Settings shows no extra permission prompts (no Photos/Camera prompt from sharing).
- [ ] Open MoniSplit, create/join a writable group, background the app.
- [ ] Notes: select `INR 1,850.00 spent at UBER using card ending 1234.` > Share > **MoniSplit** appears (and does not appear for a PDF, contact or multiple photos).
- [ ] Extension shows the text preview and the group; with one writable group it is preselected, with several you must choose; viewer, revoked and archived groups are not listed.
- [ ] Works while the main app is not running (force-quit it first).
- [ ] Save shows "Saved", then dismisses. Open MoniSplit: Share Review opens with the text parsed; nothing is saved yet; Add expense saves through the normal outbox.
- [ ] Same share twice: duplicate warning. Cancel: no expense; envelope gone.
- [ ] Photos: share one screenshot (JPEG/PNG) and one HEIC photo: extension shows a thumbnail; main app offers "Attach shared image as receipt"; image is kept only after Add; no EXIF/location in the stored receipt.
- [ ] Safari: share a web page (URL): arrives as text hint; the URL is never opened or fetched. A `javascript:` or `file:` text is refused.
- [ ] 2+ items shared before opening the app: banner "2 shared items waiting", opened one at a time, never auto-added.
- [ ] App lock on: relaunch shows the lock; the shared item is not displayed or claimed until unlocked.
- [ ] Account change (Reset MoniSplit on this phone): extension then says to open MoniSplit; an old envelope never appears for the new account.
- [ ] Wait > 24 h or set the device clock forward: an old envelope is purged, not shown.
- [ ] Archive/leave a group, background MoniSplit, re-share: group no longer listed. Leave the app unopened > 24 h: extension shows the "may be out of date" hint; > 30 days: asks to open MoniSplit.
- [ ] VoiceOver and largest Dynamic Type through the extension sheet; Dark Mode.
- [ ] Share a very large text (> 64,000 chars) and a > 25 MB image: friendly refusal, no crash (extension memory limit is about 120 MB).
- [ ] Offline (airplane mode): the whole flow works up to Add, which queues.
- [ ] Confirm in Xcode > Device Logs / Console that no shared content is logged.

Known limits: the extension UI follows the device language for English, Hindi and Telugu (`plugins/share-extension/strings.js` -> `<lang>.lproj/Localizable.strings`; other languages fall back to English); no pending-count UI in the extension beyond a refusal at 10; the 24 h snapshot "stale" hint relies on the app having been opened.

## Android test build

This feature changes native intent filters, so Expo Go is not proof.

Build an internal/development Android binary after this branch passes CI.

Test at minimum:

1. Open MoniSplit once and ensure at least one writable group exists.
2. From a notes/text app, share:
   `INR 1,850.00 spent at UBER using card ending 1234.`
3. Pick **MoniSplit** in Android Sharesheet.
4. Confirm detected amount/merchant.
5. Select any writable group.
6. Review the normal expense fields.
7. Tap **Add expense**.
8. Verify it is saved locally and syncs through the normal outbox.
9. Share the same text again and verify the duplicate warning.
10. Share an image/screenshot and verify it is sanitized and attached only after approval.
11. Cancel a share and verify no expense is created.
12. Test while MoniSplit app lock is enabled.
13. Test offline Add and reconnect.
14. Test a viewer-only group; it must not be writable.

## Example safety fixtures

Should prefill:

`USD 42.18 charged at COSTCO.`

Should not be treated as a completed expense:

`OTP 123456 for purchase of INR 900.`

`Your transaction for INR 850 at SWIGGY was reversed.`

`You received INR 2,500 from Ravi.`

A bare `$42.18` defaults to USD with LOW confidence. The review screen shows "We assumed US dollars ($). Check the currency before adding." and Add stays disabled until the user taps "Currency is correct" or picks a currency.

Image OCR fixtures (Android, on-device): a Citi card transaction screenshot (`$31.44`, `ROYAL TEA ONE`, `Pending`, `Purchased on Oct 11, 2026`) should pre-fill 31.44, ROYAL TEA ONE and 2026-10-11 with the USD notice; a PhonePe receipt (`Paid to SPOTIFY`, `₹139`, `18 Sep 2026`) should pre-fill INR 139, SPOTIFY, 2026-09-18. Card last-4 and UTR numbers must not appear anywhere in the form. A "Declined"/"Failed" screen shows the failed-transaction notice. Verify on a device in airplane mode that OCR still works, that "Reading image…" appears briefly, and that an unreadable image falls back to the blank form with a notice.

## Release blockers still open

- Physical Android device evidence.
- iOS Share Extension physical-device and TestFlight evidence (implemented and simulator-compiled, never run; see the iOS checklist above), plus the Apple Developer portal registrations.
- Final privacy-policy rewrite (the repository policy predates the current Cloudflare architecture and still contains placeholders).
- Play Data Safety review against the final binary.
- Apple App Privacy answers and App Review notes (drafted below) confirmed against the signed TestFlight binary.
- Native-speaker review of the new Hindi/Telugu strings.

## Play Data Safety notes (draft, verify against the final binary)

- Shared text and images are processed on the device and are not transmitted for parsing, analytics or diagnostics. Diagnostics (`share_*` events) are fixed event names with platform, source kind, parser version, confidence bucket and failure code only; they currently go to the local log, not to a server.
- Data is transmitted only when the user taps Add expense. The resulting expense (amount, description, category, payer, date) and an optional sanitized receipt photo are sent to MoniSplit's backend through the existing sync path, so the existing "Financial info / Photos" declarations for expenses and receipts already cover them. Declare these as collected, encrypted in transit, and deletable per the existing deletion flow.
- On-device image OCR (Android only): `@infinitered/react-native-mlkit-text-recognition` wraps Google ML Kit text recognition with the Latin model bundled in the APK (`com.google.mlkit:text-recognition`, not the Play-services download model), so it needs no network, no model download and no new permission. Images are read only from the sanitized app-private copy, on a native background thread with a 10 s time limit; the recognized text is length-capped, parsed by the same `parseSharedText`, and never stored or logged. Declare no additional data collection for it; the bundled model adds some APK size. Verify the final merged manifest and that no `com.google.android.gms` model-download metadata was added.
- No new Android permissions. The feature is a user-invoked Share target (`text/plain`, `image/jpeg`, `image/png`). The feature is a user-invoked Share target (`text/plain`, `image/jpeg`, `image/png`).
- Raw shared text is memory-only (30 minute candidate lifetime on Android). A shared image is copied to app-private storage only after the user keeps "Attach shared image as receipt" on, is re-encoded without EXIF, and is deleted on cancel, on leaving the screen, or on reset.
- The store description must say the user chooses what to share; it must not say MoniSplit reads banking activity.

## Apple App Privacy and App Review notes (draft, verify against the signed binary)

App Privacy ("nutrition label"):

- The Share Extension adds no new data collection beyond what MoniSplit already declares for expenses and receipt photos. Shared text/links/images are processed on device, staged only in an App Group container shared by the app and its extension, are not sent to MoniSplit's servers or any third party until the user reviews and taps Add expense, and are not used for tracking, analytics, advertising or diagnostics. Do not declare "Photos or Videos" as newly collected for sharing; an image reaches the server only if the user keeps it as a receipt, which the existing receipt declaration already covers.
- The App Group holds: group names, currency, role and an account id (snapshot), and at most 10 pending shared items for up to 24 hours. It holds no tokens, device secret, expense history or balances. It is deleted on reset.
- Required Reason APIs: none used by the extension or bridge (no UserDefaults, file timestamps, disk space, boot time). Re-check the final Xcode privacy report; if a third-party SDK requires a `PrivacyInfo.xcprivacy`, that is separate.
- No new Info.plist usage strings: receiving a shared image through a Share Extension does not need Photos access, and the plugin adds none.
- Encryption: `ITSAppUsesNonExemptEncryption` stays false.

App Review notes (paste, then fill the demo account/group details):

> MoniSplit adds a standard Share Extension ("MoniSplit") so a user can send a transaction text, link or one screenshot/receipt image to the app. The extension only shows the item the user shared and the user's own writable groups; it stores one short-lived item (deleted after import or in 24 hours) in an App Group shared with the app. It never opens the app, reads other apps, messages or the photo library, or uploads anything. To test: 1) open MoniSplit and create a group (or join with code [DEMO CODE]); 2) in Notes, type `INR 1,850.00 spent at UBER`, select it, tap Share > MoniSplit; 3) choose the group and tap Save to MoniSplit; 4) open MoniSplit: the Review screen appears with the amount and merchant pre-filled; 5) tap Add expense. Nothing is added to a group until step 5. Photos works the same way with one image. No account or sign-in is needed.

## Privacy policy follow-ups (owner)

`PRIVACY_POLICY.md` covers Share to MoniSplit, accounts and web sign-in, notifications (FCM), service providers, retention and account deletion, checked against the code on 2026-10-12. Re-check it whenever data handling changes, and have the owner review it before release.

## Behaviour notes for device QA

- A shared item expires after 30 minutes (screen left open or app backgrounded); it shows an expired message and clears the OS payload.
- File URIs from the share are accepted only under the app cache or document directories, plus `content://`. If a device delivers images from another location, the item is rejected as unsafe; verify on a physical device.
- Possible duplicates show "View existing" / "Add anyway" before the review form.
- View-only groups are listed disabled; archived groups sit under a collapsed "Archived groups" row; the last group a share was added to is listed first.


## iOS OCR and extension localization (device build required)

Written and unit-tested for the JS contract and generated project, but never compiled or run (no iOS toolchain was available). On a device or simulator build:

- `expo prebuild` + `xcodebuild` must compile `MoniSplitShareModule.swift` (Vision, `recognizeText`) and the extension with `en/hi/te.lproj/Localizable.strings` in the appex Resources.
- Share the Citi and PhonePe fixtures above from Photos on an iPhone in airplane mode: same pre-fill as Android, "Reading image..." brief, unreadable image falls back to the blank form. Check line order (amount, merchant, date on separate lines), that rotated/EXIF-oriented screenshots read correctly, and a 10 s timeout on a huge image.
- `recognizeLayout` (iOS only) returns `{ text, left, top, width, height }` per line, 0..1 fractions, top-left origin, ordered top to bottom.
- Set the device language to Hindi, then Telugu: the share sheet UI, errors and the saved confirmation must be translated. Vision's default language is English; Hindi/Telugu text in screenshots is not expected to be recognized.
