# Membership, Balances and Conflict Resolution Plan

Status: proposal, not built. Decisions marked **[confirmed]** came from the product owner; the rest are
recommendations awaiting sign-off.

## 1. Current state (verified in code)

- `revokeAccess` (`worker/src/groups.ts:338-370`): owner-only soft revoke (`access.revoked_at`), refuses to
  revoke an owner. Web Members screen calls it; the Expo app has no UI for it.
- Revoke does not clear `participants.claimed_by_uid` / `linked_participant_id`, so a removed person stays
  "claimed" and cannot be re-invited cleanly.
- No leave-group endpoint, no owner transfer, no last-owner rule, no account deletion (docs defer it:
  `WEB_PHASE0_PLAN.md:119`, `SETTINGS_EXPERIENCE_PLAN.md:65`).
- `deleteExpense` (`worker/src/expenses.ts:167`) only requires write access: **any member can delete any
  expense**. It is a soft delete with an audit row, a restore path, and a push to the payer/creator.

## 2. Principles

1. **Money never moves without consent.** Anything that changes a person's balance needs approval from every
   person it affects. **[confirmed: everyone must agree]**
2. **Nothing is destroyed.** Soft delete, append-only ledger entries, audit rows, undo window.
3. **No member leaves while their balance is non-zero.** **[confirmed]**
4. **Only the owner removes members**, and only through the resolution flow below. **[confirmed]**
5. **No silent edits.** Affected people are notified and can see who did what.
6. **Everyone always has a way out of a stuck case** (deadlock rules in section 7).

## 3. Roles and actions

| Action | Who | Condition |
|---|---|---|
| Remove member | Owner | Balance resolved (section 4) |
| Leave group | Member | Balance is exactly zero, no pending requests |
| Transfer ownership | Owner | Successor accepts |
| Delete own just-added expense | Creator | Nobody else charged yet (grace window) |
| Delete / edit an expense that affects others | Any participant | Request; all other participants approve |
| Delete account | The user | Not sole owner; balances zero or resolved |

## 4. Resolving a leaver's balance

Balance is the net across all active expenses and settlements, in minor units. Three ways to bring it to zero:

- **Settle**: record a real payment (debtor paid creditor outside the app). Needs the receiver to confirm.
- **Transfer**: move the balance to chosen members. Each recipient must accept; a decline excludes them.
  The owner sees the accepted split before it applies. Split is equal among accepters, with the rounding
  remainder assigned to a named person.
- **Write off**: the creditor forgives a debt. Needs the creditor's own consent.

Guards against owner abuse:
- The owner cannot be a transfer recipient or the beneficiary of a write-off for someone they are removing,
  without every other member's approval.
- Removal with a non-zero balance and no accepted resolution is blocked.

Applied as one transaction: a visible ledger adjustment entry, `access.revoked_at`, clear
`claimed_by_uid` / `linked_participant_id`, audit row, notifications.

## 5. Expense deletion and edit approval

- Affects balances of others: creates a **change request** (`pending`), expense stays as is until resolved.
- Every other participant approves or rejects. Any rejection closes it with no change. All approve: applied.
- Creator may delete immediately within a grace window (default 10 minutes) while nobody else has
  acknowledged or settled against it.
- Soft delete, audit and restore remain. A pending request blocks the requester from leaving.
- This changes behavior for all groups: ship behind a per-group flag, announce to members first.

## 6. Conflict scenarios and resolutions

| # | Scenario | Resolution |
|---|---|---|
| 1 | Member wants to leave, balance zero | Leaves immediately; history kept as "Former member" |
| 2 | Member wants to leave, owes money | Button disabled; shows amount and creditors; settle or request resolution |
| 3 | Member wants to leave, is owed money | Same; creditor can write off or debtors settle |
| 4 | Owner removes member, zero balance | Immediate, with confirmation and notice to the member |
| 5 | Owner removes member with balance | Resolution flow (section 4), all affected approve |
| 6 | A recipient declines a transfer | Excluded; owner re-previews; if nobody accepts, falls back to settle or write-off |
| 7 | Member deletes expenses to zero out | Blocked by section 5; others must approve |
| 8 | Participant rejects a deletion | Request closes, expense unchanged; requester may open a dispute note |
| 9 | Owner wants to leave | Must name a successor who accepts; sole owner blocked until then |
| 10 | Owner unresponsive | Longest-standing active member may be promoted after 14 days of owner inactivity, with majority approval. Not in an ownerless group (`GROUP_OWNERLESS`; identity design item 6) |
| 11 | Owner's account deleted | No automatic promotion (identity design item 6). The last owner hands over first, or confirms the group goes on with no owner (`ownerlessGroupIds`; else `OWNERLESS_CONFIRMATION_REQUIRED`). An ownerless group keeps viewing, export and repayments; owner-only actions freeze. With nobody else in it, the group is archived |
| 12 | Placeholder member with no account | Owner can archive them; balance rules still apply. Nobody, the owner included, can agree on their behalf: a change that needs their agreement (approval-required edits, a repayment to them, a hand-over to them) is refused with `UNLINKED_CONSENT_REQUIRED` until they join (IDENTITY_ISOLATION_DESIGN.md, phase 1 item 5) |
| 13 | Removed member offline-edits | Server rejects with `ACCESS_REVOKED`; local edits kept in a "not synced" list for export |
| 14 | State changed between preview and confirm | Preview carries a group version; mismatch forces re-preview |
| 15 | Removed member rejoins | New owner invite; prior participant row is relinked only if the balance is zero |
| 16 | Multi-currency balances | Resolve per currency; no cross-currency netting without a recorded rate |
| 17 | Rounding | Minor units; remainder assigned to a named recipient, shown in preview |
| 18 | Two actions race | Operation ids and revisions (already used in `expenses.ts`); loser sees conflict and re-previews |
| 19 | Member is in a pending request when removed | Request auto-cancelled with notice |
| 20 | Recurring or scheduled expenses | Stop including the removed member from the removal date |

## 7. Deadlocks and escalation

- **Approval timeout**: requests expire after 7 days with reminders at day 2 and 5. Expiry means rejected
  (status quo wins), never auto-approved.
- **Stuck leaver**: after expiry, the member may escalate to the owner; owner may propose a transfer or
  settle plan, which still needs consent.
- **Disputed amounts**: either side can attach a note and receipt; unresolved disputes keep the member in the
  group. The member can always settle by recording a payment the counterparty confirms.
- **Owner conflict of interest**: any decision where the owner is a party needs majority approval of the
  other members instead of the owner's say.
- **Support path**: after 30 days stuck, either side can request an admin review; admin actions are audited.

## 8. Data model changes

- `change_requests` (id, group_id, kind, subject_id, requested_by, status, expires_at, payload_json, created_at).
- `change_request_votes` (request_id, uid, vote, voted_at).
- Ledger adjustment entries (kind `ADJUSTMENT`, links to the request), never edits to old expenses.
- `access`: add `left_at` and `removed_by` for clarity versus revoke.
- Participant: `former_member` flag and display label.
- Audit types: `MEMBER_REMOVED`, `MEMBER_LEFT`, `OWNER_TRANSFERRED`, `REQUEST_*`.

## 9. Endpoints (worker)

`previewRemoval`, `proposeResolution`, `respondToRequest`, `confirmRemoval`, `leaveGroup`, `transferOwnership`,
`requestExpenseChange`, `cancelRequest`, `deleteAccount`. All idempotent via operation ids; all server-side
balance computation shared with the preview.

## 10. Notifications

Push and in-app for: request created, vote needed, reminder, approved/rejected, expired, removal applied,
ownership changed. Respect existing `push.ts` plumbing.

## 11. Phases

1. Server: balance computation, preview, change-request tables, `leaveGroup`, clear claims on revoke. Tests.
2. Server: owner transfer, last-owner rule, removal resolution (settle, transfer, write off).
3. Server: expense change-request approval, behind a flag.
4. Expo UI: members screen (remove, leave, pending requests inbox, previews). Web Members parity.
5. Account deletion (store requirement): in-app plus web URL, anonymize participant rows, purge identity,
   session, device, push and recovery rows, receipts handling.
6. Deadlock tooling: timeouts, reminders, escalation, admin review.

Account deletion (phase 5) is required before store release even if phases 3 and 6 slip.

## 12. Open questions

1. Grace window length for creator self-delete (10 minutes proposed).
2. Approval expiry (7 days proposed) and owner-inactivity threshold (14 days proposed).
3. Retention for receipts and audit data after account deletion.
4. Whether to allow custom (non-equal) transfer splits in v1.
