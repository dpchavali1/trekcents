# ADR-004: V2 data model, access and coexistence with V1

**Status:** Proposed (needs owner approval) · **Date:** 2026-10-08 · **Spec:** 3, 8.2, 9.1

## Context
The V1 rules allow `get` on every `groups/{code}` document with no auth, and V1 APKs depend on that until cutover. Any V2 document stored under `groups/` would be equally readable.

## Decision
1. **New collection:** V2 lives under **`v2groups/{groupId}`**, with the spec's sub-collections (`participants`, `access`, `expenses`, `categories`, `categoryOverrides`, `ratePreferences`, `receipts`, `invites`, `operations`, `audit`). Types are in `src/domain/schema.ts`. Legacy `groups/{code}` stays untouched until the approved cutover (owner gate 2).
2. **IDs:** `groupId`, `participantId`, `expenseId` and `receiptId` are random opaque IDs (UUID v4 from a CSPRNG). Names and codes are never used as keys.
3. **Reads:** require `request.auth != null` and a non-revoked `access/{uid}` document. Group listing is denied.
4. **Writes:**
   - Direct client writes are **denied** for every V2 path.
   - All mutations go through callable functions that check uid, role, schema, `expectedRevision` and rate limits, and that record an `operations/{clientOperationId}` entry for idempotency.
   - Group, participant and access docs, and expenses, are written only by functions.
5. **Revisions and conflicts:** each mutable doc has `revision`, `updatedAt` and `updatedByUid`. A stale `expectedRevision` returns a typed `CONFLICT` with the server version. There is no last-write-wins for money (spec 6.3).
6. **Invites:** `invites/{inviteId}` stores only a SHA-256 of a 128-bit random token, plus expiry (default 7 days), `maxUses`, `uses` and `revokedAt`. The plain token appears only in the share link.
7. **Legacy mapping:** `legacyMap/{code} → groupId` is a top-level, functions-only collection. Redeeming an old code gives **editor** access after the user confirms. Ownership is assigned through an audited, owner-assisted claim and is never inferred from holding a code.

## Alternatives rejected
- **Same `groups` collection, split by ID pattern or `schemaVersion` in rules:** one rule mistake exposes V2 data through the open legacy `get`.
- **Client-side Firestore writes guarded by rules:** cannot provide `operationId` deduplication or revision conflicts transactionally across the expense, ledger and audit records.

## Consequences
- Every write needs network plus Functions, which is acceptable because the outbox (ADR-001) handles offline time. Also needs Blaze (owner gate 1).
- Two collections to back up and monitor during the transition.
