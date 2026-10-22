# PR 05 — Web Capture (After Mobile Release)
**Depends on:** stable mobile capture contract, user approval to prioritize web.

## Goal
Add web `Upload receipt` and `Paste transaction` that feed shared pure parsing and existing web expense review; web Inbox only if usage and offline requirements justify it.

## Inspect
`web/src/receipts/process.ts`, `web/src/receipts/ocr.ts`, `web/src/routes/ReceiptTotalCheck.tsx`, web auth/session, expense composer, current browser tests, existing domain shared imports.

## Implement
- Capture entry on web with deliberate file selection/drag-drop and text Paste; no background clipboard. Use orientation correction and keep OCR working resolution independently of web attachment compression. Bound bytes/pixels and protect against decompression bombs.
- Reuse pure share parser/amount/receipt/date models without migrating accounting logic. Ensure all web expenses go through existing validated save.
- If user explicitly approves a web Inbox: versioned account-scoped IndexedDB store, clear sign-out behavior, migration, quota/storage failure and privacy notice. Do not claim local browser storage is guaranteed durable.
- PWA share target and server forwarding are separate future approvals.

## Acceptance
Chrome/Safari/Firefox supported browsers; offline/privacy, storage quota, large/tall files, duplicate and currency warnings, secure account switch; no accidental upload to server as part of OCR.

## Exclusions
No automatic web Share Target, email receiving, cloud capture sync, voice recognition.

## Claude report
Affected routes, storage decision, cross-browser tests, security decisions, gaps. Stop.
