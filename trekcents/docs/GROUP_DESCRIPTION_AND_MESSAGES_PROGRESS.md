# Group description + action messages: progress

Plan: docs/GROUP_DESCRIPTION_AND_MESSAGES_PLAN.md (PR #212). The owner accepted every recommendation on 2026-11-14.

## PRs
- #212: plan (docs only).
- #213 M1, branch `m1-error-reasons` (off main): worker `details.reason` + `cloudErrorMessage(code, reason)`.
- #214 M2, branch `m2-leave-and-ownership-messages` (stacked on M1): the Leave preview lists every blocker, Delete group when the owner is alone, handover text, the delete-account message names the groups.
- #215 M3, branch `m3-silent-failures-and-confirmations` (stacked on M2): fixes silent failures and adds confirmations.
- D1 #216, branch `d1-group-description-worker`: merged 2026-11-14 (4affef7), worker deployed.
  - `normalizeDescription` / `description()` in `src/domain/groupCommands.ts` (3 lines, 200 characters), `parseSetGroupDescription`.
  - Worker `setGroupDescription` (owner only) + route `v2SetGroupDescription`; audit `GROUP_DESCRIPTION_CHANGED`.
  - History `groupEvents: 2` (an old app's `true` gets renames only); historyModel lines with hi/te.
  - Tests: `worker/test/group-description.test.ts`; `mutation-audit.test.ts` covers the new command (owner-only list too).
  - Docs: DATA_INVENTORY, MUTATION_AUDIT, PRIVACY_POLICY.
  - **Deploy the worker before any app that sends `groupEvents: 2` or `description`.** An old worker rejects both.
- D2a (app), #217: merged 2026-11-14 (d30cf1a), verified locally (CI blocked by Actions billing).
  - Create: optional "What is this group for?" field (`CreateGroupSheet`, `validateGroupForm.descriptionError`); local groups keep it too.
  - Group screen: description under the name; owner-only "Add a description" / "Edit description" in More (`EditDescriptionSheet`), also on phone-only groups (written straight to the phone).
  - History asks `groupEvents: 2`. Home search matches the description (not shown on cards).
  - Join preview shows it; worker `v2PreviewInvite` now returns `description` (additive, old apps ignore it; needs a worker deploy to appear).
  - PRIVACY_POLICY: invite preview sentence. Tests: `tests/ui/groupDescription.test.tsx`, worker preview case.
- D2b (web) #218: merged 2026-11-14 (eb8e0aa), verified locally. #219 (8781176): DATA_INVENTORY lists invite holders as readers of the name and description (review of #217).
  - Create: optional "What is this group for? (optional)" textarea (`Home.tsx`); `prepareCreateGroup` sends the normalized description, none when blank; over 3 lines or 200 characters blocks Create.
  - Group page: description under the name (`.group-description`, keeps line breaks); owner-only "Add a description" / "Edit description" (`EditDescription.tsx`, `setGroupDescription` in `groups/membership.ts`); blank sends `null`. No notification.
  - Home search matches the description (not shown on cards). Join preview shows it (needs the worker deploy from D2a).
  - No new strings: all reuse the app table, which web falls back to. Web shows no group history, so no `groupEvents` change.
  - Tests: `web/test/group-description.test.tsx`; create + join preview cases in `join.test.tsx`; search case in `pins-payme.test.tsx`. Web 460 tests pass.
- Web parity for M1/M2 messages: #221 merged 2026-11-14 (2a439c3), verified locally; web prod deploy pending.
  - M1: `ApiError.reason` from `details.reason`; `serverMessage()` shows `reasonMessage(reason)` from `src/data/session.ts`, else the code text. No answer (fetch failed/timeout): offline uses `cloudErrorMessage('OFFLINE')`, otherwise `NOT_CONFIRMED`; preview loads pass `read` and keep the old wording.
  - M2: Leave/Remove preview lists every blocker with the app's texts (intro line, owner not removable, only owner/nobody else/Delete group with second tap, open requests then balance, saved costs); balance options show while the only-owner blocker is open (as the app). Delete group goes home and Home shows "The group was deleted." (location state). Handover says it waits for acceptance. Delete account names the groups with money open.
  - Strings: all from the app table except one web-only (nobody else in the group, without the "remove from this phone" part); 4 orphaned web strings removed.
  - Tests: `web/test/m1-m2-messages.test.tsx`, groups case in `delete-account.test.tsx`. Web 471 tests pass.

## Review findings (Codex review of M1–M3, 2026-11-14): all 5 fixed 2026-11-14
- M1 `7e712c8`: timeout/network-error carry reason `NOT_CONFIRMED` ("may or may not have been saved, check first"); pure offline keeps "nothing was changed".
- M2 `0d994b3`: Delete group refreshes only when the user taps OK and leaves; ACCESS_DENIED on a retried delete still removes the phone copy.
- M3 `1f6211f`: edit/delete confirmations use `rememberMessage()`; a failed `setLastRate` no longer says "nothing changed".
- The stack was rebased (M2 onto M1, M3 onto M2 with `--onto`) and force-pushed. Full app suite passes on M3 (2435 tests).

## Next
1. #212–#216 merged 2026-11-14 (main 4affef7); owner deployed worker+web the same day.
2. Done 2026-11-14: worker+web prod deploy (description live); app builds from eb8e0aa on both phones (Android local APK vc13; Play build uninstalled, signatures differ); owner saw the description field in the app. #207 (versionCode 13) merged (489958d). Still to check on device: add/edit/clear, Home search, history line, join preview.
3. Web M1/M2 parity (#221) merged; web prod deploy pending. Gaps from #221 fixed in PR #223 (open, not merged): the web Leave panel's only-owner blocker now offers "Make someone else owner"; the handover confirm says they accept under Requests and you become an editor once they accept (new web string, hi/te need native review).
4. hi/te: machine review 2026-11-14 found 23 fixes (docs/HI_TE_REVIEW_2026-11-14.md); owner to pick समूह vs ग्रुप (and सहेजें vs सेव) for Hindi; native review still needed after the fixes.

## Node
This shell has no node on PATH. Use `export PATH=~/.nvm/versions/node/v22.22.2/bin:$PATH`.
