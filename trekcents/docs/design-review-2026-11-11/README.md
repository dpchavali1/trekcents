# Design review 2026-11-11 — merged findings

Five agents from agency-agents/design reviewed the code without changing anything:
UI Designer, UX Architect, UI Finish-Gate Reviewer (verdict: HOLD), UX Researcher, Brand Guardian.
The full reports are in this folder. Nothing was checked on a device.

## Decisions for the owner
- D1 **Paying by UPI.** The person who owes gets no pay button, because the payee's UPI ID stays on the payee's phone by design (`src/domain/payLinks.ts:1-3`).
  Options: (a) keep it that way, but make the link in reminders tappable and put UPI first in the method list; (b) let the payee choose to share their UPI ID with the group, so the person who owes gets "Pay via UPI".
- D2 **Global or India-first?** The guidelines say global with no currency symbol (`docs/BRAND_GUIDELINES.md:15`), but the product is UPI-first and the link-preview image shows "$28.42 Chicago" (`web/public/og-image.png`).
- D3 **".00" on amounts.** Every amount shows `₹2,350.00` (`src/i18n/money.ts:9-16`), while the brand voice and UPI apps write `₹2,350`.
- D4 **"Trip" or "group".** 48 strings say "trip"; some dialogs use both words in one sentence (`SettingsSheet.tsx:611,625`).

## High
1. The group screen stacks up to about 8 notices above the balance; put balance first and use one "Needs attention" card (`GroupScreen.tsx:471-566`).
2. Every group load error says "This group isn't on this phone" with the raw error text, and the loading screen has no Back (`GroupScreen.tsx:195-212`).
3. Invite flow: the person must sign in or enter an email before seeing which group it is (`_layout.tsx:75-87`, `web/src/routes/Join.tsx:121`); a first-timer gets "Welcome back" (`web/src/routes/SignIn.tsx:43`); no app-link or universal-link setup was found.
4. The invite join page and the guest report page use the old green/grey palette with no logo; the guest report is English-only and shows "Pay ₹X" with no way to pay (`worker/src/joinPage.ts:20-27`, `worker/src/guestReport.ts:42,133-143`).
5. People who join see no "You owe" until the owner matches them to a name, and nothing says so (`WhoAreYou.tsx:73`).
6. Telugu uses రద్దు చేయండి for Write off, Cancel, Undo and Revoke; Balance is translated as నిల్వ; Hindi "Write off" is माफ़ करें (`src/i18n/resources.json`, see the UX research report). Needs native review.
7. The app starts in English with no device-language detection, and the language choice comes only after sign-in (`src/i18n/core.ts:5`).
8. Native input borders and the off-state toggle have about 1.4:1 contrast; web already has `--line-strong` (`src/components/ui.tsx:350,178,283`).
9. Quick-pick chips show the translated label but fill the description with English (`ExpenseForm.tsx:236` vs `:239`).

## Medium
- Web input text is 15.4px, so iOS Safari zooms on focus (`web/src/styles.css:51`); there is no web type scale.
- Two money formatters disagree: phone €12,34,567 vs web €1,234,567 (`src/i18n/money.ts:11` vs `src/domain/money.ts:109`).
- Scanning from Home takes 4 taps through nested sheets on a fixed 400 ms timer (`EntryCard.tsx:102`); Scan silently picks a default group (`HomeScreen.tsx:101`); "Add expense" leads nowhere with no group (`HomeScreen.tsx:159,270`).
- The More sheet is a flat list of 13 buttons, and "Take over as owner" has no confirmation (`GroupScreen.tsx:638-670`).
- The Home card shows "your position" and "Total" as two equal numbers (`GroupCard.tsx:62,72`).
- Five different taglines exist; the official ones in `src/brand.ts:18-22` are never used; the marketing images have no source files.
- Hard-coded radius 12 appears 10+ times, plus about 51 off-scale spacing values.

## Device checks (no users needed)
- Send a Remind message through WhatsApp and SMS on Android and iOS: is the `upi://` link tappable?
- Large font size with long hi/te strings: does the balance hero wrap or truncate?
- Tapping a push notification while the app is cold (UX Architect M4, not reproduced).
