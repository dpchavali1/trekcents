# App screens beyond Home: security and privacy review (2026-11-12)

Scope: group screen actions (invites, view-only links, people, membership, owner), payments (UPI pay lines,
mark paid, confirm received, owner confirm), share intent / paste / bank-SMS parsing, receipts and scan, Inbox,
Settings (sign-out, delete account, app lock, export), deep links in `src/app/`. Home is in
`docs/home-redesign-2026-11-12/security.md` and not repeated. **E** = existing on main; **S** = suggested change.
No critical or high findings. Owner decision kept: a payer-left payment stays changeable by its receiver
(`docs/PROCESS_HARDENING_PLAN.md:12`); not flagged.

## 1. Medium (E): group invite links can't be seen or turned off in the app, and "Make a new link" adds one
- `InviteSheet.tsx:20-27` only creates. "Make a new link" (`InviteSheet.tsx:40`) calls `create()` again and drops
  the old link from view without revoking it, so both stay live: editor role, default 10 uses, 7 days
  (`src/domain/groupCommands.ts:18-22`; editors can make them too, `worker/src/invites.ts:36`).
- The app has no list or revoke for group invites. `revokeInvite` is used only for one-person links
  (`PeopleSheet.tsx:187`); the list exists only on web (`web/src/routes/Members.tsx`). A link posted in the wrong
  chat lets up to 10 strangers join as editors for a week, and from the phone the only fix is removing them afterwards.
- S: (a) in `InviteSheet`, keep the last `inviteId` and revoke it when "Make a new link" is tapped, same as
  `PeopleSheet.tsx:178-188`. (b) Add an "Active invite links" list with Revoke + confirm, copying the
  `GuestLinkSheet.tsx:119-137` pattern (`actions.revokeInvite` already exists, `src/data/groupActions.ts:217`).
  (c) Change the copy at `InviteSheet.tsx:32` to "…until it expires or you turn it off".

## 2. Medium (E, needs an owner decision): any editor can publish the full group report with one tap from Export
- `ExportSheet.tsx:41-57`: "Share with view-only link" reuses or creates a 30-day guest link
  (`GUEST_LINK_DAYS = 30`, `ExportSheet.tsx:16`) and opens the share sheet. The worker allows any WRITE member
  (`worker/src/guestLinks.ts:39`). The link shows every expense description, payer and split to anyone holding it.
- The only warning here is "Names and expenses are included" (`ExportSheet.tsx:64`). The dedicated sheet says much
  more (`GuestLinkSheet.tsx:105-107`: anyone with the link, full report, until expiry or revoke). Other members are
  not told a public link exists.
- S: before creating a *new* link from Export, show the `GuestLinkSheet` warning and expiry in a `ConfirmSheet`
  (reusing a held link can stay one tap). Owner to decide: owner-only creation, or a group feed/audit line
  "X made a view-only link" visible to members. Existing mitigation: leaving/removal revokes the person's links
  (`docs/DATA_INVENTORY.md:49`).

## 3. Low (E): "Confirm received" and "Not received" are one tap
- `Dashboard.tsx:168-176` sends the answer at once. The row names payer and amount (`Dashboard.tsx:167`) and the
  accessibility label repeats both, so the choice is informed. A confirm changes balances; a mis-tap "Not received"
  tells the payer their payment was refused.
- Not verified whether an undo follows a confirm. S: if not, add the same "Undo" notice that "Mark as paid" has, or
  arm "Not received" like the owner confirm (`GroupScreen.tsx:473-483`). No confirm sheet needed for the receiver.

## 4. Low (E): Sentry text scrub misses UPI IDs and account/phone numbers
- `sentryScrub.ts:6` masks e-mails only when the domain has a dot, so `name@okhdfcbank` passes; there is no long-
  digit rule. `diagnostics.ts:98-101` already has `LONG_NUMBER` and `HANDLE` for OCR logs.
- No code path was found that throws with a VPA or SMS text in the message (handles are validated, parser errors are
  codes), so this is defense in depth. S: move `HANDLE` and `LONG_NUMBER` into `scrubText` and add a test with a
  bank-SMS line and a VPA.

## 5. Low (E): the trip PDF outlives an account switch
- `tripPdf.ts:6` writes via `Print.printToFileAsync` into the app cache. Switch cleanup removes only
  `MoniSplit-*.csv` (`shareFile.ts:4`) and the share review/import dirs (`shareCache.ts:46-49`;
  `switchDeps.ts:35-37`). The PDF (names, balances, payments) stays until the OS clears it.
- "Delete data on this phone" (`SettingsSheet.tsx:289-299`) also skips CSV/OCR/share cache sweeps (same account,
  lower risk). S: delete `uri` after `shareAsync` settles, and sweep the expo-print folder in `nativeSwitchDeps.cleanup`.
  Add the PDF to `docs/DATA_INVENTORY.md`.

## 6. Low (E): approving a "this is me" claim gives little to check
- `PeopleSheet.tsx:260-271`: the owner sees "{name} says they are {X}" (name = the person they are linked to now,
  `useClaims.ts:69-71`) or "A member who joined {day}". Approving gives that account X's balance and X's right to
  confirm payments sent to X. The warning at `PeopleSheet.tsx:268` helps.
- S: always show the join day, and if the server can send it, the sign-in type (Google/Apple/e-mail). Keep one tap.

## 7. Info (E): iOS opens invites through a custom scheme
- Android hands off with an `intent:` URL pinned to the package (`worker/src/joinPage.ts:12`); iOS uses
  `monisplit://join/<token>` (`joinPage.ts:10`), which another app could also register. The token is already in
  the shared https link, so the extra risk is small. Universal Links can come later; no action now.

## Verified good (no action)
- UPI pay lines: the handle must match `payLinks.ts:17` (no `&`, `?`, spaces); every UPI parameter is
  `encodeURIComponent`-ed and `cu=INR` is fixed (`payLinks.ts:51`); the amount is the computed transfer in minor
  units, not typed text; UPI is offered only for INR groups (`payLinks.ts:12,30-33`); pay lines are added only when
  you are the receiver (`GroupScreen.tsx:334`). Handles stay on the phone and are erased on switch (`payHandles.ts:4`,
  `switchDeps.ts:33`). MoniSplit never opens a `upi://` intent itself; it only shares text.
- Money and membership actions are confirmed: payment `ConfirmSheet` with payer, receiver, amount and who must confirm
  (`GroupScreen.tsx:651-669`); owner confirm is armed (`GroupScreen.tsx:473-483`); remove person
  (`PeopleSheet.tsx:292-305`); leave/remove shows balance and plan first (`MembershipSheet.tsx:107-193`); owner
  hand-over needs a pick then a danger button (`TransferOwnerSheet.tsx:37-39`); guest-link revoke is two-step
  (`GuestLinkSheet.tsx:126-134`); delete account needs typed DELETE (`SettingsSheet.tsx:313`).
- Sign-out ends the server session first and keeps you signed in if offline (`SettingsSheet.tsx:276-283`). It then
  wipes SQLite, receipts, drafts, pay handles, guest-link URLs and share state, and fails closed
  (`switchDeps.ts:23-41`). App lock is cleared with the data (`SettingsSheet.tsx:287`).
- Share intent is treated as hostile: one payload, size caps, unsafe schemes and `..` paths refused, links never
  fetched (`sanitize.ts:19-60`). The iOS envelope is schema-, TTL- and id-checked and bound to a salted uid hash
  (`envelope.ts:46-80`, `ownerBinding.ts:1-31`). The share screen waits for app lock (`ShareImportScreen.tsx:131`)
  and offers only writable, non-revoked groups (`ShareImportScreen.tsx:280,302`).
- Paste reads the clipboard only on an explicit tap (`PasteScreen.tsx:37-41`). OTP, refund, credit and card-bill texts
  are not saved (`PasteScreen.tsx:60-64`). Only drafts are kept, not the raw text (`PasteScreen.tsx:66`).
- Inbox drafts are scoped by owner uid. Another account's id from `monisplit://inbox/<id>` is simply not found
  (`captureDrafts.ts:7`, `InboxReviewScreen.tsx:33-36`), and review waits for the lock.
- Deep links never act on their own: `group/[id]` only opens a screen and an entry sheet (`src/app/group/[id].tsx:6`);
  `scan` picks only writable groups (`src/app/scan.tsx:18`); unknown `monisplit://` hosts fall through
  (`+native-intent.ts:11-15`); join still needs a tap.
- Receipts and captures are re-encoded, which drops EXIF/GPS (`receiptFiles.ts:28-32`, `captureFiles.ts:24`). Reading
  a receipt takes a live session plus READ access (`worker/src/receipts.ts:121-127`). Uploads use short-lived HMAC
  capabilities (`receipts.ts:116-118`).
- The app writes to the clipboard only for support diagnostics (no names/emails/tokens, `supportInfo.ts:3`) and for a
  summary the user has previewed (`ExportSheet.tsx:65-67`). Invite and guest links are shown as selectable text and
  never copied automatically.
- Crash reports have no breadcrumbs, PII, screenshots or view hierarchy (`src/observability/sentry.ts:12-24`) and keep
  only an allowlist of fields (`sentryScrub.ts:44-71`). Push text is generic and phones release their old binding
  (`worker/src/push.ts:45-47,243-251`).
- Android Auto Backup includes only shared prefs minus SecureStore (expo-secure-store backup rules), so SQLite and
  AsyncStorage (pay handles, drafts) are not uploaded.
- The PDF/HTML export escapes every value (`src/domain/printableHtml.ts:8`).
