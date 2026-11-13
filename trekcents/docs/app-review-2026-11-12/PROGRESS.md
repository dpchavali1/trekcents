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
- Not started. Builds from 34a0759 (#188) were installed 11-12: iOS confirmed installed on HV; Android install
  result not confirmed in the log — re-run `scripts/build-android.sh apk --install` if the phone lacks the
  text-size chips.
