# Review improvements plan (3 November 2026)

Follow-up to "Improvements beyond the confirmed bugs" in [app-review-2026-11-03.md](app-review-2026-11-03.md).
All 12 numbered findings are fixed: #25–#38 merged; #39 (deadline budget, late tiles), #40 (one-at-a-time
native gate, abandoned-read cap `BUSY`), #41 (`AbortSignal` cancel, "Stop reading", `onProgress`) are open
and stacked; #31 (virtualized expense rows) is open, awaiting a device check.

Tags: **code-now** = doable and testable here with jest; **needs-owner** = needs consented real images,
device runs, store consoles or a product decision; **later** = after the code-now work lands.

## Known gaps left from the findings work

- `ItemizePanel` (`src/features/expenses/ItemizePanel.tsx:42`) still calls `recognizeImageText` directly: no
  deadline, no cancel signal, no tile fallback, and it reads the compressed stored attachment, not an OCR copy.
- The attach-time check in `useBillTotal` (`src/features/expenses/useBillTotal.ts:53`) also reads the stored
  attachment with a single `recognizeImageText` (deliberately strict, but without the shared lifecycle).
- No BUSY-specific message: a read refused by the abandoned-read cap (#40) shows the generic failure text.
- Device p95 latency per job has not been measured on Android or iOS.
- #31 (virtualized expense list) awaits a device scroll/perf check before merge.

## The seven improvements

### 1. Real-image accuracy corpus — needs-owner, then code-now
Current: `tests/share/fixtures/receipt-formats.json` and `bank-messages.json` are line/text fixtures; the OCR
tests (`ocr.test.ts`, `ocrTiles.test.ts`, `shareOcr.test.tsx`) mock the recognizer. Nothing runs real pixels.
1. (code-now) Corpus manifest format and a jest "recognized-lines" harness: each case stores the recognized
   lines per engine plus expected amount/currency/merchant/date/items, so parser accuracy is scored separately
   from recognition quality. Seed it from existing fixtures. **Done:** `tests/share/corpus/` (README there).
2. (needs-owner) Collect consented, redacted images (blur, glare, folds, rotation, dark mode, tall screenshots,
   hi/te receipts); store outside the public repo.
3. (needs-owner) Run ML Kit (Android), Vision (iOS) and web Tesseract on the corpus; record lines into the
   harness and report amount/currency accuracy and p95 job latency.

### 2. Unify scan orchestration — code-now
Current: share (`ShareImportScreen.tsx:403`) and Scan bill (`useBillTotal.recognizeLikeShare`) use
`prepareOcrImage` (`src/data/ocrImage.ts`) + `recognizeWithFallback`; attach-time check and `ItemizePanel` call
`recognizeImageText` on the stored attachment.
1. Extract one `runOcrJob(uri, callerId, { accept, layoutRows, signal, onProgress })` that owns the OCR copy,
   tiles, deadline, gate and cleanup; move share and Scan bill onto it (no behaviour change).
2. Move `ItemizePanel` onto it with `mergeLayoutRows` and an items-based `accept`; add "Stop reading", progress
   and unmount abort (closes the itemization gap above).
3. Move the attach-time check onto it, keeping its strict acceptance policy; add a BUSY-specific notice
   ("Another read is still finishing; try again in a moment") for all callers.

### 3. Capture quality before recognition — needs-owner (code-now pieces small)
Current: `CameraCapture.tsx` is a bare `CameraView` + `takePictureAsync({ quality: 0.9 })`, no framing guide,
preview or crop; `receiptPicker.ts` picks at quality 0.9; `prepareOcrImage` resizes with the storage target
(`receiptTargetSize`) at JPEG 0.9.
1. (code-now) Framing overlay and a preview/retake step in `CameraCapture`, with UI tests.
2. (needs-owner) Crop/rotate, blur/glare feedback, deskew/contrast, and a distinct OCR resize policy, each
   adopted only if the corpus (item 1) shows a gain.

### 4. Make evidence visible — code-now
Current: Scan bill shows "Possible amount" when `billFromLines` returns `guessed` (`ScanResult.tsx:21`); share
warns on an inferred currency (`ShareImportScreen.tsx:899`). No alternative totals, no source highlight, and the
share card does not distinguish a printed total from a heuristic amount.
1. Return the printed-vs-guessed flag (and arithmetic-off) from the share path and show "Possible amount" there.
2. Offer up to two alternative totals (other labelled totals / candidates) as tappable chips.
3. (later) Keep line bounding boxes through the job and highlight the source value on the photo.

### 5. Define language support — needs-owner
Current: Android ML Kit Latin (`ocrNative.ts:2,37`), iOS Vision with language correction but no explicit
languages (`ocrNative.ts:3`), web Tesseract `eng` only (`web/src/receipts/ocr.ts`). UI is translated to hi/te,
but Devanagari/Telugu receipts are not readable.
1. (code-now, small) State the supported receipt scripts in-app/help text and the store listing draft.
2. (needs-owner) Decide target languages; evaluate ML Kit Devanagari, Vision language lists and Tesseract
   `hin`/`tel` data on the corpus (bundle size and latency cost) before shipping any.

### 6. Measure useful success — code-now
Current: `src/data/diagnostics.ts` has fixed `SHARE_EVENTS` (`share_ocr_started/success/empty/failed`,
`share_added_expense`) with `confidenceBucket`, `failureCode` and `amountEdited`; Scan bill, attach check and
itemization report nothing; no duration, engine, fallback, cancel or final-total dimension; `BUSY`/`CANCELLED`
are not in `failureCode`.
1. Add content-free dimensions: `durationBucket` (<2s/2–5/5–10/10–30/deadline), `engine`, `usedBands`,
   `finalTotal` (PRINTED/GUESSED/NONE), and `failureCode` `OCR_BUSY`/`OCR_CANCELLED`; report from the shared job.
2. Add scan-bill events (`scan_ocr_*`, `scan_kept`/`scan_discarded`, amount edited) and define "success" as
   amount + currency accepted unedited, not a merchant suggestion.
3. (needs-owner) Decide where these warn-logs are collected and reviewed (currently console only).

### 7. Keep feature rollout narrow — later / needs-owner
Current: `src/config/features.ts` has `receiptItemization`, `advancedSplits`, `multiplePayers`,
`recurringExpenses`, `settlementRequests`, `splitwiseImport`, `guestLinks` off by default.
1. (later) Enable `receiptItemization` only after items 2 and 6 land and the corpus shows reliable items and
   signed adjustments; add a cross-platform acceptance checklist per flag.
2. (needs-owner) Order and criteria for enabling each remaining flag.

## Recommended PR order

1. `runOcrJob` extraction; share + Scan bill moved onto it (item 2.1). After #39–#41 merge.
2. Itemization on the shared job with cancel/progress/tile fallback (item 2.2).
3. Attach-time check on the shared job + BUSY-specific message (item 2.3).
4. OCR telemetry dimensions and scan-bill events (items 6.1–6.2).
5. "Possible amount" on the share card and alternative totals (items 4.1–4.2).
6. Corpus manifest and recognized-lines harness (item 1.1). Done: `tests/share/corpus/`.
7. Camera framing overlay and preview/retake (item 3.1); receipt-language note (item 5.1). Done: `CameraCapture`
   framing guide + Retake / Use photo (owner approved, question 6), `tests/ui/cameraCapture.test.tsx`;
   English-letters note on the camera, Capture and share-image help, and the store long description.
   New hi/te strings are drafts awaiting the owner's wording check. Not verified on a device.
8. Then needs-owner work: corpus collection and device runs (p95), capture processing, languages, flags.

## Questions for the owner

1. Can you supply consented real receipt images (how many, which countries/languages), and where may they
   live, given they must not enter the public repo?
2. Which receipt languages must be supported at launch (English only, or Hindi/Telugu scripts too), and what
   APK/IPA size increase is acceptable for extra models?
3. Where should telemetry go beyond `console.warn` (Sentry breadcrumbs, Worker endpoint, none), and is the
   proposed dimension list acceptable for the privacy policy / store data-safety forms?
4. Who runs device checks (Android and iOS models) for p95 latency, #31 and #39–#41, and on which builds?
5. What accuracy/latency bar must itemization meet before `receiptItemization` is turned on, and in what
   order should the other off-by-default flags be enabled?
6. Is a preview/retake step acceptable in the camera flow (one extra tap per scan)?
