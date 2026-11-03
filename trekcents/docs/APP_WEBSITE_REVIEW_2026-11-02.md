# App and website review — 2026-11-02

This pass reviewed shared amount parsing, allocation, currency conversion, expense entry, receipt itemization, repayment summaries, and the website's group and expense flows. Findings come from source inspection and automated tests. This was not a physical-device usability study or a production data audit.

## Fixed

| Priority | Problem | Result |
| --- | --- | --- |
| High | Amounts, exchange rates, shares and payer contributions stripped every comma. Typing `12,50` could become `1250`. | Validate grouping before removing commas. Western and Indian grouping still work; malformed grouping produces a field error and preserves the input for correction. Decimal input uses a point. |
| High | Receipt editors used the literal expense date, while balances treat pre-start entries as occurring on the accounting start date for membership. Founding members could disappear from an item's “Everyone” selection. | Editors and balances share one automatic-membership predicate, including departure dates. Remembered itemization uses it too. |
| Medium | Pre-start explicit splits unnecessarily asked whether to include founding members before they joined. | Confirmation and member labels use the same effective accounting date as allocation. Later joiners still need confirmation. |
| Medium | Mobile split and payer sheets allowed accepting incomplete or malformed values, leaving users to discover errors at the final save. | Done requires valid, nonempty shares/contributions and, when a total is available, matching totals. Final form validation remains in place. |
| Medium | Totals could show success while another field contained an invalid amount. The website did not show invalid split values until Save. | Suppress success/remainder messages until all values parse, and show the website's per-person split error immediately. |

## Recommended next work

1. **Make the expense date visible without expanding More options on the website.** Date affects who shares a cost. `web/src/routes/ExpenseDialog.tsx` currently puts it inside that disclosure. A compact date control beside the amount would make backdated expenses easier to verify. Validate this layout at phone widths before changing the form.
2. **Show the actual per-person amounts before saving an equal split.** The current controls explain membership and show selected names, while exact and percentage modes show remainders. An allocation preview would help users verify cent rounding and selected people. Build it from the existing allocation engine, including the selected exchange rate, to keep preview and saved balances consistent.
3. **Load website translations by selected language.** The production build reports an i18n chunk of about 515 kB before gzip (119 kB compressed), with a bundle-size warning. Both shared and web translation tables are imported eagerly. Measure startup on a throttled mobile connection, then split language resources while preserving immediate error messages and language switching.

Advanced split and itemization options remain subject to the existing feature flags. No flags, native projects, dependency versions, or deployment settings were changed. No changes were published.

## Verification

- App: Expo lint and TypeScript checks.
- Web: TypeScript check, production build, full existing Vitest suite, and new expense-dialog regressions.
- Worker: TypeScript check because money and allocation modules are shared with server validation.
- App regressions cover malformed amount/rate grouping, share parsing, pre-start membership, itemization, split completion, and payer feedback. Existing monetary invariants exercise exact allocation and zero-sum balances.

The environment runs Node 22.22.2; the app declares Node >=24.12. Successful checks here do not replace running the release checks on the declared Node version or exercising native screens on iOS and Android.
