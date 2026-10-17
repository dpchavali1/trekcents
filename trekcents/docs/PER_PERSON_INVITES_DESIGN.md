# Per-person invites without owner approval (design, 2026-10-17)

Status: implemented 2026-10-17 (Worker `redeemInvite` + `linkOnJoinStmts`, PeopleSheet "Invite {name}", JoinSheet "You are joining as"). Not yet deployed or device-tested. The join push stays generic ("Someone joined your group.") and the audit trail records `INVITE_LINKED`; no separate in-app feed entry was added. Optional email matching and unbound-invite changes are not built.

## Goal

An owner adds people to a group by name, then sends each person their own invite link (WhatsApp, email or any share target). The link is unique to that person. When the person opens it and signs in, they are linked to that member immediately. The owner is notified ("X joined Y") and does not review or approve anything.

## What exists today (verified in code)

- `worker/src/invites.ts` already creates invites bound to one participant (`invites.participant_id`): owner only, single use (`maxUses = 1`), at most 7 days (`BOUND_TTL_HOURS`), refused if the person is already taken (`assertFree`).
- Redeeming a bound invite grants access and files a pending claim (`access.pending_participant_id`, audit `CLAIM_REQUESTED`). An owner must then approve it.
- Migration `0013_claim_approval_always.sql` made approval mandatory for every group (the server no longer reads `groups.claim_approval`). This came from identity isolation phase 1 item 2/4 (`docs/IDENTITY_ISOLATION_DESIGN.md`: a forwarded link is not proof of identity; the server never preselects a placeholder for a joining account).
- The join path already calls `pushJoin` (owner push on join). Check what it says and who receives it.

## The change

1. On redeem of a bound invite, link the joining account to the bound participant in the same batch (the same effect as an owner approving the claim today: `claimed_by_uid`, `linked_participant_id`, audit event), instead of only setting `pending_participant_id`. Reuse the existing link helper in `worker/src/groups.ts` ("Links `me` ... shared by this-is-me, accepting a proposal, unlink and the owner approving a claim") so balances, `last_claimed_by_uid` and effective-from rules stay in one place.
2. The owner gets a notification that "{person} joined {group}" and an audit/feed entry. Push text stays generic per the privacy policy (no names/amounts in the push body); the in-app feed can name the person.
3. App UI: after adding a person, "Invite {name}" creates a bound invite and opens the system share sheet with a link (WhatsApp, email, messages). One link per person; "Send again" makes a new one and revokes the old.
4. Unbound (group-wide) invites keep today's behaviour: joiner picks "this is me" and an owner approves.

## Safeguards (needed because approval is removed)

- Single use, pinned to the first account that redeems it; owner can revoke before use (existing revoke). Expiry: default 24 hours, owner may choose 1 hour, 24 hours or 72 hours (maximum 72). `BOUND_TTL_HOURS` in `worker/src/invites.ts` drops from 7 days to 72 hours; "Send again" issues a new link and revokes the old one. Rationale: the token is 128-bit random, so the real risk is forwarding, and the window bounds it; real joins happen within hours. (Owner suggested 7 days was too long, 2026-10-17; 24 hours proposed, awaiting confirmation.)
- After the fact, the owner can see who joined as whom and can remove access. Decide: can the owner unlink/relink a mistaken join? Note the existing rule: unlinking a person who has a balance is restricted ("stays tied to it").
- Forwarding risk is accepted by the owner: whoever opens the link first becomes that person. Mitigations to consider: show the joiner "You are joining as {name}, added by {owner}" with a Confirm step before linking (client side confirm, server links on the confirm call); optionally require the joiner's verified email to match an email the owner typed for that person (adds an optional email field on a participant).
- Rate limits for join (`limitJoins`) stay.

## Open questions for the owner

1. Confirm step on the joiner's screen ("You are joining as Asha")? Recommended yes.
2. Optional email on a person, with auto-link only when the signing-in email matches? Not required for v1.
3. Should unbound invites also stop needing approval? Assumed no.
4. Is this for 1.0 or after? It changes the identity-isolation guarantee, so it needs a Worker deploy plus a new app build, and it affects privacy policy and store-copy wording (`PRIVACY_POLICY.md`, `PUBLISHING.md`).

## Work list

- Worker: `invites.ts` redeem links directly for bound invites; join push/feed entry; tests in `worker/test` (bound invite links immediately; forwarded second use fails; already-taken person fails without consuming the invite; revoked and expired invites; owner removed after issuing).
- Migration: none expected (columns exist). Confirm.
- App: invite-per-person action in `PeopleSheet`/`AddPersonSheet`, share sheet, joiner confirm screen (`joinPreview.ts`), notification text and i18n (en/hi/te).
- Docs: update `IDENTITY_ISOLATION_DESIGN.md` (items 2 and 4 now have a bound-invite exception), `PRIVACY_POLICY.md` if wording changes, `DEVICE_QA_CHECKLIST.md` (invite and join case), `REVIEW_FIXES_PLAN` if scheduled for 1.0.
- Rollout: deploy the Worker first; older app builds keep working because they already send the redeem call and treat the response as before (verify the response shape `pendingParticipantId` is optional for them).
