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
- **Batch 2 (Amount component + entry)**: branch `app-review-batch-2-amount`, stacked on batch 1 (base
  `app-review-batch-1-a11y`). PR open, not merged (CI blocked by billing). Verified locally: app tsc + expo lint +
  full jest (208 suites). App builds + device check pending.
  - ui.tsx: `Amount` (title/heading/body size from the Text size scale, `tabularNums`, one line +
    `adjustsFontSizeToFit` 0.7, tone good/bad/muted, optional icon; `hidden` shows `HIDDEN_AMOUNT` and is read as
    "Amounts hidden", the batch 1 string), `FieldLabel` (small semibold ink2, no colon; Field now uses it),
    `SectionLabel` (same look, `accessibilityRole="header"`). `HIDDEN_AMOUNT` moved to ui.tsx (GroupCard re-exports it).
  - Adopted: ExpenseSheet view amount is `<Amount size="heading">` (ui #2; gap 6 → `space.xs`); ExpenseForm "Or tap
    one" / "Who paid" / "Date" use `FieldLabel`, amount input is tabular. Not adopted yet (later batches touch those
    files): Dashboard, ExpenseList, RepaymentSheet, PersonalSpending, Inbox amounts; `SectionLabel` has no caller yet
    (Settings/PersonalSpending, batches 6/7). ExpenseForm `Row` label (with colon) left for the Row rework (ui #12).
    ExpenseSheet does not honour Hide amounts yet (group screen hide is batch 3).
  - ux H3 done: Add expense focuses the amount on the Sheet's `onShow` (not with Scan bill from Home, a restored draft,
    a prefilled amount or an auto-submitting card). The Scan bill / Add a bill photo chip (and the attached-photo row)
    sit right under the amount (after the rate fields when another currency is chosen), in the edit sheet too.
  - ux H4 done: after a save the footer shows "✓ Added “Dinner”, ₹840.00." (announced) with "Add another" (clears
    it, focuses the amount) and "Done" (closes); typing brings Add expense back. The "Saved on this phone; it uploads
    when you're online." clause shows only when the group's feed last failed (`feedHealth`), since the app has no
    network status; the row's status badge still says it is waiting.
  - Test: tests/ui/amountEntry.test.tsx (4 older tests now look for `entry-saved`).
  - New strings needing native hi/te review: "Added “{0}”, {1}.", "Add another".
- **Batch 3 (group balances)**: branch `app-review-batch-3-balances`, stacked on batch 2 (base
  `app-review-batch-2-amount`). PR open, not merged (CI blocked by billing). Verified locally: app tsc + expo lint +
  full jest (209 suites). App builds + device check pending.
  - ui #1 done: `GroupBalance` (Dashboard.tsx) replaces the hero Card: surface2, arrowIn/arrowOut + coloured small
    semibold label, `<Amount size="title">` (one line, shrinks to fit), settled = check + "You're settled up" at body
    size; "Total spent … · n people" and the waiting-to-upload line under it. Eye button (`group-hide-amounts`) at its
    right.
  - Owner decision done: GroupScreen reads Home's Hide amounts (`hideAmounts.ts`) and the eye here writes the same
    preference (announced like Home). Hidden: hero, total, payment rows, waiting lines, By person, row amounts and
    "You owe/lent", Highlights/bars — bullets on screen, "Amounts hidden" in labels (incl. I paid/Confirm buttons).
    Not hidden: ExpenseSheet, RepaymentSheet and Remind (opened on purpose), shared wrap-up/PDF.
  - ux H1 done: "Your payments" (testID `next-payment` kept; SectionLabel) lists every suggested payment of mine,
    largest first, 3 then "Show all (n)"/"Show fewer", each with its actions (testIDs `next-paid-<pair>` etc. kept;
    waiting line is now `next-waiting-<pair>`). "See all payments" holds only payments not involving me, under a
    "Between others" label (label omitted when no person here is me); summary/body "None between others" when all
    are mine.
  - ux H2 + ui #9 done: "Paid / Share / Balance" moved from below the expenses to the top part, right after the
    shortcuts and before "See all payments" (after "Needs your attention", not straight after "Your payments", so
    attention stays near the top). Collapsed; summary "A +₹40.00 · B −₹10.00" (two furthest from even; "By person"
    when hidden). Row: name + right-aligned `Amount` with icon and "Gets back/Owes X" / check "Even", then muted
    "Paid X · Share X"; one screen-reader stop per person.
  - ui #3 + ux M2 done: expense row title `flex:1` 2 lines, amount column `flexShrink:0` right-aligned tabular
    (`Amount`), and under it "You owe X" (bad) / "You lent X" (good) / "Not involved" (muted) from `myPart()`
    (allocate + paidAmounts for this account's person; nothing for payments, deleted rows, unclaimed, or net 0); added
    to the row's accessibilityLabel. Row gaps → `space.xs`. Not done: moving "Edited by" into the meta line (ui #3
    last bullet; batch 7).
  - Test: tests/ui/groupBalances.test.tsx; groupScreenPhase1 + pendingPaymentsInBalances updated for the new
    heading/summary and for my payment no longer repeating in "See all payments".
  - New strings needing native hi/te review: "Your payments", "Between others", "None between others", "You lent
    {0}", "Not involved". ("Your next payment" key is now unused.)
- **Batch 4 (group screen chrome)**: branch `app-review-batch-4-chrome`, stacked on batch 3 (base
  `app-review-batch-3-balances`). PR open, not merged (CI blocked by billing). Verified locally: app tsc + expo lint +
  full jest (210 suites). App builds + device check pending. No new Expo/RN APIs (the FAB moved file unchanged).
  - ui #4 + owner decision done: Home's `AddExpenseFab` moved to `src/features/groups/AddExpenseFab.tsx` (takes a
    `testID`; Home keeps `capture`, group uses `open-entry`, so the maestro smoke flow is unchanged) and replaces the
    group screen's bordered bottom bar. Icon-only rule still phone scale × effective app scale. Hidden while the entry
    sheet is open and for read-only groups, as the bar was. List bottom padding = `FAB_CLEARANCE` (104, shared with
    Home) + insets.
  - ui #7 + ux M1d done: shortcuts are a `ChipRow` of `Chip dense` (People (n), Invite, Activity, Requests (n)).
    Requests is `selected` (Home's Inbox chip style) only while it needs a vote beyond payments already in "Your
    payments"; otherwise a plain chip. No filled button besides the FAB.
  - ux M1b + ui #8 done: the freshness line shows only when the refresh failed, as a warn `Notice` ("Could not refresh
    · showing saved balances", testID `group-feed-freshness` kept); "Balances updated …" / "Checking for balance
    updates…" are gone (keys now unused in resources.json). Header gaps 10/12 → `space.md`.
  - ux M1c done: the "n people · INR" line is gone (count is in the balance and the People chip). The currency shows
    (testID `group-currency`) only when it differs from this phone's default currency (Settings); the StatusBadge stays.
  - ux M5 done: with no expenses, the list's empty state keeps "Add the first expense" and adds "Invite people"
    (`empty-invite`, opens InviteSheet) when the group has only one active person; Dashboard's new `empty` prop hides
    Paid / Share / Balance, See all payments, Where it went and Spending by day until there is an expense; the
    `firstExpense` CoachHint is removed from the group screen (its coach test removed; `CoachId` keeps the id).
  - Test: tests/ui/groupChrome.test.tsx.
  - New strings needing native hi/te review: none (all reused).
- **Batch 5 (payments + remind)**: branch `app-review-batch-5-payments`, from main d20bc3d (batches 0-4 merged). Merged
  (PR #195, 414bb3f). Verified locally: app tsc + expo lint + full jest (211 suites). App builds
  + device check pending. RN a11y props checked against the 0.88 docs (no new Expo APIs).
  - ux H6 done: the Remind sheet shows the preview first, three tone `Chip`s above it (`remind-tone-<tone>`, Friendly
    selected on open) re-render it live, then one primary "Send reminder" (`remind-send`; the old per-tone buttons
    `remind-<tone>` are gone). When the reminder is for money owed to me, the group's currency has a method that can
    settle it, and no saved handle fits, an info Notice (`remind-pay-nudge`) says "Add your UPI ID so friends can pay
    in one tap." (rupees; "Add your payment details …" otherwise) with "Add payment details", which shows
    `PayHandlesForm` inside the same sheet (no nested modal) and returns to the preview on save (new `onSaved` prop),
    tone kept. Handles stay on this phone (owner decision). Sheet amounts still shown (batch 3 decision).
  - ux M3 done: the post-save payment notice is one line: "Waiting for {A} to confirm" (reused key) / "Waiting for a
    group owner to confirm"; the no-confirm case keeps "Saved on this phone: B paid A ₹5.00.". Undo and OK are quiet
    small buttons in one right-aligned row, Undo first. The confirm sheet and the waiting row keep their sentences.
    ("Saved on this phone: … has to confirm it before it counts." keys now unused.)
  - ux M4 done: when I am owed, Remind is filled (primary) and comes before the in-app request, which is now worded
    "Ask in app" (help entry updated in en/hi/te). Remind for payments between others stays secondary.
  - ui #6 done: Button `tone="dangerQuiet"` (bad-colour outline, badBg while pressed) on Delete payment, expense
    Delete, Sign out, the revoked group's Remove from this phone, Delete sample, Revoke (invite + view-only links),
    Remove from group / Remove person. Filled `danger` stays for final confirms. Not done here: Paste/Inbox button
    rework (batch 6).
  - ui #5 done: `Notice` has a leading 18dp tone icon (info → info, warn/bad → alert, bad at stroke 2.4, good →
    check), hidden from screen readers; body in a `flex:1` column. Live region and `announce` prop unchanged. Typed
    "✓ " (EntryCard saved/scan) and "↑ " (ExpenseSheet photo notice) prefixes removed; the Dashboard "↑ Includes …"
    line is not a Notice and stays.
  - Test: tests/ui/paymentsRemind.test.tsx; repayment, review20261106, groupScreenPhase1, amountEntry updated.
  - New strings needing native hi/te review: "Send reminder", "Add your UPI ID so friends can pay in one tap.", "Add
    your payment details so friends can pay in one tap.", "Add payment details", "Back to reminder", "Waiting for a
    group owner to confirm", "Ask in app" (also in help `request` entry), "Photo waiting to upload from this phone."
    (key renamed, "↑" dropped from hi/te).
- **Batch 6 (invite/join, paste/inbox, settings)**: branch `app-review-batch-6-invite-settings`, from main 414bb3f
  (batches 0-5 merged). Merged (PR #196, cedb50d). Verified locally: app tsc + expo lint + full jest.
  App builds + device check pending. No new Expo APIs (expo-clipboard already used by Paste).
  - ux H5 done: the Invite sheet (owner of a shared group, not read-only) opens with "People already in the list": each
    active, synced person with no account and not departed, with a one-tap "Share" (`invite-person-<id>`) that makes
    their 24 h link and opens the share sheet; sharing again revokes the earlier one. Then "Link for anyone" with the
    old warning plus "They pick who they are; you confirm." The per-person logic moved to
    `groups/personInvite.ts` (`sharePersonInvite`), shared with People. Other roles see the sheet as before.
  - ux M8 done: Join a group has a "Paste" chip (`join-paste`): reads the clipboard on tap only, fills the field and
    runs the same parse (a whole copied message works; the parser already finds the link inside). Empty/unreadable
    clipboard and not-an-invite show an inline error (existing copy names the link or the 8-character code).
  - ux M6 + ui #6 remainder done: new shared `BackRow` in ui.tsx. Paste and Inbox have a top Back (`paste-cancel`,
    `inbox-back`); the bottom Cancel/Back buttons are gone. Paste: "Paste" is now a small secondary above the field with
    a small quiet "Clear" beside it (only when there is text); Review expense is the only filled button, Save to Inbox
    secondary. Inbox cards: Review small secondary, Discard small quiet (confirm sheet unchanged).
  - ux M7 + ui #14 done: Share MoniSplit and Contact support exist once each (Settings hub); About keeps only Show QR
    code and Privacy policy (group retitled "QR code and privacy"); Help's "Contact us" is now "Contact support".
    Payment details row has a value: "UPI set" / "Set" (another method only) / "Not set". Account is ListGroups: a
    "Sign-in" group (Add email sign-in, Sign in with email, Use MoniSplit on the web, Recover my groups with a code) and
    a group with Sign out + Delete my account as danger rows; "Add email sign-in" stays a filled button only when
    `needsEmail`; the Delete account heading is gone. Appearance: Theme/Text size use `SectionLabel` (its first caller),
    the "Text size 85%" line is gone (chips keep the percent in their accessibility label), sample text sits in a
    `surface2` box.
  - Not done: Invite sheet for editors (no per-person link; owner only, as in People); trash IconButton on Inbox cards
    (no trash icon exists; Discard is a quiet text button); `Chip` text `flexShrink` for "Small (default)" at 320dp;
    the Join error copy is unchanged.
  - Test: tests/ui/inviteJoinSettings.test.tsx; settings.test.tsx updated (Share now pressed from the hub).
  - New strings needing native hi/te review: "People already in the list", "Their own link joins them as that person,
    so you don't have to confirm who they are.", "Link for anyone", "Share a link with {0}", "They pick who they are;
    you confirm.", "Couldn't read the clipboard. Type or paste into the box instead.", "The clipboard is empty. Copy
    the invite message first.", "UPI set", "Set", "Not set", "QR code and privacy".
- **Batch 7 (low items)**: branch `app-review-batch-7-lows`, from main cedb50d (batches 0-6 merged). Merged (PR #197,
  5c632e1). Verified locally: app tsc + expo lint + full jest. App builds + device check pending. Only
  RN core props (`maxFontSizeMultiplier`, `importantForAccessibility`, `accessibilityHint`), no new Expo APIs.
  - a11y #6 (rest) done: `textCap(effective)` = `max(1, 2.5 / effective)` in the theme context (`useFontScale().cap`);
    the shared `CText` in ui.tsx (Body, Heading, Amount, FieldLabel, Chip, Button, ...) sets it as
    `maxFontSizeMultiplier`, so app size x phone size stays within 2.5x (WCAG 1.4.4 asks for 200%). Screens that
    use a raw `Text` keep the platform default (21 files; not rewritten). List bottom padding: not done (the FAB's
    icon-only rule already covers the large sizes).
  - a11y #8 done: JoinBanner announces itself on appear (iOS has no live regions), the open button has the hint "Opens
    the group", the X reads "Dismiss notice", body line height set. UpdateBanner announces when a newer store version
    is found. TipCard not announced on purpose (a daily tip should not interrupt Home on every open).
  - a11y #12 done: GroupCard initial hidden from screen readers (the card label already names the group);
    HomeSummary divider hidden. Chip text `flexShrink: 1` ("Small (default)" at 320dp, left over from batch 6).
  - ui #12 + a11y #12 (Row) done: ExpenseForm `Row` is label above (`FieldLabel`, no colon), value + action on one
    line below; the action's screen-reader label is a whole translated phrase (`actionLabel`: "Change split", "Change
    who paid", "Change category", "Remove bill photo") instead of a lowercased label. testIDs unchanged.
  - ui #3 (last bullet) done: "Edited by X" is appended to the expense row's meta line (` · Edited by X`, testID
    `expense-edited-<id>` kept on the span) instead of its own italic line; the row's screen-reader label already had it.
  - ui #11 done (partly): RepaymentSheet leads with the amount (`Amount size="heading"`, testID `repayment-amount`),
    "A paid B" is a plain semibold line, date + StatusBadge share a row. The ListGroup of read-only rows for
    ExpenseSheet is not done.
  - ui #16 done (partly): Inbox card amount on its own line (`Amount`), merchant under it as small muted text; gaps on
    tokens. The empty-state "Paste a transaction" button is not done.
  - Not done, left as is: ui #13 (filters sheet), ui #15 (PersonalSpending Collapsible), ui #17 (dense Chip type
    size), `Amount` in Dashboard/ExpenseList money lines beyond the row amounts, a11y #4 (focus indicator),
    #5 (hi/te line heights), #9 (sheet focus), #10 (Field label double stop), #11 (chip radio groups), ListRow value
    in the label, CameraCapture caption scrim: each needs device checking or is a wider restyle.
  - Open owner decisions: (1) total text cap: 2.5x (phone size x app size); 2x is stricter, no cap is today's
    behaviour. (2) Inbox empty state: add a "Paste a transaction" button? (3) Chip `dense` type size (ui #17) and
    the filters sheet (ui #13) are visual changes to approve first.
  - Test: tests/ui/lowItems.test.tsx; history, homePhase2 and captureInbox tests updated.
  - New strings needing native hi/te review: "Dismiss notice", "Remove bill photo", "Change who paid", "Change split",
    "Change category".
- **Open decisions settled (11-13, owner delegated: "you decide what is best")**:
  - Text cap stays 2.5x (2x shrinks the largest phone sizes; no cap breaks layouts).
  - Inbox empty state gets a "Paste transaction" button (`inbox-empty-paste`, opens /paste; reused string). Done.
  - ui #13 filters sheet and ui #17 dense Chip size: not changed (no reported problem; would need device checks).
  - Editor-made view-only links from before the owner-only rule: no migration (expire within 30 days; owner can revoke).
  - "This is me" approval does not show sign-in type (privacy). No undo after Confirm/Not received (the second
    "Not received" confirm stays). No 16 body floor (Small default + OS-scale rule cover it). Inbox Review stays
    secondary; per-person invite links stay owner-only.
- Builds from 34a0759 (#188) were installed 11-12: iOS confirmed installed on HV; Android install
  result not confirmed in the log — re-run `scripts/build-android.sh apk --install` if the phone lacks the
  text-size chips.
