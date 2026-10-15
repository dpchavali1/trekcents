# Identity isolation: implementation progress (2026-10-15)

Design: IDENTITY_ISOLATION_DESIGN.md (revision 4). Branch `docs/identity-isolation-design`; not merged to `main`, not pushed. Phase 1 under way (see log below).

## Goal

Implement the design, phase by phase. Phase 4 (expense consent) is a separate product decision; do not start it without the user's go-ahead.

## Next step

Next: build the pending-claim UI (item 2 deploy blocker; see item 2 log entry for API and starting points), then phase 1 item 3. Checklist: the "Phase 1 checklist" table at the top of the design doc (15 items, each with files and a proving test). Suggested order: 1–7 (worker authorization, smallest diffs, highest risk), then 8–9 (device wipe/switch and environment keys), then 10–15. Write the proving test first for each item.

## Decisions already made (do not re-ask)

- Verified sign-in (Google, Apple, or email code) is required to create or join a cloud group. Local drafts stay anonymous.
- Email-code sign-up enrolls email login; Google/Apple sign-ups are offered "Also sign in with email". Matching email text never merges accounts.
- `legacy_device_only` accounts keep existing groups with no deadline; must add a verified method before any new create/join.
- One account per installation; every identity change is a journaled wipe-then-switch (I9). Multi-profile is optional, later.
- Lost phone with no recovery: new participant + counterparty-approved balance transfer, never rebinding.
- Sole-owner deletion: handover or explicit ownerless; ownerless groups keep view/export/repayments.
- Owner may self-bind an unused (no-history) placeholder.
- Invites pinned to an account: 7 days; generic: 24 hours. Native sessions 90 days idle; web 7 days idle / 30 absolute.
- Passkeys are phase 5.

## Reverses earlier membership-plan choices

MEMBERSHIP_PROGRESS.md records "placeholders represented by owner" and "sole-owner account deletion promotes longest-standing editor". The identity design removes both (checklist items 5 and 6). Update MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md and its tests when implementing them.

## How to verify each step

- Worker: `cd worker && npm run typecheck && npm test` (recovery.test.ts rate-limit test is known flaky).
- App: `npx tsc --noEmit`, `npx expo lint`, `npm test` (pre-existing tsc error in src/data/session.ts may still exist).
- Do not run `expo prebuild` for iOS; `ios/` is hand-maintained (see AGENTS.md). No EAS.
- Migrations: new numbered files in `worker/migrations/`; apply to staging before production.

## Status

| Phase | Status |
| --- | --- |
| 1. Containment | In progress (items 1–2 done; item 2 needs client UI before deploy) |
| 2. Accounts and sessions | Not started |
| 3. Binding and client cutover | Not started |
| 4. Consent | Awaiting product decision |
| 5. Passkeys and consolidation | Not started |

Update this table and add a dated line per completed checklist item as work lands.

## Phase 1 log

Proving tests live in `worker/test/identity-containment.test.ts`, one `describe` per checklist item.

- 2026-10-15, item 1: migration `0012_participant_last_claim.sql` adds `participants.last_claimed_by_uid`, kept by triggers on every bind and never cleared by leave/removal; backfilled from current claims, the link audit, and `'legacy-unknown'` for departed members with no audit (group creators). `assertFree` (now synchronous) refuses anyone but that account. `applyLink` clears it only when undoing a link to a participant with no ledger history (`participantUsed` in `approvals.ts`), so mistaken picks stay correctable. `history.test.ts` updated: a revoked member's participant is no longer claimable. Not yet applied to staging.
- 2026-10-15, item 2: `linkSelf` ignores `groups.claim_approval` (migration `0013_claim_approval_always.sql` sets it to 1 everywhere); a non-owner's claim is always pending until an owner approves. Viewers get `ROLE_FORBIDDEN` for claims (unlinking still works). The owner links at once only to a person with no ledger history, or one already theirs; otherwise `PARTICIPANT_HAS_HISTORY`. `setLink` refuses `targetUid` = the owner (`INVALID_ARGUMENT`) so it can't bypass that. `setClaimApproval(false)` returns `CLAIM_APPROVAL_REQUIRED`; `listMembers` always reports `claimApproval: true`. A pending claim away from an unsettled person is refused up front with `BALANCE_NOT_ZERO`. New codes added to `src/domain/commandErrors.ts` and messages in `src/data/session.ts`. Fixtures in claims/history/review-fixes/settlement-requests tests now link via owner `v2SetLink` or approval.
  - **Deploy blocker (client):** the app never calls `v2ListMembers`/`v2ResolveClaim` and never reads `pendingParticipantId`. With item 2 live, an editor's "This is me" silently stays pending and owners can't approve it. Ship a pending-claim indicator and an owner approve/reject UI before deploying item 2's worker change.
    - API for that UI: `v2LinkSelf` returns `{ revision, doc }` where the access doc (`src/domain/schema.ts:50`) carries `pendingParticipantId` when the claim is waiting. Owners call `v2ListMembers { groupId }` → `{ claimApproval, members: [{ uid, role, joinedAt, linkedParticipantId, pendingParticipantId }] }`, then `v2ResolveClaim { operationId, groupId, targetUid, approve }` (request type in `src/domain/groupCommands.ts:245`; owner-only, `PARTICIPANT_CLAIMED` if taken meanwhile, 412 if nothing pending). Pending claims are not in the change feed: the member's own state comes from the `v2LinkSelf` result, and the owner's list needs fetching (e.g. when the people sheet opens).
    - Starting points: "This is me" button `src/features/groups/PeopleSheet.tsx:169` (`canLink` from `GroupScreen.tsx:538`), `WhoAreYou.tsx` (picker), client actions in `src/data/groupActions.ts`. A member should see "Waiting for the owner to confirm" on the person they picked; the owner should see each pending member with Approve/Reject, showing the person's name and the claimant's name, never another claimant's login details.
  - Gap: the owner's "no history" check runs before the write batch, not inside it; an expense added in between can slip through. Revisit with the binding table in phase 3.
  - Follow-up (client, item 1): `PeopleSheet.tsx` still shows "This is me" on departed or previously bound participants; the server refuses with `PARTICIPANT_CLAIMED`, which the app shows as a generic error. Backfill is conservative: a participant once mistakenly linked and unlinked before this migration stays bound to that account.
