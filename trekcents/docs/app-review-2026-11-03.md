# App and OCR review — 3 November 2026

## Scope and conclusion

Reviewed mobile capture, sharing, OCR, receipt parsing, itemization, receipt storage/upload, offline synchronization, money arithmetic, diagnostics, feature flags, expense-list rendering, and the corresponding web receipt flow. This is a source review with automated checks and direct parser reproductions, not a physical-device camera/recognition benchmark or a complete security audit. No production data or services were modified.

The app has a sound foundation: exact minor-unit arithmetic, an idempotent persisted outbox, account/environment isolation, independent receipt uploads, authenticated receipt reads, and privacy-conscious production crash reporting. OCR's principal weakness is inconsistent interpretation after recognition. Changing OCR engines alone will not fix the reproduced failures below.

Priority: P1 = wrong monetary result or misleading reconciliation; P2 = reliability, coverage, or privacy issue; P3 = incremental improvement. Feature-gated findings are explicitly identified.

## Confirmed findings

### 1. P1: three-decimal bill totals can become an entirely different amount

Location: `src/domain/receiptTotal.ts:21–30, 59–65`.

Direct reproduction:

```ts
findReceiptTotal(['Grand Total KWD 12.345'], 'KWD')
// { amountMinor: 345000, confidence: 'HIGH' }
// Expected: 12345 minor units, i.e. KWD 12.345.
```

The amount expression supports only one or two decimal places and lacks complete numeric-token boundaries. It can resume matching inside the original amount; the last fragment wins. This reader powers mobile bill checks/scans and the web receipt checker. A high-confidence result here describes label strength, not correct recognition or tokenization.

Recommendation: tokenize complete numbers, use the currency exponent, reject partial matches, and test KWD/BHD/OMR plus malformed numeric tails. Treat disagreement or truncation as a review state.

### 2. P1: total selection differs between share, scan, and itemization

Locations: `src/domain/receiptTotal.ts:16, 50`; `src/share/receiptItems.ts:93–95`; `src/share/receipt.ts:48–63`.

For these lines:

```text
CAFE
Food USD 100.00
Subtotal 100.00
Total USD 100.00
Tip 20.00
Total including tip USD 120.00
Thank you
```

- Sharing selects 120.00.
- `findReceiptTotal` selects 100.00 because its exclusion rule rejects every line containing “tip”. Explicit scan prefers that strict result over the lenient fallback.
- Itemization returns total 100.00, no extras, and mismatch zero: it stops at the first total and never sees the tip or final total.

The itemization result is especially misleading because the omitted charges do not produce a mismatch. Receipt itemization is **off by default**, so its exposure depends on build overrides.

Recommendation: one shared total-candidate model with final-payable precedence; scan past intermediate totals while excluding tender/change rows. Keep one fixture set that asserts identical interpretation across all entry points.

### 3. P1/P2: successful partial reads prevent the fallback intended to recover missing totals

Locations: `src/features/sharing/ShareImportScreen.tsx:392–405`; `src/features/expenses/useBillTotal.ts:18–25`.

Sharing accepts a read containing any amount, description suggestion, or rejection. Explicit scanning accepts any parsed amount. Neither requires evidence that a receipt's payable total was found.

Direct reproduction using `recognizeWithFallback`: return `CAFE\nSubtotal INR 100.00` for the whole image and provide a tile containing `Total INR 110.00`. With the sharing acceptance predicate, the recognizer is called only once. The tile is never read. Explicit scanning's amount-only predicate likewise accepts that subtotal.

Recommendation: distinguish payment screenshots from bills. For bills, retry when final-total evidence is absent or arithmetic is inconsistent. Display a fallback amount as “possible amount,” rather than “Bill total,” unless evidence supports that label.

### 4. P2: decimal-comma receipt support is inconsistent

Locations: `src/domain/receiptTotal.ts:21–30`; `src/share/receiptItems.ts:49–51`.

For `Coffee €8,10 / Subtotal €8,10 / Tax €0,90 / Total €9,00`, sharing correctly returns EUR 9.00. The strict checker returns null and itemization returns null. Explicit mobile scan may recover through its lenient parser, but the web checker and attach-time checker use the strict reader.

Recommendation: share currency-aware locale normalization across totals and items. Cover comma decimals, Swiss grouping, Indian grouping, and zero/three-decimal currencies. Unsupported formats should fail without interpreting a numeric fragment.

### 5. P2: country-prefixed dollar receipts become assumed USD

Location: `src/share/receipt.ts:69–85`.

For `CAFE / Coffee S$8.00 / Subtotal S$8.00 / Tax S$1.00 / Total S$9.00`, sharing returns 9.00 USD with `currencyAssumed: true`, rather than SGD. The general amount reader already understands S$, A$, C$, HK$, and NZ$, but the receipt currency reader does not.

Existing confirmation reduces the risk of silently saving the wrong currency, but the default suggestion remains incorrect. Itemization also fails on the S$ item syntax.

Recommendation: share currency tokenization; explicit country prefixes should outrank ambiguous bare dollar signs. Add mixed-symbol/code tests.

### 6. P2: itemization drops negative charge signs

Locations: `src/share/receiptItems.ts:91, 98–101`; `src/features/expenses/itemizeForm.ts:75–78`.

`Food 100.00 / Tax -5.00 / Total 95.00` produces a **positive** tax of 5.00 and a mismatch of -10.00. The sign is read but ignored for tax, service, and tip; draft conversion also takes absolute values. This is feature-gated by receipt itemization, which is off by default.

Recommendation: either support signed adjustments end to end or mark these receipts unsupported for automatic itemization. Never silently reverse a printed adjustment's sign.

### 7. P2: OCR has per-read timeouts but no overall job deadline

Locations: `src/share/ocr.ts:128–174`; `src/share/ocrTiles.ts:16`; `src/data/ocrImage.ts:18–21, 50–54`.

A whole-image timeout followed by eight tile timeouts can consume approximately 117 seconds with default settle waits, plus image preparation/cropping. Preparation itself is outside the recognition timeout. If native promises never settle, bounded waits allow several stale reads to accumulate across tiles; they do not enforce a global single-reader limit. iOS has native cancellation, while the generic JS abstraction cannot cancel a native read.

Recommendation: an overall deadline, explicit cancel action, progress by phase, a native concurrency gate, and a cap on abandoned reads. Stop retries when the remaining budget is insufficient. Measure p50/p95 latency on devices.

### 8. P2: scan jobs reuse the same temporary filename

Locations: `src/features/expenses/useBillTotal.ts:24`; `src/data/ocrImage.ts:16, 27–29`.

Every explicit bill scan uses `ocr-scan.jpg` and the same tile names. Changing images/unmounting sets a React `live` flag but does not stop the previous asynchronous job. A later scan can delete/replace files still being read by an earlier scan; the earlier cleanup can then delete the newer job's files. This is a code-path race, not a reproduced device failure.

Recommendation: unique IDs per OCR job, ownership-scoped cleanup, and stale-job cancellation/serialization. Test rapidly switching images while recognition is unresolved.

### 9. P2: OCR temporary cleanup misses failed moves

Location: `src/data/ocrImage.ts:24–29, 32–46`; similar ownership concern in `src/data/receiptFiles.ts`.

The file returned by `saveAsync` is not tracked; only the destination is added after `move` succeeds. If moving fails, cleanup has no reference to the newly encoded source file. Existing tests assert rejection, but do not assert deletion of that source. This can leave receipt content in cache until OS eviction.

Recommendation: track every created temporary immediately and release it in `finally`, transferring ownership only after success. Add startup cleanup for abandoned OCR files and assert actual source-file cleanup in the failure test.

### 10. P2: invalid ISO dates receive high confidence

Location: `src/share/parser.ts:187–189`.

`parseSharedText('INR 500 paid to Cafe on 2026-02-30', 'review')` returns transaction date `2026-02-30`. Unlike the other date paths, the ISO branch skips the existing calendar validator. This can prefill an impossible date; downstream validation may reject it, but the parser should not claim certainty.

Recommendation: use `isoDate` for every branch, including ISO dates; cover February, leap years, day zero, and 31-day boundaries.

### 11. P2: large expense lists render every row

Locations: `src/features/expenses/ExpenseList.tsx:183`; `src/features/groups/GroupScreen.tsx:323–447`.

The list maps all filtered expenses into views inside a scrolling screen. Each row includes formatting, participant lookups, and animation wrappers. This is a source-level scaling risk, not a measured frame-rate regression. The existing 1,000-expense SQLite test explicitly measures host data behavior, not mobile rendering.

Recommendation: virtualize the screen's expense rows with a list header for summary/filter content, avoid nesting a virtualized list in the same-direction ScrollView, and benchmark typing/scrolling with 1,000 expenses on a modest Android device.

### 12. P2: development builds log full recognized financial text

Location: `src/data/diagnostics.ts:59–60`, called by `ShareImportScreen.tsx:418`.

`debugOcrText` logs all recognized text whenever `__DEV__` is true. Release builds avoid this, but developer/tester logs can contain account details and transaction references.

Recommendation: make raw text logging an explicit temporary local diagnostic option, with redaction and clear opt-in. Keep routine event reporting content-free.

## Improvements beyond the confirmed bugs

1. **Build a real-image accuracy corpus.** Existing OCR/parser tests predominantly inject lines or mocked native results. Collect consented, redacted original images with expected amount, currency, merchant, date, and items. Include blur, glare, folds, rotation, low contrast, dark mode, small text, tall screenshots, and Hindi/Telugu receipts. Run native recognition on Android and iOS and browser Tesseract against the same corpus. Keep parser-only and recognition-quality metrics separate.
2. **Unify scan orchestration.** Shared images use prepared copies and tile fallback; attached-photo checks and itemization call recognition directly. Itemization reads the compressed attachment and has no tile fallback. Give every caller the same job lifecycle, layout data, file ownership, and deadline, with different acceptance policies.
3. **Improve capture quality before recognition.** Add a receipt framing guide, preview/retake, crop and rotate controls, and useful blur/glare feedback. Evaluate deskew/contrast processing against the corpus before adopting it. Native OCR copies currently share the storage resize policy; benchmark a distinct OCR policy instead of assuming higher JPEG quality preserves small text.
4. **Make evidence visible.** Distinguish a final printed total from a heuristic amount. Show alternative totals when plausible; require explicit review for inferred currencies or inconsistent arithmetic. Preserve line locations long enough to highlight the source value in the image.
5. **Define language support.** Android explicitly uses Latin ML Kit, web starts Tesseract with `eng`, and iOS does not explicitly configure language selection here. Do not imply equal language coverage. Evaluate selected target languages on each platform before extending support.
6. **Measure useful success.** Current share events include failure codes, confidence, and an amount-edited signal. Add content-free job duration buckets, engine/platform, fallback usage, cancellation, final-total-found, and correction/abandonment rates. Ensure “success” requires the fields that the user needed, rather than merely a merchant suggestion.
7. **Keep feature rollout narrow.** Itemization, advanced splits, multiple payers, recurring expenses, settlement requests, imports, and guest links are off by default. Fix and benchmark the scan/share path first; enable additional flows one at a time with cross-platform acceptance tests.

## Verification

- Mobile lint: passed (`pnpm exec expo lint`).
- Mobile, web, Worker, and admin UI TypeScript: passed (`pnpm exec tsc --noEmit` in each project).
- Node tests: 8 passed.
- Full mobile Jest run: 156 suites, 1,844 tests passed (`pnpm exec jest --runInBand --watchman=false`).
- Focused OCR suites: 4 suites, 50 tests passed (`receipt`, `ocr`, `receiptItems`, `receiptTotal`). The reproductions above expose cases those tests do not currently cover.
- Web: 46 files, 368 tests passed. Canvas warnings occurred in jsdom; this does not validate actual browser recognition quality.
- Admin UI: 1 file, 3 tests passed.
- Worker: 43 files, 523 tests passed. The initial sandbox run could not open localhost; the authorized rerun outside the sandbox passed.
- This shell uses Node 22.22.2, below the app's declared Node >=24.12. Repeat the final release gate with the pinned supported runtime.
- No physical-device OCR, native build, camera permission UI, accessibility session, browser end-to-end run, or production authorization/retention audit was performed.

## Suggested implementation order

1. Fix complete numeric tokenization, currency precision, and shared final-total precedence. Add the exact monetary reproductions above as regressions.
2. Fix fallback acceptance, job IDs, cleanup, overall deadline, and stale-read concurrency.
3. Add real-image device/browser acceptance runs and report amount/currency accuracy and p95 latency.
4. Improve capture/review UI and virtualize large expense lists.
5. Expand language/receipt coverage and then enable itemization after its signed-adjustment and final-total behavior is reliable.

Reference checked: [Expo SDK 58 documentation](https://docs.expo.dev/versions/v58.0.0/) and [Expo documentation index](https://docs.expo.dev/llms.txt). SDK 58 is the installed major. No SDK-dependent implementation changes were made during this review.
