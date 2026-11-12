# UI Finish Gate: MoniSplit (native app + web), 2026-11-11

Reviewer role: UI Finish-Gate Reviewer. Read-only code review of branch `release-vc11` (732367d). No repo files were changed.
Judged against `docs/BRAND_GUIDELINES.md` and `docs/UX_REFRESH_PLAN.md` (phases 0–4).
Not re-proposed: Share app being link-only, and the receiver-alone payment change.

**Limitation:** this is a code-level review with no screenshots. Findings about layout (F8) give a device check as the
verification condition. The role's rule is "visible evidence for every claimed improvement", so the gate cannot move
to PASS without the device run that the UX plan already lists for each phase.

## Decision: HOLD

The structure fits the product. Your own position comes first, payments that need confirmation have their own states,
and Hindi wording is consistent ("हिसाब बराबर"). There is a "Pooja & temple" category, "Petrol" quick picks, INR lakh
grouping, and OCR tuned to UPI screens. These choices are specific to this product and not generic.

What keeps the gate on HOLD is drift in the words and numbers people read most often:
- One user-facing noun for the group: the app says "trip" in 48 strings, including destructive dialogs.
- How amounts are written: `.00` on every amount, and two formatters that disagree.
- The settle-up path has no clear UPI handoff.

## Product lens

The users are Indian friend groups on trips and flatmates sharing a home. They record who paid, often by sharing a
UPI confirmation screenshot, and then settle up over UPI. The first thing to read is **your own position**: "You owe
₹X" or "You get back ₹X". The everyday task is "add the payment I just made". Settling up is less frequent but high
risk: someone pays, the other person confirms, and the balance changes. The app is in English, Hindi and Telugu, and
amounts are in rupees with lakh grouping.

## Findings

### High

**F1. "Trip" and "group" are both used for the same object, even in delete and sign-out confirmations.**
Evidence: 48 resource keys say "trip" and 158 say "group" (`src/i18n/resources.json`). Some confirmations use both
words in one sentence: "This permanently deletes every trip, person and expense stored on this phone. Groups kept in
the cloud are not deleted." That dialog comes from `src/features/settings/SettingsSheet.tsx:611` and `:625`. Similar
mixes appear at `src/features/settings/EmailSignIn.tsx:140` ("account has groups … its trips are replaced"),
`src/features/categories/ManageCategoriesSheet.tsx:75` ("No remembered choices in this trip."), and the reminder tone
"Trip is over" (`src/features/dashboard/dashboardModel.ts:59`, `web/src/routes/Group.tsx:495`). Flatmates do not have
trips. In a destructive dialog, two nouns make people unsure what is being deleted.
Fix:
- Use "group" in every UI string. Keep "trip" only in examples ("like “Goa trip”").
- Rename the "Trip is over" tone to "Wrapping up" and its body to "“{3}” is wrapping up". Do the same for "trip
  wrap-up", "trip PDF" and "sample trip".
- Update the hi/te entries to match.
Verify: `grep -ci '\btrips\?\b'` over the resources.json keys returns only example strings.

**F2. Quick-pick chips show the translated label but fill in the English text.**
Evidence: `src/features/expenses/ExpenseForm.tsx:236` renders `tr(q.label)`, for example "पेट्रोल". But `:239` writes
`description: q.label`, which is the English "Petrol", and `:237` compares the English text to decide which chip is
selected. A Hindi or Telugu user taps a chip in their script, and English text appears in the field and in the shared
record.
Fix: decide on purpose which language a shared record uses. If it is the user's language, fill and compare against
`tr(q.label)`. If English is intended for mixed-language groups, show the same English text on the chip so the tap
puts in what it shows.
Verify: a UI test in `hi` asserts that the description field equals the chip text after the tap.

**F3. Every amount shows paise (".00"), but UPI apps and the brand voice use whole rupees.**
Evidence: `src/i18n/money.ts:9-16` and `src/domain/money.ts:116-121` always add the fraction from
`minorToDecimalString`. So Home cards, the hero balance and the payment rows read "₹2,350.00". The brand voice example
is "You get back ₹2,350" (`docs/BRAND_GUIDELINES.md:209`). The UPI screens the app parses show "₹139"
(`src/share/ocr.ts:38`).
Fix: in display formatters only, leave out a fraction that is all zeros. Keep exact decimals in the amount field, CSV
and `conversionText`. Paise still show when they are not zero ("₹2,350.50").
Verify: unit tests in `tests/domain/money.test.ts` cover ₹2,350, ₹2,350.50 and ₹12,34,567.

### Medium

**F4. Two money formatters disagree, sometimes on the same screen flow.**
Evidence:
- The native formatter `src/i18n/money.ts:11` groups every currency with `Intl` en-IN/hi-IN/te-IN, so a EUR group
  shows "€12,34,567.00" on the phone.
- The domain formatter `src/domain/money.ts:109-111` uses lakh grouping only for INR, so the web shows "€1,234,567.00"
  (`web/src/routes/Group.tsx:369`).
- Native screens use both: `src/features/expenses/ScanResult.tsx:27` and
  `src/features/sharing/ShareImportScreen.tsx:686,970` use the domain one. Everything else uses the i18n one.

Fix: one display formatter. Use lakh grouping only for INR (Western grouping for other currencies), and Latin digits.
Use it on native and web.
Verify: a snapshot test formats a EUR amount and an INR amount through every import path.

**F5. The Payment details screen puts UPI last, behind Venmo and PayPal, and the hints are generic.**
Evidence:
- `src/domain/payLinks.ts:8` sets `PAY_METHODS = ['venmo','paypal','upi']`, and
  `src/features/settings/PayHandlesForm.tsx:38` renders them in that order.
- The placeholder is `name@bank` (`PayHandlesForm.tsx:8`).
- The validation error is "That doesn't look right." (`:47`), which does not say what format is expected.

Fix:
- Show UPI first, or show it alone, when the default currency is INR.
- Change the placeholder to a real-looking UPI ID ("yourname@okaxis").
- Change the error to "Enter a UPI ID like name@okicici".
- Add a "Find it in GPay / PhonePe / Paytm under your profile" hint.

**F6. The UPI link in a reminder probably isn't tappable where reminders are sent.**
Evidence: `src/features/groups/GroupScreen.tsx:284-286` adds "Pay via UPI: upi://pay?pa=…&am=…" to the shared text
(`src/domain/payLinks.ts:43`). WhatsApp and most SMS apps only make http(s) links tappable, so the friend sees a long
raw URL. The settle-up card (`src/features/dashboard/Dashboard.tsx:166-180`) gives the payer no UPI handoff at all.
Fix: in the reminder, add a plain "UPI ID: name@bank · ₹2,350" line above or instead of the raw link.
Verify: send a reminder on WhatsApp on both test phones and record whether the link can be tapped.

**F7. The "settled" state has 4 English phrasings and 5 Telugu ones.**
Evidence:

| Where | English | Telugu |
|---|---|---|
| `src/features/groups/homePosition.ts:14` | "All settled" | "అన్నీ సెటిల్ అయ్యాయి" |
| `src/features/dashboard/Dashboard.tsx:124` | "You're settled up" | "మీ లెక్క సరిగా ఉంది" |
| `Dashboard.tsx:84` | "All settled up" | "అన్నీ సరిపోయాయి" |
| `Dashboard.tsx:188` and `:220` | "Everyone is even" | "అందరి లెక్కలు సమం" |
| — | "Settled" | "లెక్క సరిపోయింది" |

Hindi uses "हिसाब बराबर" every time. Telugu does not.
Fix: use one phrase per state, either "Settled up" or "Everyone is settled up". In Telugu, build both on the root
"లెక్క సరిపోయింది". Add this to the hi/te native review that is already pending.

**F8. The hero balance can break in the middle of a lakh amount at large font sizes.**
Evidence: `src/features/dashboard/Dashboard.tsx:123` uses `fontSize.hero` (34, scaled further by Dynamic Type) with
no `adjustsFontSizeToFit`, `numberOfLines` or `maxFontSizeMultiplier`. "₹12,34,567.89" at 200% font is wider than a
360 dp screen and has no space to break at. The group total already handles this at `GroupCard.tsx:72-74`.
Fix: add `numberOfLines={1} adjustsFontSizeToFit` to the hero amount, as GroupCard does. F3 also shortens the string.
Verify: device check on the SM-S948U1 at the largest font, with a 7-digit INR balance.

**F9. The empty Home state is generic and assumes a trip.**
Evidence: `src/features/groups/HomeScreen.tsx:192-195` shows "No groups on this phone yet." followed by the brand
promise and then "Start one for your next trip, or join with the invite link a friend sent you." It doesn't mention
flatmates or a shared home. It doesn't mention the main differentiator either: sharing a UPI screenshot to MoniSplit
(BRAND §8). It says "invite link", but the button next to it says "Join with code" (`:164`).
Fix: "Make a group for a trip or your flat. Then share a UPI payment screenshot to MoniSplit and it becomes an
expense." Make the join copy say "invite link or code".

**F10. The web hero doesn't name UPI and adds a tagline the brand guide doesn't list.**
Evidence: `web/src/routes/Home.tsx:150` and `:163` say "payment or screenshot" or "payment confirmation", with no
UPI, GPay or PhonePe. `:161` adds the headline "Capture first. Review once. Settle clearly." The guide says to use one
messaging hierarchy, with the payoff line "Spend together. Settle clearly." (`docs/BRAND_GUIDELINES.md` §2, §12 "use a
different tagline on every surface").
Fix: say "a UPI payment confirmation (GPay, PhonePe, Paytm) or a bill photo" in the explanation. Replace the H2 with
"Spend together. Settle clearly."

**F11. The categories and default quick picks assume a trip.**
Evidence: the defaults are Dinner, Petrol, Travel and Hotel (`src/domain/quickpicks.ts:30-35`). The built-in list
(`src/domain/categories.ts:6-19`) has no Rent and no household help (maid or cook), which are the most common
flatmate splits. "Bills & utilities" is the only match.
Fix: add "Rent" and "Household help" as built-in categories, with hi/te entries. Pick the default quick picks from
group history, which already happens after use, so the empty-group defaults are the only thing to change.

### Low

**F12. Some radii are off the token scale, and font weights are often hard-coded.**
Evidence: `borderRadius: 12` appears 8 times, but the tokens are sm 10, md 14 and lg 20 (`src/theme/tokens.ts:133`).
The sites are:
- `src/features/expenses/ExpenseList.tsx:283`
- `src/features/sharing/BatchItemCard.tsx:28`
- `src/features/sharing/ShareImportScreen.tsx:969`
- `src/features/app/JoinBanner.tsx:14`
- `src/features/sharing/ShareInboxGate.tsx:116`
- `src/features/expenses/ExpenseForm.tsx:379`

The share-flow cards (radius 12, accent border) look different from `Card` (radius 20, shadow). There are also 58
`fontWeight: '7xx'/'8xx'` literals against 22 `weight.*` token uses (for example `Dashboard.tsx:123`, `:131`). The web
side is fully tokenized (`web/src/styles.css` uses only `var(--radius-*)`).
Fix: use `radius.md` and `weight.*` throughout.

**F13. The sync badge builds its count text by joining pieces.**
Evidence: `src/components/StatusBadge.tsx:34` builds `${count} ${tr("need attention")}`. That gives "1 need
attention" in English and fixed word order in hi/te. The badge says "Saved on phone", but the brand voice is "Saved on
this phone." (BRAND §7).
Fix: use whole templates, `tr("{0} needs attention")` and `tr("{0} need attention")`, and pick one with the existing
`plural` helper.

**F14. Times use the device language instead of the app language.**
Evidence: `src/features/groups/HomeScreen.tsx:179` and `src/features/groups/GroupScreen.tsx:461` call
`toLocaleTimeString([], …)`. The dates beside them use `locale()` (`JoinSheet.tsx:123`). The web does the same at
`Home.tsx:206` and `Group.tsx:415`.
Fix: pass `locale()` on native and the active web locale on web.

**F15. Launch edge: the App Store link is still a placeholder.**
Evidence: `src/brand.ts:28-32` has the placeholder `id0000000000`. Because of it, `web/src/routes/Home.tsx:156` says
"iPhone coming soon" while iOS 1.0 is in review.
Fix: set the real App Store ID the day the app is approved. Track this on the launch checklist.

No dead buttons were found: there are no empty `onPress`/`onClick` handlers. The only TODO in the UI path is F15. All
action rows that can overflow use `flexWrap: 'wrap'`, so long hi/te button labels (for example te "చెల్లించినట్లు
గుర్తించండి", 2.2× the English) wrap and are not clipped. Every resource key has hi and te entries.

## Finish-gate criteria

| Criterion | Result | Basis |
|---|---|---|
| 1. Product legibility | **FAIL** | Native group and Home cards lead with ₹ position (PASS). The empty Home (F9) and web hero (F10) never name UPI or flatmates, and "trip" framing (F1) narrows the product. |
| 2. Hierarchy | **PASS** | Your position is the hero and the total supports it (`GroupCard.tsx:59-66`, `Dashboard.tsx:119-133`). There is one primary Add expense button. Payments are collapsed. |
| 3. Pattern fit | **PASS with notes** | Confirm received / Not received, waiting-for-confirmation and the reminder tones fit the job. The UPI handoff is weak (F5, F6). |
| 4. States | **FAIL** | The settled state uses different words (F7), count copy is built from pieces (F13), and confirmation dialogs mix two nouns (F1). Loading, error, offline and pending states exist and are worded well. |
| 5. Responsive / narrow + long strings | **UNVERIFIED (HOLD)** | Wrapping rows are good. The hero amount overflow (F8) needs device evidence at the largest font with hi/te. |
| 6. Implementation fidelity | **FAIL** | Two money formatters (F4), off-scale radii and weight literals (F12), and the chip label vs value split (F2). |

**To reach PASS:** fix F1–F4 and F7–F8, then run the device check (SM-S948U1 and the iPhone, at the largest font, in
hi and te, with a 7-digit INR balance). F5, F6 and F9–F11 are product-specificity work that can follow, but it should
be planned now. F12–F15 are cleanup.
