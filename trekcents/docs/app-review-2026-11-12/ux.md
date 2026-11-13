# UX review of screens beyond Home (2026-11-12)

Scope: Group screen and its sheets, Add expense, payments, invite/join, People, Settings, My spending, Paste, Inbox.
Source only was read (no device run). Not re-proposed: everything in `docs/design-review-2026-11-11/`, and the owner
decisions (global app, keep ".00", "Group", UPI handles stay local, no picture share of the app).
Paths are relative to `src/features/`. "Backend" is flagged per finding; most items need none.

Home reference (docs/home-redesign-2026-11-12/PROGRESS.md): label above amount, floating Add expense, quiet chips,
no "updated at" line unless refresh failed, compact tips, danger tone for destructive rows.

## High

### H1. Only your single largest payment is actionable; the rest are buried and unmarked
- `dashboard/Dashboard.tsx:116-117,159-197,220-229`; `dashboard/dashboardModel.ts:91-92`.
- Problem: "Your next payment" shows `myTransfers(...)[0]` only. If you owe two people, or three people owe you, the
  others live in the collapsed "See all payments", mixed with transfers between strangers, with nothing marking which
  are yours. A person owed money by three friends sees one Remind button and must open a collapsed section to find the other two.
  Heading "Your next payment" is also wrong when you are the one owed ("Your payments").
- Change: rename the card "Your payments"; list every `myTransfers` row (cap 3, then "Show all (n)") each with the
  existing `paymentActions`. In "See all payments" show only `transfers` not involving me under "Between others", so nothing duplicates.
  Data: already in `model.transfers` and `myParticipantId`. No backend.

### H2. "Who is up, who is down" sits at the very bottom, below the whole expense list
- `dashboard/Dashboard.tsx:239-254`; used as `footer` at `groups/GroupScreen.tsx:581`.
- Problem: per-person Paid / Share / Balance is in the `bottom` part, after every expense row. In a group with 40
  expenses it is effectively unreachable; "see who owes whom" is the second most common question after "what do I owe".
- Change: move "By person" up into the `top` part right after "Your payments" (collapsed, summary = "Asha +₹1,200 · Balu −₹800"
  built from `model.people`, top 2 by absolute balance). Keep Where it went / By day / Highlights / Late joiners at the bottom. No backend.

### H3. Add expense: amount is not focused on open, and Scan bill is the last control
- `expenses/EntryCard.tsx:266-279`; `expenses/ExpenseForm.tsx:164,340-350`; no `autoFocus` anywhere in `expenses/`.
- Problem: the sheet opens with the keyboard down, so the commonest path (amount, what, save) costs an extra tap to
  focus the amount. Scanning fills the amount, yet the "Scan bill" chip is below payer, split and "More options", so
  the people who would scan scroll past the form they are about to overwrite (design review #184 only fixed the choice sheet).
- Change: (a) focus the amount on `onShow` when not restoring a draft and not `startScan` (`form.current?.focus('amount')`
  already exists at ExpenseForm:124-128). (b) Move the Scan bill / Add photo chip to a compact row directly under the
  amount field. Home FAB "Add expense" then lands one keystroke from typing. No backend.

### H4. After Add, the sheet stays open with a long notice and no "Done"
- `expenses/EntryCard.tsx:243,273-279`.
- Problem: save resets the form and shows `↑ Added “Dinner”, ₹840. Saved on this phone; it uploads when you're online.`
  The sheet remains. First-time users do not know whether to close (X) or press Add again; the message is two sentences
  of sync detail the Home redesign removed elsewhere. For the online case the second sentence is noise.
- Change: after a save, footer shows the short confirmation ("Added Dinner, ₹840") plus two buttons, "Add another" (clears
  the notice, focuses amount) and "Done" (closes). Show the "uploads when you're online" clause only when `app.status` is offline/pending. No backend.

### H5. Group invite does not say what happens next; the better per-person link is two taps away
- `groups/InviteSheet.tsx:31-44`; `groups/PeopleSheet.tsx:190,222`; `groups/GroupScreen.tsx:557-560`.
- Problem: the Invite sheet's copy ("Anyone with the link can join as an editor...") is a warning, not a plan. The joiner
  then lands in WhoAreYou and the owner has to approve (`GroupScreen.tsx:469`). The per-person link ("Invite Asha", no
  owner approval) is the lower-friction path but lives only inside People. Link lifetimes differ (24 h per person,
  "Works until" for the group link) without explanation.
- Change: reorder the sheet: first "Invite someone who is already in the list" (the people with no linked account, each
  with a one-tap Share, reusing `invitePerson` logic), then "Open link for anyone" with the warning and a line "They pick who they are; you confirm." Share message text
  stays. Reuse `claims.ownerIds`/`isLinked` already computed in GroupScreen. No backend.

### H6. Remind: tone chosen blind, no nudge to save payment details
- `groups/GroupScreen.tsx:692-698,333-339`; `settings/SettingsSheet.tsx:384`.
- Problem: three equal-height buttons (Friendly, Wrapping up, Gentle nudge) are shown above a preview that is always the
  Friendly text, so the other two are chosen unseen. When the receiver has no saved handle, the reminder silently has
  no "how to pay" line, which is what makes the reminder useful in an India-first UPI context; nothing tells them.
- Change: make the sheet a preview-first: one primary "Send reminder" (friendly), tone as three `Chip`s above that
  re-render `remind-preview` live (`reminderText(x, tone, handles)` is pure). When `methodsFor(remindHandles, currency)` is empty and I am the receiver, add a
  `Notice` "Add your UPI ID so friends can pay in one tap" with a button opening Settings > Payment details. No backend.

## Medium

### M1. Group screen is not consistent with the new Home
- `groups/GroupScreen.tsx:632-636,590-600,597-600,555-568`; Home FAB at `groups/HomeScreen.tsx:40-65`.
- (a) Add expense is a full-width bar with a top border pinned to the bottom, while Home uses a floating button; two
  different primary-action patterns. Reuse the Home FAB component (same icon-only at font scale 1.6+). Gains ~72 dp of list space.
- (b) The "Balances updated 6:37 PM / Checking for balance updates..." line is always visible; Home dropped it unless the
  refresh failed. Show only `freshness.failed`.
- (c) Meta line "3 people · INR" repeats "Total spent ... · 3 people" in the balance card and the People chip count. Drop
  the people count from the meta line; keep the currency only when it differs from the device default.
- (d) The chip row (People, Invite, Activity, Requests) matches Home chips; keep, but Requests uses a filled button, which
  Home does not do for Inbox (n). Use the same count-badge style as Home's Inbox chip, filled only for a vote needed.
- No backend.

### M2. Expense rows never say what the expense means for you
- `expenses/ExpenseList.tsx:262-310`; per-person math in `domain/allocate.ts:278,297` (`allocate`, `paidAmounts`).
- Problem: a row shows title, total, "Asha paid · Yesterday · by amount". The user must open the expense to learn "was I
  in this, and what do I owe?". Splitwise-style "you lent ₹560 / you owe ₹280 / not involved" is the main reason people scan the list.
- Change: right-align a second line under the amount: "You owe ₹280" (red), "You lent ₹560" (green), "Not involved" (muted).
  Compute with `allocate` + `paidAmounts` for `myParticipantId`, memoized per `ExpenseView`; skip for settlements and when
  unclaimed. Include it in the row's `accessibilityLabel`. No backend. (Cost: one allocate per visible row; FlatList is virtualized.)

### M3. Payment confirmation language is long and repeated three times
- `groups/GroupScreen.tsx:385-389,654-663`; `dashboard/Dashboard.tsx:188-191,211-214`.
- Problem: the same receiver/owner/none branching is explained in the confirm sheet, the post-save notice and the
  waiting list, each with 2 sentences. "Saved on this phone: Asha paid Balu ₹500. Balu has to confirm it before it counts."
  is the correct fact but appears after a sheet that already said it.
- Change: keep the sheet text; make the post-save notice one line ("Sent to Balu to confirm. Undo?") with the Undo
  button first (`undoable`) before OK; the long sentence stays only on the waiting row. Same for owner variant. No backend.

### M4. Payment recorded: no direct path from "I paid" to showing the receiver's pay details
- `dashboard/Dashboard.tsx:94-103`; `domain/payLinks.ts:47`.
- Problem: sender-side "I paid" assumes the sender already paid elsewhere; MoniSplit never says how (handles stay on the
  payee's phone by decision, so no change to that). Still, the sender with a reminder in WhatsApp must find it again.
- Change (within the privacy decision): none in-app. Instead make the receiver's Remind the primary action when I am
  owed (currently equal-weight with Request in app), and word Request in app as "Ask in app" to separate it from a chat reminder. Low-risk wording, no backend.

### M5. Empty states stop at a sentence
- `expenses/ExpenseList.tsx:160-161`; `groups/GroupScreen.tsx:537-547`.
- Problem: a new group shows the balance card ("You're settled up"), an empty "See all payments (Everyone is even)", an
  "All expenses" heading with "No expenses yet. Add the first one, or share a payment confirmation..." and a coach hint
  repeating the same advice. Three places say "add an expense". A new group with only you has no invite prompt.
- Change: when `!liveExpenses.length && active.length <= 1`, replace the empty list text with two buttons: Add the first expense
  and Invite people; hide the CoachHint `firstExpense` and the empty collapsibles ("See all payments", Paid/Share/Balance, Where it went, Spending by day) until there is data. No backend.

### M6. Paste and Inbox have no top Back and mixed button weights
- `capture/PasteScreen.tsx:120-142`; `inbox/InboxScreen.tsx:66-100`; group uses `BackRow` (GroupScreen:584).
- Problem: Back is a quiet button at the bottom of a scroll; on a long Inbox it is far from the thumb's expected top-left.
  Paste shows Paste, Review expense (both primary), then Save to Inbox, Clear, Cancel: five buttons, two primaries.
- Change: use `BackRow` on both. In Paste make Review expense the only primary; Paste becomes a secondary "Paste from clipboard"
  inline with the text field; fold Clear into the field's trailing icon. Inbox: Review primary, Discard as quiet text with the confirm that exists. No backend.

### M7. Settings repeats Share and Contact, and Payment details is under "Everyday" with no state
- `settings/SettingsSheet.tsx:384,400-401,562,576-578`.
- Problem: "Share MoniSplit" appears in Help and information and again in About (with QR); "Contact support" and "Contact us" appear
  three times with different labels. Payment details (needed for UPI reminders, see H6) shows only "Where friends can pay you back"
  with no value, so you cannot tell whether it is set.
- Change: remove the duplicate Share/Contact rows from About (keep QR there); one label "Contact support". Give Payment details
  a `value`: "UPI set" / "Not set" (from `readPayHandles`). No backend.

### M8. Join by code: dead end for paste-in text
- `groups/JoinSheet.tsx:205-229`.
- Problem: the field asks for "Invite link or code" with no Paste button, though Paste screen has one; invitees
  commonly copy the WhatsApp message with the link inside. If the field accepts a whole message (see `domain/joinInput`) say so.
- Change: add a "Paste" chip that reads the clipboard and runs `parseJoinInput`; error copy for an unrecognised paste should name the
  expected shapes ("a monisplit.com link or an 8-digit code"). Verify the parser extracts the link from a full message first. No backend.

## Low

### L1. Filter date fields are typed as text
- `expenses/ExpenseList.tsx:206-208` ("From date (YYYY-MM-DD)"): hostile on a phone, in hi/te especially. Reuse the date picker from
  ExpenseForm (`openDatePicker`) or drop to the period chips already there ("This month", etc.).

### L2. History and Activity wording
- `groups/GroupScreen.tsx:562`, `history/HistorySheet.tsx:94`: the chip says "Activity" while the Settings-era term and sheet footer say
  history ("Everyone in the group can see this history"). Pick one ("Activity") and fix the footer and `Nothing has happened here yet` to "No activity yet."

### L3. RepaymentSheet is a dead-end view
- `expenses/RepaymentSheet.tsx:83-98`: shows who paid whom, amount, date, status and only Delete. Add the status explanation line
  that Dashboard already has for waiting payments (same strings) so the person doesn't need to go back to read it, and show who recorded it (`view.authorship`).

### L4. Hero number weight
- `dashboard/Dashboard.tsx:140`: raw `'800'` weight; use a `weight` token like Home. Also `Dashboard.tsx:222,225` payment rows use
  `fontWeight: '700'` literals; a `weight.bold` token would keep Home and Group in step.

### L5. My spending: no way to open a group from "By group"
- `dashboard/PersonalSpendingSheet.tsx:52`: rows are text; make each a `ListRow` that opens that group (router push to `/group/[id]`). Needs group ids in the
  `result` rows; check `personalSpending` output before committing. No backend.

### L6. Notice area is a single slot
- `groups/GroupScreen.tsx:604-610`: one `notice` state with OK and optionally Undo. A second action overwrites the first, including a still-undoable
  payment. Auto-dismiss info/good notices after ~8 s unless `undoable`; keep bad ones. No backend.

## Suggested order (smallest first, highest return)
1. H3 + H4 (Add expense open/finish loop, ~1 PR, tests: `entry` testIDs unchanged).
2. H1 + H2 (dashboard top part; keep `section-settle` and `section-people` testIDs).
3. H6 + M7 (reminder preview, payment details state).
4. M1 + M5 (group screen consistency, empty state).
5. H5 + M8 (invite/join).
6. M2 (row "you owe / you lent"), then the Low list.

## Backend needs
None of the above needs a worker change. Possible later: a "last reminded" marker per transfer (to disable a repeat Remind for 24 h)
would be local-only in AsyncStorage (add to `docs/DATA_INVENTORY.md`) or a worker field if it should show on the other phones.

## Notes for hi/te
Every new string above (Your payments, Add another, Done, Ask in app, Paste, Not set, No activity yet) needs en/hi/te entries in
`src/i18n/resources.json`; hi/te need native review as with earlier PRs. Longer Telugu labels: check the H3 scan row and the H1 buttons at font scale 1.3.
