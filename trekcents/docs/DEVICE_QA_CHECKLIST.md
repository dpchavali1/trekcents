# Device QA checklist (real phones)

Context: follows the 2026-10-11 review (docs/APP_REVIEW_2026-10-11.md). All 11 findings are fixed, deployed to staging and production, and covered by automated tests. Automated mocks do not establish the results below; run them on real hardware with a release or preview build (not Expo Go). Prefer staging (https://staging.monisplit.com) with a preview build pointed at it.

Setup: one iPhone and one Android phone (A, B), plus the web app in a browser (W). Record pass/fail and notes next to each item.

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

### 4a. UX 9+ Gate P1 pass (docs/UX_9PLUS_PHASE0_AUDIT.md, slice 1h)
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

## Known gaps / not covered here
- Staging Google OAuth client not set up (staging shows "Google sign-in is not set up").
- Expo SDK 58 upgrade pending (clears last bundled advisory, decode-uri-component via expo-router).
- An expense dated on or before a leaver's boundary, added later, still includes them (documented limitation of finding 1 fix).

## Per-person invites (docs/PER_PERSON_INVITES_DESIGN.md)
- Owner: People sheet, tap "Invite {name}" on an unclaimed person; the share sheet opens with a link. Tap again ("Send {name} a new link"): the old link no longer works.
- Second phone: open the link, see "You are joining as {name}", tap Join; it is linked at once with no approval, and the owner gets a generic "Someone joined your group." push.
- A third phone opening the used link gets "invalid"; an owner can unlink a mistaken join while the person's balance is zero.
