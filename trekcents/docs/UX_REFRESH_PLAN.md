# UX refresh plan

Source: "UI and UX direction" in `docs/APP_REVIEW_2026-11-06.md`. Correctness fixes from the same review are in PR #90
(findings #1–#2) and PR #91 (findings #3–#6). This plan covers the hierarchy and ease-of-use changes, phased so each
phase is one reviewable PR with its own device check.

## Goals and targets

Clearer hierarchy and fewer decisions before common tasks. Proposed targets (not yet measured; measure before phase 1 for
a baseline, and again after each phase, on Android and iOS):

- Create a basic expense in under 15 seconds.
- Reach scan in at most two taps from a known group.
- See your own balance and next action without scrolling.
- Recover from an offline or rejected save without re-entering data.

## Keep as-is

Blue/cyan identity, theme tokens (`src/theme/tokens.ts`), dark mode, readable type, 48 dp touch targets, the sticky Add
expense button, dynamic type, reduced motion, screen-reader labels, and text alongside every status colour.

## Ground rules for every phase

- One PR per phase; no data-model or worker changes unless the phase says so.
- Every new `tr()` string gets `hi`/`te` entries in `src/i18n/resources.json` (enforced by `tests/ui/i18nCoverage.test.ts`);
  flag them for a native-speaker wording check in the PR.
- Update UI tests in `tests/ui/` for changed copy and layout; add a test per behaviour change.
- Device check per phase: small screen, largest font size, dark mode, Hindi and Telugu, TalkBack/VoiceOver on the changed
  screen, app-lock interruption, offline.
- Before touching any Expo/RN API, read the SDK 58 docs (AGENTS.md).

## Phase 0 — Pending payments in balances (prerequisite for phase 1)

Follow-up left open by PR #91: Overview balances count a locally saved payment before its receiver confirms it, so a
group can read "Everyone is even" while confirmation is pending.

- Decide the rule: a repayment needing someone else's confirmation (sender ≠ receiver's account) is excluded from
  balances, or shown as "pending" next to the affected balances, until the server accepts it.
- Likely touches the dashboard model (`src/features/dashboard/dashboardModel.ts`) and the expense status from the outbox
  (`APPROVAL_SENT`, `src/data/expenseTransport.ts`, `src/data/repo.ts`).
- Regression: sender records a payment offline; balances and suggested payments never show it as settled until confirmed.

**Decided rule** (`src/domain/pendingPayments.ts`, mirrors worker `assertPaymentConfirmed`/`assertPaymentDeletable`): a
local change to a payment whose receiver isn't this account (add, money-terms change, removal, or turning it into an
ordinary expense) is left out of balances, suggested payments, the Home card, the report and the export summary until the
server accepts it; they count the server's last confirmed copy instead (nothing for a new payment). The Overview lists it
under "Waiting for confirmation" and hides "Mark as paid" for that pair. A payment you record receiving, note-only edits
and ordinary expenses still count straight away (AT-044). The rule applies only to groups the server keeps
(`confirmsOnServer`, `src/data/sample.ts`): phone-only groups and samples never sync, so a payment there counts at once
(review fix after #92; before it, such a payment waited forever). Tests: `tests/domain/pendingPayments.test.ts`,
`tests/ui/pendingPaymentsInBalances.test.tsx`.

## Phase 1 — Group screen

The expanded list of everyone else's suggested payments fills the first screen and pushes expenses down.

- Show **your** next settlement first (pay or get paid), then "See all payments" for the rest.
- Compact balance summary; bring recent expenses higher.
- People, Invite and Activity as quieter shortcuts; keep reports, categories and admin actions out of the everyday path
  (More sheet).
- Role-aware payment actions: "I paid" for the sender, "Confirm received" for the receiver, an explicit
  request-confirmation flow for other editors. Copy must follow the states from PR #91: saved on this phone → waiting for
  confirmation → confirmed.
- Also fix: errors from More-sheet options (approval toggle, ownership claim) render under the sheet; show them in the
  sheet or close it first.
- Files: `src/features/groups/GroupScreen.tsx`, `src/features/dashboard/Dashboard.tsx`.

**Built:** balance card with the group total as one muted line; "Your next payment" card (payments someone says they
made to you, then your largest suggested payment, with its waiting state); People/Invite/Activity as quiet buttons
(Requests stays filled while it needs your vote); "See all payments" closed by default; "Open group report" in the More
sheet. Roles (`paymentRole`, `dashboardModel.ts`): sender "I paid", receiver "Confirm received" (records it, counts
straight away) or "Confirm received"/"Not received" on a payment request filed for them (`paymentConfirmations`,
`membershipModel.ts`), another editor "Ask {receiver} to confirm". A receiver with no account keeps "Mark as paid":
the worker refuses to file a request nobody can answer (`UNLINKED_CONSENT_REQUIRED`). The approval-toggle error shows
inside the More sheet. Tests: `tests/ui/groupScreenPhase1.test.tsx`.

## Phase 2 — Home

Capture, New group, Join and My spending take most of the first screen, at similar emphasis, before the first group.
Group total is larger than the user's own amount.

- One strong primary **Add** action with Scan, Paste and Manual choices, and a single destination picker (built on the
  PR #91 rule: destinations never depend on Home search).
- New group and Join as compact secondary actions; My spending as a lighter summary or link.
- Group card: "You owe / You get back / Settled" as the primary number, group total as supporting text; group initial,
  latest activity, visible options button.
- Never add currencies together in a cross-group summary.
- Files: `src/features/groups/HomeScreen.tsx` and its card component.

**Built:** "Capture" is now **Add expense** (the one primary button; secondary while there is no group, so "Create your
first group" is the primary then). Its sheet shows one destination for Scan bill and the new **Enter manually**
(`/group/[id]?add=1` → `GroupScreen startAdd` opens the entry card): "Adds to X" with one editable group, otherwise group
chips with the first (pinned first) preselected and visibly checked. Paste and Review Inbox pick their group later.
New group, Join with code and My spending share one compact row (secondary, secondary, quiet). Group card: initial badge,
your position at title size with the total as a "Total X" line under it; without a position (unlinked, removed) the
total stays large. Help entries `ways`, `capture-menu`, `paste`, `inbox` now say Add expense. No cross-group summary
was added, so no currencies are combined. Tests: `tests/ui/homePhase2.test.tsx`.

## Phase 3 — Expense entry

Highest risk: touches scan, drafts and validation. Consider splitting into 3a (layout) and 3b (drafts).

- Amount (with currency beside it), description, payer and split first, with defaults visible in compact rows.
- Date, category, currency conversion, receipt and advanced splits behind progressive disclosure.
- Short review step with a persistent Save and a readable split preview.
- Recent payer/group defaults only where visible; never hide an automatically chosen destination.
- Flag uncertain OCR values and possible duplicates at the exact field; keep explicit confirmation before adding.
- Recoverable drafts across dismissal, app re-lock and interruption.
- Files: `src/features/expenses/ExpenseSheet.tsx` and the capture/scan review flow.

**3a (layout) as built:** currency code is a button inside the amount box (opens the currency sheet; the rate fields
follow directly below); then scan result, description, quick picks, who paid, split with an "Each share" preview in the
group currency, then the date, category and photo as compact rows. First-error focus follows the same order
(`ENTRY_FIELDS`: amount, rate, description, payer, split, date). Add expense moved into the sheet footer with the save
result above it; the assumed-$ check moved above the amount. Edit uses the same form. Not done in 3a: a separate review
step (the preview plus persistent Save cover it for now), drafts (3b).

**3b (drafts) as built:** the group's Add expense card keeps its unsaved fields on the phone (AsyncStorage
`expense-draft:<groupId>`, `src/features/expenses/entryDraft.ts`), written on every change and removed on save or
discard. Closing a filled card no longer asks to discard: it closes, and on reopen (or in a fresh Group screen after
leaving the group or the app being killed) a notice says the unsaved expense is still here, with Discard draft (still
confirmed). A bill photo is not kept with the stored draft (unattached files are swept); the restored card says so. App
re-lock never lost anything: the lock is a cover over the mounted tree. Drafts are wiped with the account's data and on
account switch. Out of scope: prefilled cards (shared items, recurring occurrences) and the edit sheet, which each have a
saved source to return to. OCR uncertainty hints and the possible-duplicate notice were already at their fields.

## Phase 4 — Visual polish

Can be folded into earlier phases where it touches the same screens.

- Fewer filled blue/lavender buttons; saturated blue only for the current primary action.
- Quieter surface borders, consistent spacing, restrained elevation, all from existing tokens.
- Consistent vector icons instead of mixed emoji in capture controls.
- Skeleton/loading states and inline retry wherever data is not yet available.

**As built:** secondary buttons are an accent outline on a transparent fill (accent-soft only while pressed), so
the one filled blue button per screen is the primary action; danger stays filled. Sheets dropped from elevation 3 to 2.
The scan / bill-photo chips use vector icons (`receipt`, new `camera`) via a new `Chip` `icon` prop instead of emoji in
the label (the two emoji i18n keys were removed; the plain keys already existed). `useLive` gained `retry()`; new
`Skeleton` (static placeholder cards, announced as "Loading…") and `LoadError` (message + Try again) in
`src/components/ui.tsx`. Skeletons: Home group list, Group screen (replaces the full-screen spinner), Inbox, My spending.
Inline retry: Home, Inbox, My spending, share-import group pickers, and the Group screen's can't-open state. No new
strings. Not done: converting raw spacing literals (`gap: 8` etc.) to `space.*` — on-grid ones would not change pixels,
off-grid ones (6/10/14) are a separate, wider sweep; the list row's ` · 📷` receipt marker stays (text, not a control).

## Status

| Phase | PR | State |
| --- | --- | --- |
| 0 Pending payments in balances | #92, #93 | merged (db73b8c, 4dd6472); device check + hi/te wording pending |
| 1 Group screen | #94 | merged (ee77f7e); device check + hi/te wording pending |
| 2 Home | #95 | merged (b1b5769); device check + hi/te wording pending |
| 3a Expense entry layout | #97 | merged (77c5bd2); device check + hi/te wording pending |
| 3b Expense entry drafts | #98, #100 | merged (8a99d40; lost-photo flag fix ea0278c); device check + hi/te wording pending |
| 4 Visual polish | #99 | merged (4188091); device check pending |
| Review 11-07 UX follow-ups | branch review-1107-ux | web hero Get the app + platform line; expense entry "More options" (date, category; summary names both values, opens on a date error); list-row 📷 → camera icon + "has a bill photo" label; device check + hi/te wording pending |

**Builds for device checks (2026-11-06, from main at ea0278c, prod API):**
- Android release APK installed on SM-S948U1 (R3GL70JYLRW). The Play Store install had to be uninstalled first
  (Play-signed key ≠ local upload key), so local data was wiped; reinstall from Play to get Play updates back.
- iOS Release build installed on HV (iPhone 13 Pro Max) with `scripts/build-ios.sh device` + `xcrun devicectl device install app`.
- Next: run the per-phase device checks (ground rules above) for phases 0–4 on both phones, including #100 (restore a
  draft that had a photo twice: the "photo wasn't kept" note must persist); then the hi/te wording check.
- Worker + web deployed to production 2026-11-06 from main at 50df505 (version 79a7ec05), so the web export also
  leaves out unconfirmed payments (#92) and picks up the shared entryForm change (#97). Smoke-checked: site 200,
  `/v1/config` 200, new web bundle served.
- Later builds from main at a582390 (adds #101, the soft store-update banner, `expo-in-app-updates`) installed on both
  phones the same day, replacing the ea0278c builds. The banner cannot show on these: the Android APK is sideloaded (Play
  in-app updates need a Play install) and the App Store has nothing newer. Verify it once a store build with it is live
  and a higher version follows (Play internal app sharing / internal track). New store builds are needed anyway
  (native module). hi/te wording for its 4 strings pending. Details: "Suggest an app update" in
  `docs/RUNBOOK_BACKUP_ROLLBACK.md`.
