# Identity isolation: implementation progress (2026-10-15)

Design: IDENTITY_ISOLATION_DESIGN.md (revision 4). Branch `docs/identity-isolation-design`; not merged to `main`, not pushed. Phase 1 under way (see log below).

## Goal

Implement the design, phase by phase. Phase 4 (expense consent) is a separate product decision; do not start it without the user's go-ahead.

## Next step

Next: phase 1 item 6. Checklist: the "Phase 1 checklist" table at the top of the design doc (15 items, each with files and a proving test). Suggested order: 1–7 (worker authorization, smallest diffs, highest risk), then 8–9 (device wipe/switch and environment keys), then 10–15. Write the proving test first for each item.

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
| 1. Containment | In progress (items 1–5 done, with client UI) |
| 2. Accounts and sessions | Not started |
| 3. Binding and client cutover | Not started |
| 4. Consent | Awaiting product decision |
| 5. Passkeys and consolidation | Not started |

Update this table and add a dated line per completed checklist item as work lands.

## Phase 1 log

Proving tests live in `worker/test/identity-containment.test.ts`, one `describe` per checklist item.

- 2026-10-15, item 1: migration `0012_participant_last_claim.sql` adds `participants.last_claimed_by_uid`, kept by triggers on every bind and never cleared by leave/removal; backfilled from current claims, the link audit, and `'legacy-unknown'` for departed members with no audit (group creators). `assertFree` (now synchronous) refuses anyone but that account. `applyLink` clears it only when undoing a link to a participant with no ledger history (`participantUsed` in `approvals.ts`), so mistaken picks stay correctable. `history.test.ts` updated: a revoked member's participant is no longer claimable. Not yet applied to staging.
- 2026-10-15, item 2: `linkSelf` ignores `groups.claim_approval` (migration `0013_claim_approval_always.sql` sets it to 1 everywhere); a non-owner's claim is always pending until an owner approves. Viewers get `ROLE_FORBIDDEN` for claims (unlinking still works). The owner links at once only to a person with no ledger history, or one already theirs; otherwise `PARTICIPANT_HAS_HISTORY`. `setLink` refuses `targetUid` = the owner (`INVALID_ARGUMENT`) so it can't bypass that. `setClaimApproval(false)` returns `CLAIM_APPROVAL_REQUIRED`; `listMembers` always reports `claimApproval: true`. A pending claim away from an unsettled person is refused up front with `BALANCE_NOT_ZERO`. New codes added to `src/domain/commandErrors.ts` and messages in `src/data/session.ts`. Fixtures in claims/history/review-fixes/settlement-requests tests now link via owner `v2SetLink` or approval.
  - 2026-10-15, pending-claim UI (was the deploy blocker): `useClaims` (`src/features/groups/useClaims.ts`) polls `v2ListMembers` like requests and re-reads when the people sheet opens; `v2ListMembers` now answers non-owners with only their own row, so a member learns of approval or rejection after a restart. The member sees "Waiting for the owner to confirm…" on the "Which one is you?" card and in People, with Cancel request (re-sends their current link, which clears the claim). The owner gets a "N people are waiting…" notice and Approve/Reject per claim in People, naming the claimant by the person they are already linked to, else by join date, never login details. Viewers are no longer asked "Which one is you?" and get no "This is me". UI tests in `tests/ui/history.test.tsx` ("pending claims"); new strings have Hindi/Telugu drafts that want a native-speaker check. The blocker is cleared, but older app versions still cannot show or approve claims, so release the app update before (or with) the worker change.
  - Gap: the owner's "no history" check runs before the write batch, not inside it; an expense added in between can slip through. Revisit with the binding table in phase 3.
  - Follow-up (client, item 1): `PeopleSheet.tsx` still shows "This is me" on departed or previously bound participants; the server refuses with `PARTICIPANT_CLAIMED`, which the app shows as a generic error. Backfill is conservative: a participant once mistakenly linked and unlinked before this migration stays bound to that account.
- 2026-10-15, item 3: `setLink` with a person no longer links; it stores a proposal in `access.pending_participant_id` with the new `pending_proposed_by` (migration `0014_link_proposals.sql`; NULL = the member's own claim, so existing rows keep their meaning). The member accepts with `linkSelf` on that same person (audit `LINK_ACCEPTED`), which rechecks that the proposer is still a live owner (`REQUEST_CLOSED` otherwise) and guards the proposer's access row in the write batch; viewers may accept. Declining is `linkSelf` with their current link (or null). `resolveClaim` refuses to approve a proposal (`NOT_ELIGIBLE`) and `approve: false` withdraws it (`LINK_PROPOSAL_WITHDRAWN`). A member's own different claim replaces a proposal. `setLink` naming the person a member already claimed approves that claim at once (`CLAIM_APPROVED`); unlinking stays immediate. `listMembers`/`accessDoc` expose `pendingProposedBy`. App: `useClaims.myProposal`; "The owner says you are X" with Yes/Not me on the "Which one is you?" card (shown to viewers too, and even after "Not in this list") and in People; owner proposals no longer count as claims waiting for the owner. Web Members: members load their own roster row and answer the proposal; the owner's Assign says "Sent. They need to accept it." and shows Withdraw. Test fixtures that assigned via `v2SetLink` now also accept. New strings have Hindi/Telugu drafts. Not yet applied to staging.
  - Old clients: the previous app shows a proposal as "Waiting for the owner to confirm…" and can only cancel it (declines); the old web "I am X" list still accepts. Ship the app update with the worker change.
- 2026-10-15, item 4 (user chose "first redeemer + owner approval": phase 1 has no account directory, so an owner can't name a recipient account up front): redeeming a person-specific invite no longer links. It grants access and files the redeemer's own claim (`pending_participant_id`, `pending_proposed_by` NULL, audit `CLAIM_REQUESTED` with the invite ID) in the same batch; the single use pins the invite to that account, so a forwarded link's second holder gets `INVITE_INVALID`. An owner approves or rejects that specific account with `v2ResolveClaim` (works for viewers too, since the owner initiated it). `JoinResult.participantId` is now `pendingParticipantId`. Redeem and preview also refuse a bound invite whose inviter is no longer an owner; bound invites last at most 7 days (`INVALID_ARGUMENT` above 168 h). POST-only acceptance already held (`GET /join/:token` never reads the invite; commands are POST; both clients redeem only on a tap); proven by the scanner test. No migration. `claims.test.ts` "bound invites" updated. Web Join: "This link is for X. After you join, the group owner confirms it's you." then the existing pending step. App: viewers now see the "Waiting for the owner…" card when they hold a pending claim (`GroupScreen` `askWho`). Seed script: approves the second account itself, caps bound `--invite-hours` at 168, and by default stays running 15 min (`--wait-minutes`, 0 = off) to approve the tester's claim, because the throwaway QA Bot is the only owner. Not yet applied to staging.
  - Old clients: the old web treated a bound redeem as linked and went home (the claim still waits correctly); the old app never used the result. The owner needs the item 2 app to approve.
  - Not done here: generic invites still allow up to 30 days (decision says 24 h); contact-address and account-pinned invites wait for phase 2 accounts.
- 2026-10-15, item 5: the owner no longer stands in for placeholders. `approvals.ts` `consentFor` returns the live voters and the `unlinked` people (placeholders, plus a person being added); `votersForParticipants` refuses with `UNLINKED_CONSENT_REQUIRED` (412, `details.participantIds`) when anyone unlinked must agree, so every consent path is covered: approval-required expense edit/delete/restore and `v2RequestExpenseChange`, repayments to a placeholder (create, change, delete, restore; for everyone, the owner included), removal/leave resolutions with a placeholder party, and participant changes that alter splits involving one. Retroactive additions in approval-required groups that join existing automatic splits are therefore always refused (the new person can't agree yet); a join from today still works. Bindings add `unlinked` only when non-empty, so requests without placeholders keep their hashes and requests filed while the owner stood in go `REQUEST_STALE`; a pending REMOVAL request is re-checked at finalize and goes stale (`UNLINKED_CONSENT_REQUIRED`) if any party is unlinked. No migration. App message in `session.ts`, web `SERVER_MESSAGES` with Hindi/Telugu drafts. `membership.test.ts` "represented by the owner" now expects the refusal; review-fixes/review-2026-10-13/security-regressions fixtures link Dora (`trip(true)`) where the test isn't about placeholders, and their participant-change requests use a join-date update instead of a retroactive add. Not yet applied to staging.
  - Product impact (release note): in every group, "Mark as paid" to a person who hasn't joined, and a leaver's transfer to one, are refused; in approval-required groups, editing or deleting any expense that involves one is refused (the creator's own grace window still applies). Payments a signed-in receiver records from a placeholder still need nobody. Phase 4 (provisional entries) is the real fix.
  - Client gap: the app's outbox treats the refusal as a terminal rejection with the message above; there is no "invite them" action from it yet.
