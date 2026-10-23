# MoniSplit Capture Engine — V2 Implementation Roadmap

**Status:** implementation-ready roadmap; execute one PR brief at a time. **Baseline:** `dpchavali1/trekcents`, branch `main`, observed HEAD `575f7d3d655820484367b51799e070f786332690` (2026-10-18). **Owner:** MoniSplit. **Priority:** reliability → mobile Inbox → Paste and smart defaults → compact review → web → optional future capabilities.

## 1. Product objective
Make it effortless to capture an expense now and decide how to split it later. Entry points: native Share, Scan bill, Paste text, then voice/shortcuts; all converge on the current validated expense composer. **Saving a capture is not saving an expense.** Explicit user confirmation is required before any accounting write. The web is part of the product architecture, but new web capture work is deferred until the mobile flow is reliable. Preserve existing functionality and styling.

## 2. Current HEAD — do not reimplement completed work
Verified on GitHub at the SHA above: `ios/MoniSplitShareExtension/ShareStore.swift` retains `maxImagePixels=2000` as its default but now dynamically scales long screenshots using `minLegibleShortEdge=1080`, `maxLongEdge=8000`; not an unconditional 2000px crop. `src/data/shareInbox.ts` now **copies an image before** calling `ledger.add` and `deletePending`, improving the original ordering. `src/features/sharing/ShareImportScreen.tsx` sets attachment OFF by default and runs independent `prepareOcrImage`/`recognizeWithFallback` OCR. `src/share/ocr.ts` has a tile/band retry strategy but still uses a timeout around a native operation that cannot necessarily be canceled. Scan bill already exists: `src/features/expenses/ScanResult.tsx`, `src/data/ocrImage.ts`, `src/share/ocrTiles.ts`, and commits `972acd1`, `5f1935f`, `575f7d3`. Inspect live HEAD on starting each PR; these are source observations, **not device-validated fixes**.

## 3. Architecture and minimal interfaces
Keep `src/share/` parsing utilities and existing `EntryCard` as the authoritative save path. Introduce shared `src/capture/` only when justified by at least two actual consumers. Start with a deliberately small versioned type:

```ts
type CaptureSource = 'SHARE_IMAGE'|'SHARE_TEXT'|'SCAN'|'PASTE'|'WEB_UPLOAD';
type CaptureStatus = 'INBOX'|'REVIEWING'|'COMMITTED'|'DISCARDED';
type CaptureDraft = {
  schemaVersion: 1; captureId: string; ownerUid: string;
  source: CaptureSource; status: CaptureStatus;
  createdAt: number; updatedAt: number;
  imageRef?: string; // local, managed file reference, never external untrusted URI
  textRef?: string;  // encrypted or OS-protected locally stored text; omit if unnecessary
  suggestedGroupId?: string;
  candidate?: { amountText?: string; currencyCode?: string; merchant?: string;
    transactionDate?: string; description?: string; requiresReview?: boolean };
  committedExpenseId?: string;
};
```

This is a conceptual contract: align names with repository conventions, don't duplicate `SharedExpenseCandidate` or build a second transaction parser. Keep categorical indicators `KNOWN | INFERRED | UNKNOWN` only on monetary/date fields where they affect safety; skip numeric confidence scores, all-field provenance graphs and complex status explosion. `REVIEWING` must be recoverable after app restart (derive UI state, do not leave permanent lock). A single capture can represent multiple suggestions without silently creating multiple expenses; postpone batch persistence until existing multi-share logic is integrated.

## 4. Decisions locked for V2
1. **iOS extension: group optional.** Account binding is required, group selection is not. Extension may write an account-bound envelope only if a valid, recent, non-sensitive owner binding is available; if not, show a clear request to open the app and do not create an anonymous/unbound capture. With app lock on, never expose group names or unlock state in the extension. Capture is visible only after opening/unlocking the app.
2. **Privacy:** on-device/local by default. No SMS or clipboard monitoring, remote URL fetching, silent upload, new server receipt ingestion, or automatic expense creation. Preserve existing short-lived extension envelope TTL; durable Inbox has its own explicit user-visible retention policy and deletion affordance. Sign-out/account switch must clear or segregate locally stored captures to prevent cross-account disclosure.
3. **Receipt attachment:** default OFF for newly introduced capture routes and retain current Share default OFF as observed at HEAD; show a distinct optional 'Keep receipt image' choice. OCR always runs independently of this option. Never retain an OCR working image after completion/recovery beyond the documented local cleanup policy.
4. **Correctness:** if amount/currency is uncertain, force field confirmation; duplicate warning remains advisory except for an exact same `captureId` already committed. Preselect only writable groups and valid currently active participants. No hallucinated payer/date.
5. **Durability:** acknowledge/delete an iOS envelope only *after* a verified durable local handoff. Any failure before handoff leaves it retryable. The ledger represents successful durable handoff, not user expense creation. After an expense commit, write mapping `captureId -> expenseId` idempotently and then transition Inbox state.
6. **Storage and retention (fixed numbers):** `CaptureDraft` metadata lives in a new additive SQLite table `capture_drafts` (existing migration mechanism; rollback = stop reading it) with images/text in an app-private file store. Retain drafts 30 days, warn at day 25; cap 100 drafts / 100 MB; at the cap block new saves with an explicit message, never silently evict. Discard deletes immediately. Extension envelope TTL stays 24h and is a separate concept.
7. **iOS owner binding:** the app writes `{uidHash = SHA-256(uid + per-install salt), boundAt}` to the App Group on sign-in/foreground and deletes it on sign-out. The extension stages only if `boundAt` is within 14 days; envelopes carry `uidHash`; mismatch means never display, let TTL expire. No uid, email or group names in the App Group. Details in PR 02b.
8. **Telemetry:** the repo has no analytics sink today. Do not add an SDK or invent one. Until a sink is approved, the §7 events are a design list only; use sanitized dev logs.
9. **Web:** retain existing web receipt code and tests. Reuse pure capture/parse contracts; defer IndexedDB and web Share Target until explicit mobile release validation. Never claim web OS share support until tested.

## 5. User journeys and navigation
Home: primary Capture action with 'Scan bill' and 'Paste transaction'; a small Inbox count appears only when pending entries exist. Native Share: `Quick review` or `Save to Inbox` (no group needed); iOS extension immediately confirms saved-for-review, not expense-created; main app imports safely. Inbox cards: merchant/amount or 'Needs details', source, age, image thumbnail only if retained, group suggestion and actions `Review`, `Discard`. Inbox supports filtering by needs-review / recent; no silent background parsing or automatic commit. Review reuses `EntryCard` with optional compact card: amount, currency, description, group, payer, split, Edit, Add expense. If interrupted, preserve draft and allow resume. Paste should explicitly ask user to tap a button to read clipboard, allow manual input and never monitor clipboard. Scan must reuse current Scan bill path. Empty groups and revoked permissions show actionable fallback.

## 6. Delivery plan — six independent briefs
| Order | File | Focus | Release gate |
|---|---|---|---|
| 01 | `PR-01-Share-Scan-Reliability.md` | Current-HEAD tests + targeted fixes, not rework | automated tests + physical device checklist |
| 02a | `PR-02a-Inbox-Core-Android.md` | `CaptureDraft` repo, Android Save for later, Home Capture menu + Inbox list | kill/restart, owner isolation, double-commit guard |
| 02b | `PR-02b-iOS-Share-To-Inbox.md` | iOS extension Save to MoniSplit, owner binding, durable handoff | Swift build, crash injection, upgrade with pending envelopes |
| 03 | `PR-03-Paste-Smart-Defaults.md` | Paste and last-group default only | end-to-end paste and permission tests. **Shipped** in `d4aa93e` (no PR-03 label in commits); paste verified on an iPhone 13 Pro Max (2026-10-22), iOS paste-denied case and Android clipboard behavior not verified |
| 04 | `PR-04-Compact-Review.md` | learned merchant→group, compact one-tap review | same EntryCard validations, no silent save |
| 05 | `PR-05-Web-Capture.md` | web upload/paste and shared pure logic | browser storage/privacy and cross-browser tests |
| 06 | `PR-06-Optional-Capture.md` | opt-in voice, shortcuts, receipt itemization | separate product approval, not launch-blocking |

Each brief is independently executable. Claude must stop after implementing and reporting one brief unless explicitly directed to continue. Do not combine these PRs into one change.

## 7. Failure behavior and instrumentation
Telemetry is deferred (see decision 8). If and when a sink is approved, observe anonymous events `capture_received`, `capture_saved_to_inbox`, `capture_review_started`, `capture_review_completed`, `capture_expense_committed`, `capture_failed` with source, platform, duration buckets and sanitized failure codes. Never send OCR text, images, names, bank/card identifiers, clipboard contents, spoken transcript or exact values to telemetry. Establish real baselines before treating any latency/accuracy figure as a release SLO. On any OCR failure preserve the original capture for manual review (within retention and size policy). Correct amount/currency is more important than fast incorrect prefill.

## 8. Acceptance matrix (shared)
Test: Uber India long screenshot Android/iOS; tall bank history; US Uber; Indian ₹ misread and ZAR false positive; receipt total vs tax/tip/subtotal; number/identifier strings not amounts; currency ambiguous; text/paste OTP/refund/incoming/failed/payment; duplicate; multi-transaction; huge/corrupt/unsupported images; locked screen; inaccessible/revoked group; no groups; process kill after native handoff; account switch; offline save; save double-tap; accessibility and localization. Synthetic fixture data only, no real financial messages committed to repository.

## 9. Working agreement for Claude Code
1. Read this roadmap and **only the assigned PR brief**; run `git status`, inspect live HEAD and affected files, and identify already implemented logic before editing.
2. Keep changes limited to the PR and avoid schema/API expansions not required by acceptance tests.
3. Add or update tests; report commands run and their results. A checklist is not proof of physical device testing; report 'not verified' where no device is available.
4. End with changed files, observed behavior, test results, outstanding risks and suggested follow-up; do not claim unrun tests/builds passed.
5. Don't alter worker financial logic, permissions or remote sync without explicit need. For any migration, demonstrate backward compatibility.

## 10. Out of scope for V2 launch
Email forwarding/address provisioning, server OCR/LLMs, SMS scraping, clipboard watchers, universal PWA share target, cloud Inbox sync, voice automation, automatic expense creation, receipt item splitting and unsupported native widgets. Revisit only after mobile Capture Inbox adoption and reliability are measured.
