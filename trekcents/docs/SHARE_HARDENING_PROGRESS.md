# Share-to-MoniSplit hardening — progress

Source: external review (2026-10-18). Order: reliability → accuracy → UX → benchmarks.

## Phase 1 — Reliability
- [x] P0 iOS extension kept only 2000px long edge → long screenshots unreadable. Now keeps a 1080px short edge up to 8000px long (`ShareStore.swift`, both copies: `plugins/share-extension/` and `ios/MoniSplitShareExtension/`). Needs a device test with a 1080x5500 screenshot (extension memory limit).
- [x] P0 OCR no longer depends on the attach toggle (`ShareImportScreen.tsx`): the receipt copy is always prepared; the toggle only decides whether it is saved; the copy is deleted when not attached.
- [x] P1 claim/commit in `claimEnvelope` (`shareInbox.ts`): ledger + delete only after the attachment copy succeeds; a failed copy stays pending until the 24h TTL.
- [x] P1 segmenter reads up to 32k chars of OCR text (`MAX_SEGMENT_TEXT`); single-receipt parse still 8k.
- [x] P1 negative tests for the rupee repair (rand, stray glyphs).

## Open
- [ ] P1 OCR timeout: fixed 10s, native work not cancellable. Plan: stale-result guard + one retry on a cropped/tiled copy for tall images.
- [x] P1 inferred currency: OCR reports `currencyInferred` when repair inserted a ₹; the screen warns and skips the one-tap card.
- [ ] Phase 2: separate OCR copy (full-res, tiled) from attachment copy (compressed); source-aware adapters (Uber/Ola/delivery); fixture library.
- [ ] Phase 3/4: compact review polish, funnel metrics, real-device benchmarks.
