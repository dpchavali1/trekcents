# Settings redesign (requested 2026-11-07)

## Request

The owner said: "redesign settings and list all in logical order of usage .. it should be more inviting and simple
for users to use". It came up because the Tip of the day on/off button is hidden at the bottom of
Settings > Help (`SettingsSheet.tsx`, `<TipsToggle />` in the `help` section), where nobody would look for it.

## Current state (main 65fb74c)

- `src/features/settings/SettingsSheet.tsx` (566 lines) is one `Sheet` with
  `type Section = 'home' | 'account' | 'appearance' | 'expense' | 'notifications' | 'security' | 'data' | 'help' | 'about' | 'qr'`.
- The home page is a stack of plain `secondary` Buttons, in this order: Account and recovery, Appearance and
  language, Expense preferences, Notifications, Privacy and security, Data and sync, Help, About MoniSplit.
- Each section's content is inline JSX in the same file. Helpers live beside it: `TipsToggle.tsx`, `HelpList.tsx`,
  `PayHandlesForm.tsx`, `EmailSignIn.tsx`, `AppQr.tsx`, `defaultCurrency.ts`, `shareApp.ts`, `supportInfo.ts`.
- Help has: HelpList, Try a sample group (if offered), TipsToggle, Still stuck? / Contact us.

## Step 1–2 done 2026-11-07: inventory and proposal (awaiting owner OK)

An outside review (pasted by the owner) proposed a grouped list with current values on each row. Adopted, with the
gaps below fixed. Tests touching testIDs: `tests/ui/settings.test.tsx`, `tests/ui/sampleOffer.test.tsx`,
`tests/maestro/smoke.yaml` (`settings-security` → Privacy policy).

Proposed hub (each row: icon, label, current value right, chevron; one muted line only where it helps):

```
[ Name / email-or-"No email yet"           › ]   settings-account
  "Add email to recover your trips" (warn, only when no email and no web provider)
EVERYDAY
  Default currency            INR  ›   (opens CurrencySheet directly; already searchable)
  Payment details (UPI etc.)       ›   (PayHandlesForm)
  Tip of the day           [switch]    (moved out of Help: the reason for this redesign)
LOOK AND LANGUAGE
  Appearance            System  ›   Language   English  ›   Text size   100%  ›
PRIVACY AND DEVICE
  App lock               [switch]    (switch shows lock.enabled after the phone confirms; not optimistic)
  Notifications     Allowed/Off/Unavailable ›
  Data and sync   "2 waiting" / "Synced 5 min ago" / "Not synced yet" ›   (from lastSync(), not an empty queue)
HELP AND ABOUT
  Help and tips  ›  Try a sample group ›(if offered)  Contact support ›  Share MoniSplit ›  About ›
            Version 1.0.0 (12)
```

Account screen: name, sign-in (add email / sign in with email / web), Sign out; "Recover with a code" as a separate
quiet action; Delete account last, red. Data and sync: status, Try uploading now, diagnostics; Remove trip data and
Reset last, red. Long consequence text moves into the existing ConfirmSheets (they already carry it).

Header: in sub-screens a back arrow (`chevronLeft`) on the left replaces the close X, which today silently means
"back". Needs a `leading` slot on `Sheet`. New `ListRow` / `ListGroup` / `Switch` pieces in `components/ui.tsx`.

Gaps in the outside review: it dropped Tip of the day, Try a sample group, Use on the web, QR code, Privacy policy and
support diagnostics; all are kept above. Bug found: Notifications says "unavailable" on iOS
(`Platform.OS !== 'android'`, SettingsSheet.tsx:161) although APNs push shipped in PR #88.

## Status

- 2026-11-07: owner OK'd it: keep a full-height Sheet (not a route); PR 1 = hub + Account first.
- PR 1 (branch `settings-redesign-hub`): `ListGroup`/`ListRow` (switch rows drawn, row is the control) in
  `components/ui.tsx`; `Sheet` gets `onBack` (back arrow, `<testID>-back`, Android back follows it) and `full`; new
  icons user/sun/globe/bell/help/info/mail. Hub as above; Language split from Appearance; Expense preferences →
  currency row + Payment details page; Privacy and security page removed (App lock is a hub switch, privacy policy
  stays in About); iOS notifications fix; Account reordered (name, sign-in, web, Sign out, quiet code recovery,
  short Delete text, the detail moved into its confirm). 37 new hi/te strings (pending native-speaker review).
  Lint, tsc, full Jest green (2251).
- 2026-11-07: builds from settings-redesign-hub installed: Android release APK on SM-S948U1, iOS Release on HV.
- 2026-11-07: #107 merged (1de52b9) with a review fix: a failed or offline sync pass is named before the waiting count.
- PR 2 (branch `settings-redesign-pages`): Notifications (permission as a row value), Data and sync (upload + diagnostics
  rows, then a red "Remove from this phone" group; long text left to the confirmations), Help (sample + contact rows),
  About (share/QR/contact/privacy rows) as ListGroups; `ListRow` without onPress is a read-only status line. 6 new hi/te.
- 2026-11-07: #108 merged (4ec31f7).
- Next: rebuild both phones from main, device check of both PRs; hi/te review (43 strings).
  as ListGroups, red actions grouped last in Data and sync.

## Original steps

1. Read SettingsSheet.tsx and the existing tests (`grep -rl "settings-" tests`; they rely on the testIDs) and list
   every setting with how often people use it.
2. Propose the new order, grouping and look (icons, a one-line description under each row, everyday items first,
   rarely used and dangerous ones last), with Tip of the day moved out of Help. Get the owner's OK before building.
3. Build it with the existing `components/ui` pieces; keep testIDs or update tests; hi/te strings through `tr`.
4. Lint, typecheck, full Jest; PR; builds (Android `scripts/build-android.sh apk --install`, iOS `scripts/build-ios.sh device`).
