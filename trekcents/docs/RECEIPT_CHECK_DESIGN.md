# Receipt total check and bill zoom: design

Status: design only, nothing built. Constraint: the app is free, so no per-scan cost, no server-side AI, no privacy-policy change.

## Problem

A user attached a bill but typed the wrong total. Nothing compares the typed amount to the photo. Separately, the bill photo cannot be zoomed on web (`ReceiptStatus.tsx`, `maxWidth: 100%`) or mobile (`ExpenseSheet.tsx`, fixed 3:4 `<Image>`), so nobody can read the details to spot the mistake.

## Part 1: Total check (on-device OCR, warn only)

### Behaviour
1. The user attaches or replaces a photo on an expense.
2. OCR runs on the device, on the already-resized JPEG (2000 px). Nothing is uploaded for OCR; nothing OCR-related is stored or logged (same rule as `src/share/ocr.ts`).
3. `findReceiptTotal(lines, currency)` returns `{ amountMinor, confidence } | null`.
4. If a total is found and differs from the typed amount, show a non-blocking banner under the Amount field:
   "The bill looks like **84.20**; you entered **48.20**. [Use 84.20] [Keep mine]"
5. If the digits of the typed amount are a transposition of the OCR total (48.20 vs 84.20), say "digits look swapped".
6. If OCR finds nothing, or the amounts match, show nothing. Never block Save.
7. If the user changes the amount afterwards, re-evaluate against the same OCR result (do not re-run OCR). Dismissed banners stay dismissed for that photo.

### Total detection (pure function, shared by mobile and web)
- Reuse `src/share/parser.ts` amount/currency parsing and `repairOcrText`.
- Score candidate amounts: lines with `grand total | total due | amount due | balance due | total | amount payable` beat plain numbers; exclude `subtotal | tax | tip | change | cash | tendered | discount`. Tie-break by lowest position on the page, then largest value.
- Return `null` below a confidence floor. A missed warning is acceptable; a wrong warning erodes trust.
- Lives in `src/domain/receiptTotal.ts` (no React or native imports) so web can import it the way `process.ts` already imports `../../../src/domain/receipts`.

### Per-platform recognizer
| Platform | Engine | Notes |
|---|---|---|
| Android | ML Kit (already in `src/share/ocrNative.ts`) | Reuse `TextRecognizer`. |
| iOS | Apple Vision | ML Kit is excluded from iOS autolinking (Xcode 27 SDK); share extension already has an iOS recognizer path, so confirm `ocrNative.ts` covers the in-app photo flow. |
| Web | Tesseract.js, lazy-loaded | Dynamic `import()` on first photo so the bundle is unaffected. English only to start; budget about 10 s timeout like `OCR_TIMEOUT_MS`; show "Checking the bill..." and never block the form. |

### Integration points
- Web: `ExpenseDialog.tsx` `pick()` runs the check after `processReceipt` succeeds; banner state next to `photo`.
- Mobile: `PhotoSheet` `onAttached` path in `ExpenseSheet.tsx`, same banner.
- Itemized expenses: amount is derived from items (`readOnly`), so compare the items total to the OCR total instead and use the same banner wording.

### Cheap extras (no OCR needed unless noted)
- Duplicate receipt: the sha256 is already computed in `processReceipt`; warn if the same hash exists in the group. Needs a lookup of group receipt hashes, so check what the client already holds before committing.
- Currency mismatch (OCR needed): the bill's symbol differs from the expense currency.

## Part 2: Zoom and read the bill

### Web
- Replace the plain `<img>` in `ReceiptStatus.tsx` with a viewer: wheel and pinch zoom, drag to pan, double-click or double-tap to toggle 1x/2.5x, `+` / `-` / `0` keys and visible Zoom in / Zoom out / Fit buttons (accessibility: not gesture-only), Esc closes (already via `useDialog`).
- Implement with CSS transform + pointer events (no new dependency). Clamp pan to the image bounds; max zoom about 5x (the stored image is 2000 px, so beyond that it only blurs).
- `touch-action: none` on the viewer, and the dialog stays `aria-modal`.

### Mobile
- Full-screen photo modal opened by tapping the thumbnail in `ExpenseSheet`. `ScrollView` with `maximumZoomScale` / `minimumZoomScale` and `centerContent` gives native pinch and double-tap zoom on iOS; on Android use a small gesture-handler/Reanimated pinch-pan view (check what is already a dependency before adding anything).
- Close button plus hardware back; keep the current inline thumbnail as the entry point.

### Show the check result inside the viewer
Because the user is already looking at the bill, show the detected total as a tappable chip ("Bill total: 84.20") so they can confirm against the zoomed image. This only appears when OCR ran on this device in this session; it is not persisted.

## What is explicitly out of scope
- Item extraction from the photo, server-side vision models, storing OCR text, a schema or D1 migration, and any change to `PRIVACY_POLICY.md`. Revisit as an optional paid tier only if wanted later.

## Build order
1. `receiptTotal.ts` plus unit tests with fixture text (restaurant, grocery, INR, tip lines, subtotal-only, garbage). Highest risk, pure code.
2. Web zoom viewer (independent, ships value alone) with tests in `web/test/receipts.test.tsx`.
3. Web total check with Tesseract.js lazy-load and the banner.
4. Mobile photo modal with zoom.
5. Mobile banner via the existing recognizer.
6. Update `docs/PROGRESS.md` and `TEST_GUIDE.md`.

## Open questions
- Does `ocrNative.ts` expose a recognizer usable outside the share flow on iOS, or does in-app capture need a new Vision call?
- Is Tesseract.js's roughly 10 MB language data acceptable for a lazy download, or should web only offer the check on mobile?
- Duplicate-receipt warning: decided in scope and built (2026-10-17). Same stored photo bytes (sha256) on another live expense, using only what the client already holds; warn only. A different photo of the same bill does not match.
