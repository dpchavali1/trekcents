# PR-06a — Receipt consistency check before item assignment (approved 2026-10-22)
Module 3 of PR-06 only. Voice, quick actions and email forwarding remain unapproved.

**Change:** `computeDraft` also checks the printed subtotal against the items (previously parsed, never shown). When the
printed subtotal or total disagrees, `needsCheck` is true and the split sheet's Done is disabled until the user taps
"Continue anyway". The acceptance is keyed to the exact mismatch, so editing a price asks again.
**No new** dependencies, permissions, network calls, schema or stored fields (item names still never leave the form).
**Success metric:** a receipt with a missed/misread item can no longer be applied without the user seeing the numbers disagree.
**Tests:** `tests/ui/itemizeForm.test.ts` (agree, missed item, tax-inclusive, 1-cent gap, accept then edit, no printed numbers).
**Web:** `ItemizeFields` shows the same notices and button, and `ExpenseDialog` blocks submit while `needsCheck`. The web form never sets the printed numbers today (it does not read receipt items), so the gate is inert there until it does.
**Not verified:** on-device UI and the web gate in a real browser.
**Rollout:** behind the existing `receiptItemization` flag.
