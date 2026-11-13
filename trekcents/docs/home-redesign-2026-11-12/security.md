# Home redesign: security and privacy review (2026-11-12)

Scope: Home (`src/features/groups/HomeScreen.tsx`), its cards and sheets, the join deep link, recent-group state,
My spending. Ranked by severity. **E** = existing issue on main; **R** = requirement for the redesign.
No critical or high findings: the server already treats invites and access with care (see "Verified good" below).

## 1. Medium (E): app-switcher snapshot shows Home amounts unless app lock is on
- The only privacy cover is in `src/security/AppLockGate.tsx:53`: `setShielded(s !== 'active' && enabledRef.current)`.
  With app lock off (the default), the recents/app-switcher thumbnail shows the first screen as it is, i.e. the
  title-size "You get back USD 707.76" hero (`GroupCard.tsx:61-68`, screenshot `before-top.png`).
- No `expo-screen-capture` / FLAG_SECURE anywhere in `src/` (grep), so nothing else covers it.
- Fix (small, app only): always raise the shield when not active, independent of the lock, i.e. drop
  `&& enabledRef.current` from the shield (keep relock logic gated). `Sheet.tsx:56-59` already hides sheet content
  while `concealed`, so open sheets (My spending, join preview) are covered too.
- Unverified: on Android, AppState goes to `background` at onPause and the JS re-render can land after the
  recents thumbnail is taken. Device check needed on SM-S948U1 with lock on today; if it races, a native
  `FLAG_SECURE` toggle only while backgrounded is the fallback (not always on: see 4).

## 2. Medium (R): the overall balance summary must not mix sample, revoked or different-currency groups
- Home merges two sources into one list: the phone's sample account and the signed-in account
  (`HomeScreen.tsx:45-51`, `homeCards(SAMPLE_UID)` + `homeCards(a.uid)`). Cloud samples are real server groups
  told apart only by id prefix (`sampleGroup.ts:12`, `isCloudSample = startsWith('sample-')`) and carry
  fake "You get back" numbers from the seed plan.
- A naive "you are owed X overall" built from `all` would add sample money to real money and add USD to INR.
- Requirements for the summary:
  - Exclude `isSample(id)` and `isCloudSample(id)` groups (same filter as `hasGroup`, `HomeScreen.tsx:100`, which
    today forgets `isCloudSample`).
  - Exclude `revoked` cards (`groups.ts:165` already nulls their balance; keep it that way).
  - One line per currency, never summed across currencies (same rule as `PersonalSpendingSheet.tsx:1-2`).
  - Use `myBalanceMinor` only; when it is null (not linked to a person) say so, don't show the group total as "yours".
  - Decide and state whether archived groups count (money owed in an archived group is still owed; suggest yes,
    with a note).

## 3. Medium (R): "needs your attention" items must not confirm money from Home in one tap
- Confirming a received payment or an owner confirming someone else's payment changes everyone's balances.
  In the group screen both are guarded: `ConfirmSheet` with payer, receiver and amount (`GroupScreen.tsx:651-669`)
  and an armed second tap for owner confirms (`GroupScreen.tsx:429-440`, `ownerArmed`).
- Requirement: an attention row on Home opens the group at that payment (or the same `ConfirmSheet` text);
  no inline "Confirm" button on Home. The row must name group, payer and amount so the person knows what they open.
- Counts must stay per account: today they come from `repo.pendingGroupChanges(uid, groupId)` (`groups.ts:153`)
  through the uid-keyed `useLive`; reuse that, don't add a second store.

## 4. Low (R): a "hide amounts" toggle is proportionate; screenshot blocking is not
- Proportionate: an optional, per-phone, default-off "Hide amounts on Home" that masks the summary, card hero
  and card total (`GroupCard.tsx:63,66,78`) with a tap-to-reveal. Cheap, no backend, helps shoulder-surfing on
  the screen that opens first. It must also mask the screen-reader label, which reads the total and position
  aloud (`GroupCard.tsx:41`). Store it like other UI prefs and list it in `docs/DATA_INVENTORY.md` (AGENTS.md rule).
- Not proportionate: always-on FLAG_SECURE / screenshot blocking. Sharing a balance screenshot to the group chat
  is a normal use; blocking it breaks that and gives no real protection (a second phone's camera).
- Note the `latest` line shows an expense description (`GroupCard.tsx:36,82-84`), e.g. "Pharmacy". Hide-amounts
  need not hide it, but don't promote it to the summary area.

## 5. Low (E, backend): old 8-character codes join with no group name shown first
- Invite links get a preview (group, people count, inviter, role, expiry) before the Join tap
  (`JoinSheet.tsx:121-160`, server `invites.ts:157-185`). Old codes (`joinInput.ts:25`) go straight to a generic
  "Join with an older code?" sheet (`JoinSheet.tsx:182-199`) and the server grants editor on redeem
  (`invites.ts:260-288`). A mistyped code that hits another group joins it as editor.
- Fixing it needs a legacy preview endpoint on the worker (backend work, flagged, not for this redesign).
  Keyspace 36^8 plus join limits 10/h per uid, 30/h per IP (`worker/src/command.ts:87-88`) make guessing impractical.

## 6. Low (E): "blind" join fallback is still reachable
- `JoinSheet.tsx:90-92`: a preview answering `INVALID_ARGUMENT` opens "Join this group? We couldn't look up this
  invite's group". The worker has `v2PreviewInvite` (`worker/src/index.ts:56`), so today that path is reached
  only by a malformed token from a crafted `monisplit://join/<x>` link, and the redeem then fails. Harmless but
  it trains people to join without a name. Suggest: treat it as an invalid link. Not blocking.

## 7. Low (E): "Delete sample group" is one tap with no confirmation
- `HomeScreen.tsx:257` calls `deleteSample` directly; it deletes on the server and discards pending changes
  (`sampleGroup.ts:101-105`). Blast radius is small: the worker refuses to delete a group with other members
  (`worker/src/groupDeletion.ts:61`). R: if the ⋯ menu is redesigned, put this behind the same `ConfirmSheet` as
  remove, and give "Remove from this phone" / "Delete sample" a destructive tone (today `tone="secondary"`,
  `HomeScreen.tsx:254,257`).

## 8. Low (R): group and inviter names are untrusted text
- The join preview title is `Join "{groupName}"?` and shows `Invited by {name}` (`JoinSheet.tsx:127,144`); both
  are chosen by other users. React Native `Text` doesn't interpret markup, so no injection, but a name like
  "MoniSplit Support - verify UPI" is a social-engineering lever. R: keep names visually inside quotes / a card,
  clamp to 2 lines (`numberOfLines`), never place them next to app-official badges or in the summary header copy.

## Requirements carried into the redesign (keep what works today)
- Deep link never joins by itself: `src/app/join/[token].tsx` redirects to Home with `join`, the sheet previews,
  and joining needs the "Join" tap (`JoinSheet.tsx:96-105,133-138`). Keep the compact action row's "Join with code"
  opening this same `JoinSheet`; no auto-redeem, no "join as you paste".
- Don't preview on every keystroke: preview is limited to 30/h per uid, 60/h per IP (`command.ts:90-91`); live
  lookup would hit RATE_LIMITED and become a lookup oracle. Preview only on submit or link open.
- Keep the generic error: unknown, expired, revoked and used-up invites all return `INVITE_INVALID`
  (`invites.ts:21,163,175-179`), shown as "expired or was turned off" (`session.ts:102`). Don't add a
  "no such group" message. `ACCESS_REVOKED` is shown only to an account that was in the group (fine).
- Remove from phone keeps its two-step confirm, and a second explicit step when changes haven't uploaded
  (`RemoveFromPhone.tsx:55-89`, `groups.ts:249-263`). Archive and pin stay one tap (reversible, per phone).
- Any new Home data (summary, attention list, cached first paint) is read through `useLive`, which keys every
  result on `app.db` + `app.uid` and returns nothing for a different account (`AppData.tsx:92-112`). No
  module-level or AsyncStorage cache of balances; if one is added for fast first paint, key it by uid, add it to
  `DATA_INVENTORY.md`, and clear it in `clearShareState`/wipe.

## Verified good (no action)
- Sign-out / account switch wipes every SQLite table, sample data included (`src/data/wipe.ts:10-12,113`), and
  clears recent group, merchant memory and the iOS share snapshot (`src/share/state.ts:173-178`).
- Recent group is stored with its uid and ignored for another account (`state.ts:49-53,59-61`).
- Feed freshness is per account (`AppData.tsx:121`); the iOS share snapshot has names only, no amounts
  (`groups.ts:124-136`).
- Revoked groups show no position (`groups.ts:165`, `homePosition.ts:7`) and can't be opened (`HomeScreen.tsx:126`).
- Sentry drops all breadcrumbs, incl. navigation that would carry `join` tokens (`src/security/sentryScrub.ts:74`).
