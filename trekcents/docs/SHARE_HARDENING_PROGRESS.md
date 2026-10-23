# Share-to-MoniSplit hardening — progress

Source: external review (2026-10-18). Order: reliability → accuracy → UX → benchmarks.

## Phase 1 — Reliability
- [x] P0 iOS extension kept only 2000px long edge → long screenshots unreadable. Now keeps a 1080px short edge up to 8000px long (`ShareStore.swift`, both copies: `plugins/share-extension/` and `ios/MoniSplitShareExtension/`). Needs a device test with a 1080x5500 screenshot (extension memory limit).
- [x] P0 OCR no longer depends on the attach toggle (`ShareImportScreen.tsx`): OCR reads its own copy (see below); the toggle only decides whether the compressed receipt is prepared and saved.
- [x] P1 claim/commit in `claimEnvelope` (`shareInbox.ts`): ledger + delete only after the attachment copy succeeds; a failed copy stays pending until the 24h TTL.
- [x] P1 segmenter reads up to 32k chars of OCR text (`MAX_SEGMENT_TEXT`); single-receipt parse still 8k.
- [x] P1 negative tests for the rupee repair (rand, stray glyphs).

- [x] Separate OCR copy (`src/data/ocrImage.ts`): full-quality re-encode, read and deleted; the compressed receipt is prepared only when attached.
- [x] P1 OCR timeout fallback (`recognizeWithFallback`, `src/share/ocrTiles.ts`): on timeout / error / empty / unparseable read, tall images are re-read in overlapping bands, one at a time. A timed-out native read can't be cancelled; its result is ignored.
- [x] Attach default off; offered pre-selected only when the bill can't be read.

## Open
- [~] Worldwide receipt formats: 52 SYNTHETIC samples (`tests/share/fixtures/receipt-formats.json`, modelled not real). Fixed: wider total labels (Bill total, To pay, Net payable, Total with tip, Grand total wins over partial totals), tax cues (CGST/SGST/Taxes), Swiss `1'234.50`. 47/52 pass. Decimal commas (`8,10 €`, `EUR 1.234,56`, `R$ 35,09`) are read ONLY next to €/R$/EUR/CHF/BRL/MXN/PLN/SEK/NOK/DKK/CZK; a bare `8,10` or `₹8,10` stays unread, and `1.234,56` is never read as 1.23456. ¥, 円, 원 and RM are now read as JPY/JPY/KRW/MYR, and `Amount due` reminders are rejected as NON_EXPENSE (unless the text looks like a receipt). Known gaps (5, listed in the fixture): DiDi `$ ... MXN`; Zomato `Total savings` line; US POS blank `Tip ____` lines; `Net Amount` total label; INR receipt with no currency symbol. Merchant filler words (`by`, `via`) are not covered by the amount fixtures. Japanese/Korean total labels (合計, 합계) are still not recognised: those samples pass because the single marked amount is found. Swiggy/Zomato wording is from memory. Still want real screenshots.
- [ ] Validate extracted total against payment lines; OCR line ordering.
- [~] Review screen: uncertain amount/description now get an in-place warn border + hint (Field `hint`, ExpenseForm `uncertain`); no test yet. Group-suggestion confidence and pre-save duplicate check still open.
- [ ] Optional crop/retry for the user.
- [x] Funnel metrics: events already covered received -> saved; `share_added_expense` now carries `amountEdited` YES/NO/NA (no amounts logged).
- [ ] Real-device benchmarks (cold/warm), incl. iOS extension memory with a 1080x5500 image.
- [x] A pending image share that fails to copy no longer blocks the others (`useInboxShare` tries each in order); it stays pending until its 24h TTL.
