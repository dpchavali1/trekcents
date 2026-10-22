# PR 01 — Validate and Harden Existing Share + Scan
**Depends on:** current main. **Do not reimplement:** iOS dynamic long-image scaling, copied-before-ledger ordering, `prepareOcrImage`/tile fallback, or Scan bill if HEAD already includes them.

## Goal
Regressions fail reliably; residual image/import races are resolved with minimal code changes.

## Inspect first
`ios/MoniSplitShareExtension/ShareStore.swift`, `src/data/shareInbox.ts`, `src/features/sharing/ShareImportScreen.tsx`, `src/share/ocr.ts`, `src/share/ocrTiles.ts`, `src/data/ocrImage.ts`, `src/data/receiptFiles.ts`, `src/features/expenses/ScanResult.tsx`, `tests/share/*`, `tests/data/*`. Confirm live commit and current tests. Inspect both generated iOS extension and plugin templates (`plugins/share-extension/*`) to avoid prebuild drift.

## Work
1. Build regression fixtures demonstrating long-image dimensions, OCR content/geometry, ₹/ZAR misreads, full receipt total, tile ordering and duplicate warnings. Verify existing fixes pass; avoid speculative edits.
2. Inspect native `Promise.race` timeouts for overlapping retries and temporary file lifetime. Ensure stale completion cannot update UI, tile cleanup waits for native reads safely, and timeout fallback doesn't overload device. If native cancellation unsupported, bound concurrency and explicitly document limitation.
3. Harden iOS transfer: copy and verify attachment (existence, plausible bytes, expected path), atomically persist a recoverable handoff before recording import ledger and deleting envelope; if full Inbox not yet exists, implement narrowly or defer deletion until PR 02. **Never falsely mark import durably complete.** Add crash/failure injection tests.
4. Verify 'keep receipt image' is OFF by default on Share; OCR still operates when OFF, and toggling during OCR cannot discard OCR source early.
5. Verify no regression to `EntryCard` save, duplicate checks, security rules, or app lock.

## Acceptance
- Long 1080x5500 screenshot retains readable width in Android and iOS code paths; unit-level tests plus manual iPhone/Android verification plan.
- A failed attachment copy does not lose pending envelope; repeated claim is idempotent.
- OCR timeout/late result cannot double-post or corrupt state. No uncaught temp-file race.
- All relevant tests/typecheck/lint pass OR failures documented precisely.

## Exclusions
No new global Capture Engine, no new broad state machine, no web feature work, no voice, no email.

## Claude report
List files changed, tests run with result, issues confirmed vs already fixed, unverified real-device cases, remaining risks. Stop after this PR.
