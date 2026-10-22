# PR 03 — Paste Transaction + Smart Defaults
**Depends on:** mobile Inbox from PR 02.

## Goal
One deliberate tap to paste a transaction and prepare an expense, with intelligent group/category/split suggestions that never silently commit.

## Inspect
`src/share/parser.ts`, `src/share/amounts.ts`, `src/share/profiles.ts`, `src/share/state.ts`, `src/features/sharing/ShareImportScreen.tsx`, home Capture CTA and existing group picker; current clipboard dependency and privacy manifest before adding a package.

## Implement
- Paste view presents explicit Paste button and editable multiline input; never read clipboard on mount/background, never auto-watch clipboard, handle permission/privacy prompts safely.
- Reuse `parseSharedText`, rejection filters and same review/Inbox handoff. Text can save to Inbox even with no parsable amount. Cap input lengths; don't log/store raw text beyond chosen draft retention.
- Add `Paste transaction` to the Home Capture menu built in PR 02a (it already has `Scan bill` and `Review Inbox`).
- Preselect the last-used valid writable group only; user can always change it. Learned merchant->group moves to PR 04. Validate payer and split participant membership at review. Explain defaults minimally, not a modal.
- Strengthen negative examples (OTP, refunds, incoming credits, card bill payment, pending) and ambiguous currency confirmation.

## Acceptance
Paste disabled/empty/canceled cases, Android/iOS clipboard permissions, accounts/groups changed, group member left, multiple currencies, correct duplicate warning, no extra expense path, screen reader labels; parser fixtures for US/India text.

## Exclusions
No notification access, SMS reading, clipboard background monitoring, automatic app discovery, web capture and voice.

## Claude report
Files + tests + end-user path screenshot description + unverified device cases. Stop.
