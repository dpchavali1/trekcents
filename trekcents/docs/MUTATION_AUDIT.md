# Mutating-route audit — 2026-10-23

Scope: every route in `worker/src/index.ts` that can change state (`POST /v1/call/:name` for each entry of `CALLS`, plus the
auth, push and receipt routes), the web-only `/api/v1/auth/*` routes, and the scheduled jobs. Admin console routes
(`worker/src/admin`, a separate worker, ADR-005) are out of scope here.

Two questions per route: (a) what does a retried identical request do, and (b) is a caller outside the group (or without
the needed role) refused, with a test.

## Result

No authorization defect and no duplicate-on-retry defect was found in the commands; nothing in the Worker's command code was
changed for this audit. The one fix that came out of the related account-deletion audit is described in the privacy policy
change (names of people who had left a group earlier were not anonymized by account deletion). Two risks that are design
decisions rather than defects are listed under "Findings for the owner".

How it is pinned: `worker/test/mutation-audit.test.ts` fails if a command is added to `CALLS` without being classified,
refuses every command without a token, and runs one well-formed call per group-scoped command as (1) an account outside the
group, (2) a viewer and (3) an editor against owner-only commands, asserting a refusal code and that no row in the group's
tables changed.

## Retry semantics, in short

- **Commands with an `operationId`** (`beginOperation`/`recordOperation` in `worker/src/command.ts`): the same id and body
  replays the stored result and writes nothing again; the same id with a different body is `OPERATION_REUSED`. A different
  id for the same entity id is `CONFLICT`, so one entity id never produces two rows.
- **Commands without one** are either idempotent by their own shape (setters, revokes, upserts), or deliberately mint a new
  secret each call (invite, guest link, link/recovery code), or are single-use by design (code redemption).

## `POST /v1/call/:name`

All of these first require a valid bearer token (`resolvePrincipal`); a missing or garbage token is 401 `AUTH_REQUIRED`
(`mutation-audit.test.ts`, "refuses every command without a bearer token"). Role words below: owner > editor > viewer.
"Group access" is `requireAccess(db, uid, groupId, roles)`, which refuses non-members and revoked members.

| Command | Auth check | Retry semantics | Tests |
|---|---|---|---|
| v2CreateGroup | self (caller becomes owner); per-day rate limit | operationId replay; same groupId under a new operation is `CONFLICT` | groups.test.ts |
| v2AddParticipant | group access owner/editor | operationId replay | groups.test.ts, mutation-audit |
| v2UpdateParticipant | owner/editor; `expectedRevision` lock | operationId replay; stale revision is `CONFLICT` | groups.test.ts, mutation-audit |
| v2RevokeAccess | owner only | operationId replay | claims.test.ts, mutation-audit |
| v2LinkSelf | any live member | operationId replay | claims.test.ts, mutation-audit |
| v2SetLink | owner only | operationId replay | claims.test.ts, mutation-audit |
| v2ResolveClaim | owner only | operationId replay | claims.test.ts, mutation-audit |
| v2ListMembers | any live member | read | claims.test.ts, mutation-audit |
| v2SetClaimApproval | owner only | idempotent setter (second call writes nothing) | claims.test.ts, mutation-audit |
| v2CreateExpense | owner/editor | operationId replay; repeat expense id under a new operation is `CONFLICT` | expenses.test.ts, audit-authz.test.ts, mutation-audit |
| v2UpdateExpense | owner/editor; `expectedRevision` lock; approval rules | operationId replay | expenses.test.ts, mutation-audit |
| v2DeleteExpense | owner/editor; approval rules | operationId replay | expenses.test.ts, mutation-audit |
| v2RestoreExpense | owner/editor; approval rules | operationId replay | expenses.test.ts, mutation-audit |
| v2GetHistory | any live member | read | history.test.ts, mutation-audit |
| v2IssueReceiptUpload | owner/editor, and the expense must name the receipt | same hash/size returns the existing attempt; different content is refused; FAILED gets a fresh key | receipts.test.ts, mutation-audit |
| v2GetReceiptUrl | any live member | read | receipts.test.ts, mutation-audit |
| v2CreateCategory / v2UpdateCategory / v2SetCategoryOverride | owner/editor | operationId replay | categories.test.ts, mutation-audit |
| v2CreateRecurring / v2UpdateRecurring | owner/editor; feature flag | operationId replay | recurring.test.ts, mutation-audit |
| v2CreateSettlementRequest | owner/editor, and only the person owed can ask | operationId replay | settlement-requests.test.ts, mutation-audit |
| v2DismissSettlementRequest | recipient or sender only | operationId replay; dismissing twice is a no-op | settlement-requests.test.ts, mutation-audit |
| v2ListSettlementRequests | self (the caller's own requests) | read | settlement-requests.test.ts |
| v2PreviewMembership | any live member; another member's preview is owner only | read | membership.test.ts, mutation-audit |
| v2LeaveGroup | live member; zero balance, owner must hand over | operationId replay; a second leave under a new operation is `ACCESS_REVOKED` | membership.test.ts, mutation-audit |
| v2DeleteGroup | owner, and nobody else ever in the group | no replay record (rows go with the group): a retry after success is `ACCESS_DENIED`, which the app treats as already deleted | delete-group.test.ts, mutation-audit |
| v2RemoveMember | owner only; cannot remove an owner | operationId replay | membership.test.ts, mutation-audit |
| v2ProposeResolution | owner proposes for others, the member for themself | operationId replay | membership.test.ts, mutation-audit |
| v2RespondToRequest | must be a listed voter of the request (group found through the request; unknown and foreign ids both answer `ACCESS_DENIED`) | operationId replay; answering a closed request is `REQUEST_CLOSED` | membership.test.ts, mutation-audit |
| v2ConfirmPaymentAsOwner | an owner of the request's group, for a pending payment (EXPENSE_CREATE repayment) at least 2 days old (`TOO_EARLY` before); never the owner's own payment (filer or sender) nor one awaiting the owner's own vote (`NOT_ELIGIBLE`); unknown and foreign ids `ACCESS_DENIED`; audit `REQUEST_OWNER_CONFIRMED` names the receivers; they get a push | operationId replay; a closed request is `REQUEST_CLOSED` | owner-confirm-payment.test.ts, mutation-audit |
| v2CancelRequest | requester or an owner of the request's group (same `ACCESS_DENIED` for unknown and foreign ids) | cancelling twice returns the same cancelled request, one audit row | membership.test.ts, mutation-audit |
| v2ListRequests | any live member | read | membership.test.ts, mutation-audit |
| v2TransferOwnership | owner only; successor must accept | operationId replay | membership.test.ts, mutation-audit |
| v2ClaimOwnership | editor only (owners are refused); takeover of an idle-owner group goes through a vote, never in an ownerless group (`GROUP_OWNERLESS`) | operationId replay | identity-containment.test.ts, mutation-audit |
| v2SetApprovalRequired | owner only | idempotent setter; repeat adds nothing | approval-policy-race.test.ts, mutation-audit |
| v2RenameGroup | owner only | idempotent setter; same name (after trim) adds nothing, no push | group-rename.test.ts, mutation-audit |
| v2SetGroupDescription | owner only | idempotent setter; same text (after normalizing) adds nothing; never pushes; audit `GROUP_DESCRIPTION_CHANGED` | group-description.test.ts, mutation-audit |
| v2RequestExpenseChange / v2RequestParticipantChange | owner/editor | operationId replay; an open request for the same subject is `PENDING_REQUESTS` | approval-review.test.ts, mutation-audit |
| v2CreateInvite | owner or editor (editors get tighter use/expiry bounds; person-bound invites are owner only); per-day rate limit | not idempotent by design: each call is a new token and invite id, separately revocable | groups.test.ts, mutation-audit |
| v2ListInvites | owner (all) or editor (own) | read | groups.test.ts, mutation-audit |
| v2RevokeInvite | owner or the invite's creator | second revoke keeps the first `revoked_at` and writes no second audit row | groups.test.ts, mutation-audit |
| v2CreateGuestLink | owner only (11-12); feature flag; active-link cap | not idempotent by design: each call is a new link, capped per group | guest-links.test.ts, mutation-audit |
| v2ListGuestLinks | owner (all) or creator (own) | read | guest-links.test.ts, mutation-audit |
| v2RevokeGuestLink | owner or creator | second revoke is a no-op (no second audit row) | guest-links.test.ts, mutation-audit |
| v2PreviewInvite | token is the authority; own rate limits | read | claims.test.ts |
| v2RedeemInvite | token is the authority; issuer must still be a live member | redeeming twice returns `alreadyMember` and uses one slot | groups.test.ts, claims.test.ts |
| v2RedeemLegacyCode | legacy code is the authority; rate limited | `alreadyMember` on repeat | groups.test.ts |
| v2GetProfile / v2SetProfile | self | setter/upsert; empty name deletes; repeat is the same state | profile.test.ts |
| v2GetNotificationPrefs / v2SetNotificationPrefs | self | setter/upsert of the named topics only; all on again deletes the row; repeat is the same state; 120/h per uid | notification-prefs.test.ts |
| v2CreateWebLinkCode | self; rate limit; refused once the account has email | each call replaces the previous unused code (one live code per account) | link.test.ts |
| v2RecoverAccount | code is the authority; caller must be a throwaway account | single use: a retry after success is an invalid code (see findings) | recovery.test.ts |
| v2StartEmailEnroll / v2VerifyEmailEnroll | self; rate limits | start sends another code (rate limited); verify consumes the code | shared-login.test.ts |
| v2GetSignInMethods | self | read | shared-login.test.ts |
| v2RegisterPushToken | self; the latest registrant owns a token; max 10 per account | upsert, idempotent | push.test.ts |
| v2UnregisterPushToken | self; deletes only the caller's own token | idempotent | push.test.ts |
| v2OpenPushRef | sealed reference, honoured only for the account it was sealed for | read | identity-containment.test.ts |
| v2DeleteAccount | self; zero balance in every group; ownerless groups need confirmation | second call is 401 (device row gone) | delete-account-privacy.test.ts, membership.test.ts, mutation-audit |

## Other mutating routes

| Route | Auth check | Retry semantics | Tests |
|---|---|---|---|
| POST /v1/auth/register | none (creates an anonymous device); per-IP limit 20/hour | each call is a new account by design | auth.test.ts |
| POST /v1/auth/refresh | uid + device secret (constant-time compare); per-IP limit | repeatable; same answer for unknown uid and wrong secret | auth.test.ts |
| POST /v1/auth/email/start, /verify (native) | email code; per-email and per-IP limits | start re-sends; a code is single use | shared-login.test.ts |
| POST /v1/auth/session/refresh | session id + refresh secret | rotation: reusing the previous secret revokes the session | shared-login.test.ts |
| POST /v1/auth/session/logout | a valid token naming the session | already revoked is a no-op | shared-login.test.ts |
| POST /api/v1/auth/email/start, /verify (web) | same-origin + JSON only (no session yet) | as native | webauth.test.ts |
| POST /api/v1/auth/link | web session + CSRF + expected-account header | code single use; retry after success is invalid code | link.test.ts |
| POST /api/v1/auth/recovery-code | web session + CSRF + expected-account header | replaces the previous unused code | recovery.test.ts |
| POST /api/v1/auth/logout | CSRF when a session exists | same answer with or without a session | webauth.test.ts |
| POST /v1/push/release | no credential; needs both the token and the account it was bound to; only deletes that exact binding | idempotent | push.test.ts |
| PUT /v1/receipts/upload/:token | signed capability bound to group, receipt, uid, hash and size; expiry | same bytes again re-stores the same object; wrong hash marks the attempt FAILED | receipts.test.ts |
| scheduled (cleanup, sweep, group deletion) | cron only | each job re-runs safely | cleanup.test.ts, delete-group.test.ts |

## Unbounded ledger scans (`approvals.ts` ~L94-219)

`participantBalance`, `participantUsed`, `participantImpact`, `ledger` (used by `expenseReview`/`newExpenseReview`) and
`loadCtx` in `membership.ts` each read `doc_json` for every expense of one group and fold it in the Worker. They are
bounded by the group, not by the account, and run only on membership, approval-review and account-deletion paths, never
on the plain create/update expense path.

`worker/test/large-group.test.ts` seeds 2,000 expenses and checks `participantBalance`, `participantUsed`,
`participantImpact` and the membership preview return exact results (the whole file runs in well under a second locally).
Decision: no query change. The only cheap SQL shortcut is `instr(doc_json, pid)` for `participantUsed`, which helps only
when the person is used and still falls through to the full scan otherwise, so the gain is small and the change touches
ledger-integrity code. Revisit if a group routinely passes ~20k expenses (D1 returns whole result sets to the Worker, so
Worker memory and CPU time are the limits), when the right fix is a maintained per-person totals table, not a smarter scan.

## Findings for the owner

1. **Account recovery is single-use with no replay.** If the response to `v2RecoverAccount` is lost after the batch commits,
   the code is spent, the old phone's device secret is replaced and the new phone never received the new one. The account
   can then only be reached by email sign-in, which anonymous accounts do not have. Not changed: making it replay-safe means
   storing the new secret server-side or letting the same caller retry the same code, which is a security-model decision.
2. **`POST /v1/push/release` has no rate limit.** It only deletes a binding when the caller already knows both the
   push token and the account id, so the practical exposure is low; add a per-IP limit if you want it uniform with the
   other public routes.
