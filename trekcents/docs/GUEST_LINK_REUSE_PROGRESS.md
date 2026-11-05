# View-only link reuse and limit fixes — progress

Branch `feat/guest-link-reuse`. Started 2026-11-05.

## Problem

- "Share with view-only link" (app `ExportSheet`, web `ExportPanel`) creates a new link on every press. The group
  allows 5 active links (`GUEST_LINK_LIMITS.maxActive`, counted per group, not per member), so a few shares fill it.
- The server keeps only a hash of each token, so a link can't be shown again.
- At the limit the server throws `INVALID_ARGUMENT`; the app shows "Something in the request was not valid.", the
  web "Could not save. Check your connection…". Non-owners can't see or revoke others' links.
- A removed/departed member's links stop opening (guestPage joins access) but still count toward the 5, and revive
  if the member is invited again (invite clears `access.revoked_at`).

## Plan

Worker
- [x] a. `membership.ts` `departure()` (leave/remove/delete): revoke the departing member's guest links.
- [x] b. `guestLinks.ts` count queries: count only links whose creator still has access (covers rows from before a).
- [x] c. Limit error → `resource-exhausted` / `LIMIT_REACHED`.

App
- [x] d. `src/data/guestLinkStore.ts`: full link kept in SecureStore, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, keyed by
      uid + group, with an index key so sign-out can clear all. Pruned to the server's live list on every read.
- [x] e. `GuestLinkSheet`: remember on create; "Share again" on live links this phone holds; limit message by role.
- [x] f. `ExportSheet`: reuse a stored live link with ≥ 7 days left, else create + remember; limit message.
- [x] g. Clear the store on Sign out, Reset and Remove data (`SettingsSheet.wipe`).

Web
- [x] h. `GuestLinkPanel` / `ExportPanel`: `LIMIT_REACHED` message (owner: revoke one; member: ask the owner).
      The web does not store links (browser storage isn't a keystore).

## Status

All of a–h done and tested locally (app jest 2158, node 8, worker 529, web 386; tsc and lint clean). Still to do:
- Deploy the Worker first: old app builds then show "This group has reached its limit." at the cap (better than
  today's "Something in the request was not valid.").
- Device check: create a link, close and reopen the sheet → "Share again"; share from Share and export twice → one
  link; Sign out → sign in → no "Share again". On iOS, also after uninstall/reinstall (Keychain may survive; it must
  still only show links the server lists as live and mine).
- hi/te wording check for the 5 new strings (app) and 2 (web).
- Not done: the web still makes a new link per "Copy with view-only link" (no keystore in the browser; a per-tab
  in-memory cache would be the safe option if wanted).

## Security decisions

- Lifetime unchanged: 30 days from creation (server max 90). Reuse never extends a link; a link with < 7 days left
  is not reused, so recipients aren't handed one about to die.
- On device: Keychain/Keystore, this-device-only (no iCloud Keychain sync, no restore onto another phone; Expo
  already excludes SecureStore from Android Auto Backup). Holding the link on the phone exposes nothing the signed-in
  app doesn't already show; it is cleared on sign-out/reset/remove-data, and scoped by uid.
- iOS Keychain can survive an uninstall; a leftover entry is only readable by this app, for the same uid, and is
  pruned against the server list (revoked/expired/foreign links are dropped, never shown).
- Revoking still works as before and is the way to cut access; a stored copy of a revoked link is pruned.
