# Share-to-MoniSplit: smarter parsing and faster review

Status (2026-10-12): A and B implemented and tested (519 jest tests, tsc and lint clean), uncommitted. C not started.
Not yet verified on a device: the one-tap card and chips layout, and the hi/te strings added to resources.json (machine-written, need native review).
Principle: still user-initiated Share only, all on-device, nothing is ever auto-added, raw shared text/OCR never stored.

## Review of the external suggestions against the code

| # | Suggestion | Verdict |
|---|---|---|
| 1 | Bank/provider profiles | Do, but small: a data table giving date order, status cues and a merchant pattern. Patterns are best-effort until we have real samples (see risks). |
| 2 | Richer states | Do as a non-blocking `kind` (PENDING, CASH_WITHDRAWAL, TRANSFER, FEE, SUBSCRIPTION). Refunds stay a `REVERSAL` warning: there is no refund/negative-expense model, so "Record as refund" needs a product decision first. |
| 3 | Amount scoring | Do first. Also expose up to 3 alternative amounts as tap-to-switch chips when the top two are close, instead of silently guessing. |
| 4 | Merchant normalization | Do. Pure function, alias table + prefix/suffix stripping. |
| 5 | History category suggestions | Mostly exists: description = merchant, and `classify()` already applies per-group category overrides. Normalization (4) makes those matches hit more often. No new code beyond that. |
| 6 | One-tap card | Do, with strict eligibility (below). |
| 7 | merchant -> last group | Do, local only, stores normalized merchant key + group id, capped, wiped by `clearShareState`. Suggests (orders first / badge), never auto-selects. |
| 8 | Duplicate confidence | Do: EXACT / PROBABLE / POSSIBLE with matching copy. |
| 9 | Multi-transaction screenshots | Phase C. Needs OCR line geometry; native work. |
| 10 | Receipt parsing | Phase C. Subtotal/tax/tip/total labels already fall out of amount scoring (A1). |
| - | Numeric dates | Do: unambiguous when a part > 12; otherwise use a profile/currency day-order hint, else leave the date empty. Never guess silently. |
| - | iOS Vision OCR, extension localization | Phase C, native, needs a device build to verify. |

## Phase A: parser engine (pure TS, table-driven tests)
- A1 `src/share/amounts.ts`: collect all money mentions, score by nearby words, pick best, return `alternatives`. Balance/limit/cashback/reward are excluded when any other amount exists. Close scores downgrade confidence to MEDIUM.
- A2 `src/share/merchants.ts`: `normalizeMerchant()` (strip POS prefixes, trailing store numbers/city/state, alias table, title-case ALL CAPS) and `merchantKey()` for matching.
- A3 `kind` detection in `parser.ts`.
- A4 numeric dates with order hint.
- A5 `src/share/profiles.ts`: provider cues -> date order + merchant pattern.
- Bump `PARSER_VERSION` to `share-parser-v2`.

## Phase B: using local history and a faster review
- B1 `duplicate.ts`: `duplicateLevel()` returning EXACT | PROBABLE | POSSIBLE | null; keep `findLikelyDuplicate` API for the screen.
- B2 `state.ts`: merchant -> group memory; `groupPickerModel` suggested group.
- B3 One-tap card in `ShareImportScreen`. Eligible only when: amount HIGH, currency known and not assumed, merchant present, no `rejectedReason`, no warning `kind`, no duplicate, group resolved, payer resolved, and no close alternative amounts. Otherwise the existing flow. Edit opens the full EntryCard; Add saves through the same validated path as EntryCard (not a bypass).
- B4 Screen: kind notices, alternative-amount chips, tiered duplicate copy.

## Phase C (separate sessions, needs device builds)
iOS Vision OCR in `modules/monisplit-share`; multi-transaction segmentation; receipt mode; extension localization (en/hi/te).

## Risks
- Bank patterns are written from public message formats, not real samples. Collect real, redacted samples into `tests/share/fixtures` before trusting them.
- One-tap Add must reuse EntryCard's validation/save code; a second save path would drift.
