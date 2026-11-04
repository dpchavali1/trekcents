# OCR accuracy corpus

Plan item 1.1 in [`docs/REVIEW_IMPROVEMENTS_PLAN.md`](../../../docs/REVIEW_IMPROVEMENTS_PLAN.md). Each case stores
what an OCR engine recognized and what the receipt really says. `corpus.test.ts` replays every stored read
through the same text path as a real scan (`mergeLayoutRows` for positioned reads, join, `repairOcrText`,
`parseSharedText` with `sourceKind: 'IMAGE'`, `parseReceiptItems`), so the parser is scored on exact engine
output, separately from how well the engine read the pixels.

```bash
pnpm exec jest tests/share/corpus          # check every read
pnpm run corpus:report                     # per-engine, per-field scorecard and p95 job time
OCR_CORPUS_MANIFEST=/abs/private/manifest.json pnpm run corpus:report   # add consented reads
```

## Case format (`manifest.json`, `version: 1`)

| field | |
|---|---|
| `id` | unique across the public and private manifests |
| `source` | `synthetic` (may be committed) or `consented` (private manifest only) |
| `origin`, `tags`, `note` | where the case came from, free labels, why an expectation is what it is |
| `capturedAt` | epoch ms; dates without a year resolve against it (default 1 Nov 2026) |
| `image` | private only: `{ ref, sha256 }` pointing outside the repo |
| `reads` | per engine (`synthetic`, `mlkit`, `vision`, `tesseract`): exactly one of `lines` (string[], `recognizeLines` order) or `layout` (`RecognizedLine[]`, from `recognizeLayout`); optional `durationMs` (whole job) and `device` |
| `expected` | any of `amountText`, `currencyCode`, `merchant`, `transactionDate` (`YYYY-MM-DD`), `items` (`{ name, quantity, amountMinor }[]`). `null` = must not be read; absent = not scored |
| `gaps` | per engine, the fields the parser currently gets wrong. The test fails when a gap starts matching, so remove it then |

A read passes when every expected field outside `gaps` matches. To record a device read in a dev build, start
Metro with `EXPO_PUBLIC_DEBUG_OCR_TEXT=1` (`debugOcrText` in `src/data/diagnostics.ts`) and paste the logged
lines under the engine key. That log is already redacted and joined after `repairOcrText`, so it gives `lines`,
not `layout`; recording positioned reads needs a dev-only capture that does not exist yet.

## Seed

The 52 synthetic texts from `../fixtures/receipt-formats.json` (amount/currency kept, plus the fixture's
merchant, which that test never checked) and the restaurant receipt from `receiptItems.test.ts`, also as an
ML Kit-style positioned read where names and prices come back as separate column blocks.
Merchant is the weak field (about a third right), mostly because the fixture names the brand ("Grab",
"Amazon") where the parser reads a different line; those are recorded as `gaps`, not fixed here.

## Privacy

Real receipts never enter this repo: not the image, not the recognized lines. Keep consented cases in a private
manifest (same format, `source: "consented"`) and point `OCR_CORPUS_MANIFEST` at it. Redact names, card and
phone numbers, addresses and order IDs in recorded lines before sharing a private manifest.
