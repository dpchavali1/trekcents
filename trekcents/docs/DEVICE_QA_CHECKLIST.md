# Device QA checklist (real phones)

Context: follows the 2026-10-11 app review (removed from docs/; in git history). All 11 findings are fixed, deployed to staging and production, and covered by automated tests. Automated mocks do not establish the results below; run them on real hardware with a release or preview build (not Expo Go). Prefer staging (https://staging.monisplit.com) with a preview build pointed at it.

Setup: one iPhone and one Android phone (A, B), plus the web app in a browser (W).

## How results are recorded (required before a store release)

A release ships only after a run of this checklist against the exact builds being uploaded is recorded in
"Release runs" below. Ticking a box with no run behind it is not a result.

- One run per build pair. Header: date, app version + build (Android versionCode, iOS build), source commit, API
  (prod or staging), and each device's model + OS version.
- One row per item run: section/item, expected, result (`pass` / `fail` / `blocked` / `not run`), and evidence (note,
  screenshot path) or the issue/PR filed for a failure.
- A passing automated test (mocks, jsdom, worker tests) is never a device result; leave the item `not run`.
- Items that need a forced storage or filesystem failure are run on a debug build with the dev-only fault switch
  (Settings > Data and sync, debug builds only; docs/PROCESS_HARDENING_PLAN.md step 5); a failure the switch can't
  force stays `blocked`. Do not mark them passed because the normal path worked.
- Minimum for every release: section 7, plus any section whose feature changed since the last recorded run.

## 1. Leaving a group and removing a person (findings 1-3)
- [ ] A pays 300.00 split automatically among 4 people; B repays 75.00 (B's balance is zero). B leaves. Balances for everyone are unchanged afterwards.
- [ ] Owner removes a named, unclaimed person. A new automatic expense excludes them; earlier costs still include them.
- [ ] A member who owes money cannot leave and cannot unlink themselves to leave (clear "balance not zero" message).
- [ ] Owner cannot unlink or reassign someone who owes; at zero balance a mistaken link can be corrected.

## 2. Approvals (findings 4-6, 10)
- [ ] Turn approval on. Edit an expense on A (change amount, payer, date). B's request screen shows before/after values and each person's share/balance change.
- [ ] Change a person's join date with approval on: it becomes a request, not a direct change. Renames stay direct.
- [ ] Approve on B: change applies. Reject: nothing changes.
- [ ] Placeholder claims their name while a request is pending: request goes stale and must be re-sent.
- [ ] (Web) Edit an expense with a new photo while approval is on; open the Requests inbox; after approval the photo uploads and shows.
- [ ] Owner-transfer request names the successor on mobile.

## 3. Recovery on a second phone (findings 7, 9)
- [ ] Create a recovery code on A; recover the account on B.
- [ ] A (old phone) is signed out and cannot read or write after its token would expire / on next call.
- [ ] A pending vote held by the account before recovery can be answered from B.
- [ ] Web owner active on web but not on phone is NOT treated as absent for ownership takeover (14 days).

## 4. Accessibility and large text (finding 11)
- [ ] OS large text / Android font scale at max: no clipped or overlapping controls on main screens, sheets, approvals.
- [ ] VoiceOver (iOS) and TalkBack (Android): all controls announced with sensible names; text-size buttons read "A- Smaller text" / "A+ Larger text".
- [ ] Voice Control (iOS): "tap A plus" style commands activate the text-size buttons.
- [ ] Hindi and Telugu: spot-check new approval/review strings with a native speaker.

### 4a. UX 9+ Gate P1 pass (UX 9+ Phase 0 audit, slice 1h)
Devices: one low-end Android (smallest screen you have, 360x640 if possible) and one iPhone. Run each row at default text, then at max OS text. Screenshot only failures. Fixes go in as small patches.
- [ ] Home, empty: "Create your first group" button is inside the empty card and reachable without clipping at max text.
- [ ] Home, with a group: first-group coach line wraps, close button (44pt target) works, and it never pushes New group / Join below the fold on 360x640.
- [ ] Group, empty: first-expense coach sits below any notice and above the summary; "Add the first expense" still visible; bottom "Add expense" bar not covered.
- [ ] Group: balance hero is above the Invite / People / Requests / Activity strip; still readable at max text.
- [ ] Add one manual expense, close the card: the screenshot-tip coach appears once, dismiss it, reopen the group: gone. Same for the other two coaches after a force-quit.
- [ ] A coach never shows with a save notice, a recurring-due notice, the "which one is you" prompt, or an incoming request on screen.
- [ ] Settings, Data and sync: "Copy support diagnostics" copies; paste shows no names, amounts or emails.
- [ ] TalkBack / VoiceOver: each coach is announced once as a live region, "Dismiss tip" is reachable; balance hero reads as one label.
- [ ] Hindi and Telugu: coach lines, empty-state CTA and diagnostics row do not truncate or overlap. Native-speaker read of the four coach strings ("Tap your group...", "Add what you paid for...", "Tip: share a payment screenshot...", "Dismiss tip").
- [ ] Landscape: Home and group screens scroll; bottom Add expense bar and the entry sheet stay usable.
- [ ] Android predictive back: closes sheets first, then leaves the group; never exits the app from a sheet.
- [ ] Share a payment screenshot from another app: still reaches the one-tap card in 2 taps or fewer (also covered by `scripts/maestro-smoke.sh`).

## 5. Push notifications
- [ ] Join push: owner gets notified when someone joins.
- [ ] Expense edit/delete/restore push goes to the author and linked payer, not the actor.
- [ ] Notification tap opens the right group.
- [ ] Behaviour with notifications disabled in OS settings (no crash, app still works).

## 6. Other release-build checks from the review
- [ ] Biometric/PIN lock prompts; app-switcher privacy screen hides content.
- [ ] Interrupted receipt photo upload (airplane mode mid-upload) recovers on reconnect.
- [ ] Reinstall + recovery flow.
- [ ] Web sign-in by emailed code on production and staging; Google sign-in on production.

## 7. Interruptions, deletion and cross-device state (11-08 review, every release)
Each item lists what it establishes. "Slow" means throttle the network (Android developer options / iOS Network Link
Conditioner "Very Bad Network") so the step is still in flight when you act.
- [ ] Switch accounts during a slow operation: start saving an expense with a photo on A as account X, switch to
  account Y before it finishes. Nothing from X's save (expense, photo, error banner) appears under Y, and Y is not
  signed out. *Old work cannot continue as the new account.*
- [ ] (Web) Start a Splitwise CSV import, sign out and in as another account mid-import. The import stops with
  "Import stopped: N added…"; no rows land in the second account (#118).
- [ ] Delete the account on A, force-quit the app while it is erasing, reopen. Only "Your account was deleted" +
  "Erase now" shows until the erase finishes; no group, expense or Inbox content appears first (#120).
- [ ] Debug build only (`pnpm exec expo run:android` / Xcode Debug; the switch does not exist in release builds): server
  deletion succeeds but local erase fails. Settings > Data and sync > "Developer: fault switch", tap until "Fail next 2
  erases", then delete the account. Only the erase gate shows; the first "Erase now" says it still couldn't erase; the
  second opens the app signed out. Record the build as a debug build in the run header.
- [ ] Debug build only: the erase fails again at launch. Fault switch to "Fail next 2 erases", delete the account; when
  the erase gate shows, do not tap "Erase now" — force-quit and reopen (the count is kept across restarts). The app
  opens on the erase gate ("Your account was deleted" + "Erase now"), not the "couldn't start" error screen, with no
  group, expense or Inbox content first. "Erase now" then opens the app signed out; the switch shows "Erase works
  normally".
- [ ] Record a payment from A to B, B confirms, settle up, B leaves. Every remaining member's balance is unchanged
  after B leaves. Then try to edit or delete that payment, directly and through a request: both are refused (#117).
- [ ] With approval on, approve a change on B; A (and W) show the same expense, balances and request status after
  refresh, with no duplicate expense or payment. *Both clients converge on the same financial state.*
- [ ] Owner-assisted confirm: receiver does not answer for 2 days; owner confirms. Balances match a receiver
  confirmation; note what the request and activity show about the owner confirming for the receiver (#116; the
  server audits it as `REQUEST_OWNER_CONFIRMED`).
- [ ] Interrupt a receipt upload (airplane mode mid-upload, then force-quit), reopen and reconnect. The photo ends up
  on the right expense under the right account, once; it is not lost and not attached elsewhere.
- [ ] Delete an account that had a pending approval in a shared group. On the other phone the request and history
  show "Former member", not the real name (#119).
- [ ] Large text at max + VoiceOver / TalkBack through: payment confirmation, owner-assisted confirm, the erase gate,
  and account recovery. Every control is reachable and announced; nothing is clipped.
- [ ] Help: the share-privacy topic shows the Save-for-later line (#121). hi/te strings for #120/#121 are drafts:
  native-speaker read.

## Release runs

Newest first. Copy the template for each build pair you test.

### Template
Date · version/build (Android vc / iOS build) · commit · API · A: model, OS · B: model, OS · W: browser

| Item | Expected | Result | Evidence / issue |
|------|----------|--------|------------------|
| 7.1 switch during slow save | no X data under Y; Y stays signed in | not run | |

### 2026-11-08 · 1.0.0 (Android vc 9 / iOS build 2) · 9dc3d84 · prod
A: SM-S948U1 (Android, OS version not recorded) · B: HV iPhone 13 Pro Max (iOS, OS version not recorded) · W: —

Builds installed 11-08 (docs/APP_WEB_LOGIC_POLICY_REVIEW_2026-11-08_PROGRESS.md). No items run yet.

## Known gaps / not covered here
- Staging Google OAuth client not set up (staging shows "Google sign-in is not set up").
- Expo SDK 58 upgrade is done (`expo` ~58.0.16); whether it cleared the decode-uri-component advisory has not been
  rechecked.
- The dev-only fault switch (`src/data/faultSwitch.ts`) covers only the account-data erase and only debug builds.
- An expense dated on or before a leaver's boundary, added later, still includes them (documented limitation of finding 1 fix).

## Per-person invites (docs/PER_PERSON_INVITES_DESIGN.md)
- Owner: People sheet, tap "Invite {name}" on an unclaimed person; the share sheet opens with a link. Tap again ("Send {name} a new link"): the old link no longer works.
- Second phone: open the link, see "You are joining as {name}", tap Join; it is linked at once with no approval, and the owner gets a generic "Someone joined your group." push.
- A third phone opening the used link gets "invalid"; an owner can unlink a mistaken join while the person's balance is zero.
