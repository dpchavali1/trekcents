# PR 04 — Compact Review Optimization
**Depends on:** PR 02 and preferably PR 03.

## Goal
For safe complete candidates, show amount, merchant, group, payer, split and Add/Edit in one screen. For uncertainty, ask for specific corrections.

## Inspect
`ShareImportScreen.tsx`, `EntryCard`, `src/share/batchCard.ts`, merchant memory helpers, duplicate logic, active membership validation, money domain helpers, localization.

## Implement
- Learned merchant->group suggestion (moved here from PR 03): only after an evidence threshold (for example 3 confirmed uses of the same merchant in the same group), always shown as a changeable suggestion, never overriding a group the user chose.
- Keep `EntryCard` as only finance commit implementation. Compact Add delegates to the same validated save (never create a second expense codepath).
- Eligibility must require known/correct currency, amount, writable group, valid payer, valid split, no material duplicate conflict, no warning transaction type, and no ambiguously selected alternative. `KNOWN/INFERRED/UNKNOWN` may be added only for fields that impact safety.
- Always visible Edit option and currency confirmation where inferred; retained receipt image optional and separate from parsing.
- Preserve UX on cold share, Scan bill, saved Inbox, Paste, multiple transactions and app-lock return.

## Acceptance
Under incomplete input compact Add never fires; one valid press creates exactly one expense; double-tap safe; cancellation retains Inbox; financial validations, currency/timezone and participant rules identical to EntryCard; accessibility and localization tests.

## Exclusions
No LLM, numeric confidence probabilities, item-level splitting, web UI redesign.

## Claude report
Eligibility rules, verified test matrix, screen-flow summary, unresolved cases. Stop.
