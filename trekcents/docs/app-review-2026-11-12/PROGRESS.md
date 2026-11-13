# App-wide review 2026-11-12: plan and progress

Start here in a fresh session. Reports in this folder: `ux.md` (UX Architect), `ui.md` (UI Designer),
`accessibility.md` (Accessibility Auditor), `security.md` (AppSec; was still running when this was written; read it
and add its findings as batch 0 if anything is Medium or higher).

Owner asked (11-12): implement the review findings. Do it as one PR per batch below, built by a fresh coding agent
each, in order; run tsc, expo lint, full jest; build + install both phones (scripts/build-android.sh apk --install;
scripts/build-ios.sh device, then `xcrun devicectl device install app --device 00008110-001C504001D9801E
ios/build/Build/Products/Release-iphoneos/MoniSplit.app`). New strings need hi/te entries in src/i18n/resources.json
(i18nCoverage test), flagged for native review. CI is blocked by Actions billing; merge on owner's say.

## Owner decisions (11-12)
- Text size default stays Small (85%, PR #188), BUT apply the app scale only when the OS font scale <= 1, so people
  who enlarged phone text are not shrunk (accessibility.md #1, recommended option, owner approved). Also floor the
  `small` token at ~14sp rendered.
- Group screen honours Home's Hide amounts (`src/features/groups/hideAmounts.ts`).
- Home's FAB replaces the group screen's full-width Add expense bar (ui.md #4).
- Standing: global app, keep .00, "Group" naming, UPI local, no picture share, receiver-alone change kept.

## Batches (PR order)
0. **Security (security.md, done 11-12; no critical/high)**: M1 "Make a new link" revokes the previous group invite
   link (as PeopleSheet does) + app list with Revoke; M2 editors can publish a 30-day view-only report from Export:
   OWNER DECIDED 11-12: owner-only (worker guestLinks.ts:39 must enforce OWNER role, hide Share-with-view-only-link for non-owners in app + web), plus a confirm step
   with GuestLinkSheet's warning. Lows: sentryScrub reuses diagnostics.ts UPI/number patterns; trip PDF removed on
   account switch; check undo after Confirm received/Not received; more detail on "this is me" approval.
1. **Text size + a11y basics**: font-scale rule above; hidden amounts get an accessibilityLabel ("Amounts hidden")
   instead of being read as bullets (HomeSummary Side as one element, GroupCard amount); announce async results
   (Copied, export, hide-amounts toggle) with AccessibilityInfo.announceForAccessibility; Notice live region kept
   mounted; Field hint exposed; TipCard "Show me how" ≥ 48dp; FAB icon-only rule uses effective scale.
   (accessibility.md 1-3, 6, 7)
2. **Amount component + entry**: add `Amount`, `FieldLabel`, `SectionLabel` to src/components/ui.tsx (ui.md
   cross-cutting); fix ExpenseSheet hard-coded fontSize 24 (ui.md #2); Add expense focuses the amount, Scan under it
   (ux H3); after save: short confirmation + Add another + Done (ux H4).
3. **Group balances**: GroupBalance hero like HomeSummary (ui #1); "Your payments" lists all of yours, others under
   "Between others" (ux H1); per-person Paid/Share/Balance above expenses (ux H2); expense rows nowrap with tabular
   right-aligned amount and "You owe / You lent / Not involved" (ui #3, ux M2).
4. **Group screen chrome**: FAB replaces bottom bar, Requests as chip (ui #4); action strip as dense chips, drop the
   freshness line unless failed, de-duplicate people count (ui #7, ux M1); empty group: two buttons + invite (ux M5).
5. **Payments + remind**: Remind preview-first with tone chips + "Add your UPI ID" nudge (ux H6); confirm wording
   de-dup (ux M3, M4); destructive buttons danger tone (ui #6); Notice tone icon (ui #5).
6. **Invite/join, paste/inbox, settings**: invite sheet lists people without accounts with one-tap Share (ux H5);
   Join Paste chip (ux M8); Paste/Inbox single primary + header back (ux M6, ui #6); Settings dedupe + Account as
   ListGroups, drop "Text size 85%" line (ux M7, ui).
7. Low items from each report, as time allows.

## Status
- **Batch 0 (security)**: branch `app-review-batch-0-security`, PR open (not merged; CI blocked by billing).
  Verified locally: app tsc + expo lint + full jest (206 suites), worker typecheck + vitest (620), web typecheck +
  vitest (451). After merge: **worker + web prod deploy needed** (owner-only check lives in the worker); app builds
  + device check pending.
  - M1 done: InviteSheet "Make a new link" revokes the link it replaces; the sheet lists live group invite links
    (`v2ListInvites`; owners all, editors their own; one-person links stay in People) with Revoke + confirm; copy now
    says "until it expires or you turn it off". Test: tests/ui/inviteLinks.test.tsx.
  - M2 done: worker `createGuestLink` requires OWNER (worker/test/guest-links.test.ts). App + web: "Share with
    view-only link" / "Copy with view-only link" only for owners; GuestLinkSheet / web panel show "Only the group
    owner can make view-only links." to editors, who can still list and revoke links they made before. Making a *new*
    link from Export (app + web) first shows GuestLinkSheet's warning and the expiry; reusing a held link stays one
    tap. Help text says owner only. Not done: links editors made before this rule keep working until expiry/revoke
    (max 30 days; the owner sees and can revoke them all) — say if they should be revoked by a migration.
  - Low sentryScrub done: `LONG_NUMBER` and `HANDLE` moved into sentryScrub.ts (diagnostics.ts imports them);
    `scrubText` masks UPI handles (`name@okhdfcbank`) and long numbers; test with a bank-SMS line.
  - Low trip PDF done: `clearTripPdfs` sweeps expo-print's `<cache>/Print/*.pdf` on switch/delete-account cleanup
    and before each new PDF; not deleted right after sharing (Android's shareAsync settles before the receiver
    reads it). DATA_INVENTORY row added. Settings "Delete data on this phone" (no switch) still skips cache sweeps,
    as before.
  - Low Confirm/Not received: there is no undo after either (the server answer is final; an undo would need a new
    worker command, so not forced). Instead "Not received" now asks once more ("Yes, not received", danger), like the
    owner confirm; "Confirm received" stays one tap (the row and its accessibility label name payer and amount).
  - Low "this is me": the join day now always shows ("Joined the group {0}."). Sign-in type skipped: the server
    does not send it to the owner, and exposing login method is a separate privacy decision.
  - New strings needing native hi/te review: "Anyone with the link can join as an editor and add expenses until it
    expires or you turn it off. Share it only with people in this group.", "Active invite links ({0})", "Turn off
    this invite link? Nobody else can join with it.", "Only the group owner can make view-only links.", "Make link
    and share", "Tell {0} you did not receive {1}? Their payment won't count, and they are told.", "Yes, not
    received", "Joined the group {0}."; web: "Make link and copy"; help entry `view-only` (owner-only sentence).
- **Batch 1 (text size + a11y basics)**: branch `app-review-batch-1-a11y`, stacked on batch 0 (base
  `app-review-batch-0-security`; main merged in for #189). PR open, not merged (CI blocked by billing). Verified
  locally: app tsc + expo lint + full jest (207 suites). App builds + device check (TalkBack/VoiceOver) pending.
  - #1 done: `effectiveFontScale(chosen, osFontScale)` (theme/preference.ts) — when the phone's text is enlarged
    (OS fontScale > 1) a chosen size below 100% is not applied (a chosen larger size still is); ThemeProvider reads
    `useWindowDimensions().fontScale`, `useFontScale()` now also returns `effective`. `type.small` floored at 14
    (`leading.small` at 19). Settings shows a note under Text size when the phone's size overrides Small. Body floor
    (16) not done (owner decision named only `small`).
  - #2 done: HomeSummary `Side` is one accessible element ("You get back, ₹707.76, in 1 group" / "…, Amounts
    hidden, …"); GroupCard amount, total and "Total …" meta carry "Amounts hidden" as their label when hidden.
  - #3 done: shared `announce()` in ui.tsx (AccessibilityInfo.announceForAccessibility). Announced: Home Hide/Show
    amounts ("Amounts hidden"/"Amounts shown", PR #189's no-summary toggle too), Export "Copied" and Export errors,
    Settings support-diagnostics copied/failed. Field `hint` is the input's accessibilityHint and a polite live
    region. Notice keeps its live region and gains an `announce` prop (spoken on appear/change), used by LoadError
    and the Settings "Couldn't read changes waiting to upload" notice — instead of restructuring every caller to keep
    the Notice mounted. Not done: JoinBanner/UpdateBanner/TipCard appear announcements (item 8 territory, batch 7).
  - #6 partly: FAB icon-only rule uses phone scale × effective app scale. Not done: `maxFontSizeMultiplier` cap and
    list bottom padding (needs a Text wrapper; left for batch 7).
  - #7 done: TipCard "Show me how" minHeight 48 (hitSlop 8→4). Context label ("Show me how: …") skipped: `tip.help`
    is an id, not text.
  - Test: tests/ui/a11yBasics.test.tsx.
  - New strings needing native hi/te review: "Amounts shown", "Your phone's text size is already larger, so
    MoniSplit does not make text smaller."
- Builds from 34a0759 (#188) were installed 11-12: iOS confirmed installed on HV; Android install
  result not confirmed in the log — re-run `scripts/build-android.sh apk --install` if the phone lacks the
  text-size chips.
