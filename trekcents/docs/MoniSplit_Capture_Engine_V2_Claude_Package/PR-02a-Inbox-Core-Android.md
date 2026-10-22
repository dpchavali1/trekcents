# PR 02a — Capture Inbox Core (data + Android share + Home)
**Depends on:** PR 01. **Mobile only.** iOS extension work is PR 02b; do not touch `ios/MoniSplitShareExtension/*` here.

## Goal
`Share → Save for later → done` on Android, and a working Inbox in the app, without choosing a group. The repository and UI built here are what PR 02b, 03 and 04 plug into. Existing direct-review Share stays functional.

## Decisions (locked, see MASTER-ROADMAP §4)
- Storage: new additive table `capture_drafts` in the existing SQLite repo (structured metadata only, via the repo's existing migration mechanism) + app-private bounded file store for images/text. No change to expense tables. Rollback = stop reading the table; nothing else depends on it.
- Retention 30 days; cap 100 drafts / 100 MB; at the cap, block new saves with an explicit message. Never silently evict. Discard deletes the record and files immediately. Warn in the list at day 25.
- Inbox is account-scoped by `ownerUid`; never list or open another UID's drafts.

## Inspect first
`src/data/shareInbox.ts`, `src/features/sharing/ShareImportScreen.tsx`, `src/share/state.ts`, `src/data/receiptFiles.ts`, SQLite repo schema/migrations, home screen + routing, lock gate, sign-out path, Android share intake (`src/share/sanitize.ts`, `src/app/+native-intent.ts`).

## Tasks
1. Versioned `CaptureDraft` (roadmap §3) + tiny repository: `create`, `list(ownerUid)`, `get`, `markReviewing`, `markCommitted(expenseId)`, `discard`, `purgeExpired`, `purgeOrphans`. Atomic write: file first, verify, then DB row; on failure remove the file. No second transaction parser; store the parsed `candidate` from the existing `SharedExpenseCandidate`.
2. Android: persist the shared stream into the private store immediately (don't rely on `content://` lifetime), bounded copy, validated MIME. Saving must not wait for OCR, group membership or network. OCR result, if available, is stored into `candidate`; otherwise the draft shows "Needs details".
3. Direct Share review gains `Save for later` next to Add/Edit. Direct review otherwise unchanged.
4. Home: primary **Capture** action opening a small menu with `Scan bill` (existing path) and `Review Inbox`. Inbox count appears only when > 0. PR 03 adds `Paste transaction` to this menu.
5. Inbox list: card = merchant/amount or "Needs details", source, age, group suggestion, thumbnail only if an image was kept; actions `Review`, `Discard`; empty and error states. Review opens the existing review/`EntryCard` prefilled; `REVIEWING` is derived and recoverable after restart (no permanent lock).
6. Commit idempotency: after `EntryCard` saves, write `captureId -> expenseId`, then mark COMMITTED. If the app dies between the two, reopening must detect the existing mapping/expense and not offer a second Add.
7. Revalidate group writability, membership and payer/split participants at review and commit time only.
8. Cleanup: on Discard, sign-out and account switch (segregate or clear per roadmap §4.2); run `purgeExpired` + `purgeOrphans` on app start.

## Tests / acceptance
Unit/repo: create/list/discard, owner isolation, expiry, cap behavior, orphan file recovery, disk-full and corrupt-file paths, double-commit guard. Android: rapid multiple shares, kill the app after save and reopen, replay of the same share (no duplicate draft), no expense created until explicit Add, confirmed expense exactly once, offline save, revoked/no group. Mark device-only cases "not verified" if no device.

## Exclusions
iOS extension, web/IndexedDB, cloud sync, Paste, compact review, telemetry, new dependencies.

## Claude report
Changes, migration + rollback, tests run, device-unverified items, residual data-loss windows. Stop.
