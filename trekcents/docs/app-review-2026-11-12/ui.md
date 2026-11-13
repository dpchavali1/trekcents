# UI review 2026-11-12: screens beyond Home

Scope: GroupScreen + Dashboard, ExpenseList/EntryCard/ExpenseForm/ExpenseSheet, RepaymentSheet, HistorySheet, SettingsSheet,
PersonalSpendingSheet, Inbox, Paste. Reference = new Home (`HomeSummary.tsx`, `GroupCard.tsx`, home-redesign ui-design.md).
Static read of source, no device run. Tokens only. Not re-proposed: design-review-2026-11-11 items; ".00" and "Group" kept.

Scale at default 0.85: body 14, small 13 (leading 17), heading 20, title 26, hero 29. Only finding 2 bypasses `type`. Home's money pattern to copy: tone icon + coloured label word, amount
`fontWeight hero` + `tabularNums` + `numberOfLines={1}` + `adjustsFontSizeToFit minimumFontScale={0.7}` (HomeSummary.tsx:29-34).

## Ranked findings
### 1. High. Group balance hero is not the Home pattern and can wrap (Dashboard.tsx:136-145)
- The "You owe / You get back" amount is a bare `Text` at `fontSize.hero` 800 (Dashboard.tsx:140): no `numberOfLines`, no
  `adjustsFontSizeToFit`, no `tabularNums` on the hero (only on the total at :149). `INR 1,23,456.00` at 29pt plus a large OS
  font wraps to two lines; in hi/te the label also grows. The zero state reuses the hero size for a sentence (:141).
- Meaning is the label word + colour, but there is no icon (Home has arrowIn/arrowOut), and the card is a plain `Card` on `surface`
  while Home's equivalent is `surface2`. The group screen ignores Home's "Hide amounts" choice (Home hides, the group shows); at least
  decide on purpose (see Open question).
- Change: replace :136-145 with a `GroupBalance` built like `Side` in HomeSummary: row `Icon arrowIn|arrowOut size 16` + label
  `small semibold` coloured `t.good|t.bad`; amount `fontSize.hero`... use `fontSize.title` (26) `weight.hero` `tabularNums`,
  `numberOfLines={1}` `adjustsFontSizeToFit minimumFontScale 0.7`; settled state = `Icon check` + `Body` semibold "You're settled up"
  at body size (not hero). Container: `backgroundColor t.surface2, borderRadius radius.lg, padding space.lg, gap space.xs` (no border), so the
  group screen opens with the same anchor as Home. Keep `accessibilityLabel` already at :137.

### 2. High. One hard-coded 24pt amount ignores Text size; inflated and clipped at 85% (ExpenseSheet.tsx:264)
- `<Body style={{ fontSize: 24, fontWeight: '800' }}>` keeps 24 while `Body` forces `lineHeight: leading.body` (20 at 0.85), so
  glyph tops clip, and at the 85% default it is relatively 18% bigger than designed. Not tabular, no one-line guard.
- Change: use `<Text style={[{ color: t.ink, fontSize: fontSize.heading, lineHeight: leading.heading, fontWeight: weight.hero }, tabularNums]}
  numberOfLines={1} adjustsFontSizeToFit>`. Also drop `Body small muted` + raw `6` gap (:271) to `space.xs`.
- `CameraCapture.tsx:21,30,70,81` fixed 13/15px on the camera overlay: acceptable, but they ignore Text size.

### 3. High. Expense rows: amount drops under the title; amounts not tabular (ExpenseList.tsx:291-298)
- Title row is `flexDirection:'row', flexWrap:'wrap'` with a `flexShrink:1` title and an unconstrained amount. A title longer than
  about 60% of the row pushes the amount onto its own line, left-aligned, which breaks the scan-down-the-right column. No `tabularNums`.
- Change: remove `flexWrap`; `gap space.sm; alignItems:'flex-start'`. Title `Text` `flex:1 numberOfLines={2}`; amount `Text`
  `flexShrink:0 textAlign:'right'` + `tabularNums`, `weight.bold`. Settlement rows keep the same layout.
- The red border for NEEDS_ATTENTION (:285) is paired with `StatusBadge` text, so not colour-only. Good; keep.
- Spacing: row `gap: 6` (:287,302) -> `space.xs`; `Gap` 8 (:80) and `marginBottom` 8 (:164) -> `space.sm`.
- Mirror Home's card structure: line 1 title+amount, line 2 one muted `small` meta ("Asha paid · Yesterday · by shares"), a hairline
  only if a third line (edited/conversion/status) exists. Move "Edited by X" (italic, :314) into the meta line as `· edited` so
  most rows are two lines (denser list at 85%).

### 4. High. Group screen has a second primary system: bottom bar vs Home's FAB (GroupScreen.tsx:633-635)
- Home's one primary is the extended FAB (`+ Add expense`). Group uses a full-width filled bar `Button` with a border-top, 48dp plus
  insets, over every screen including "All settled". Two different gestures for the same action; the bar also eats about 72dp of a
  dense screen.
- Change: reuse the Home FAB component (right-aligned, `bottom: insets.bottom + space.lg`), list `paddingBottom` stays
  `insets.bottom + 96` (now `readOnly ? 40 : 112`, :577). Delete the `borderTopWidth` wrapper. testID `open-entry` unchanged.
- Competing filled button: the Requests button turns `tone="primary"` when it needs a vote (:26 of the action strip block, ~:565).
  A filled sm button beside a FAB makes two primaries. Use `Chip dense selected` plus a count in the label, or the quiet button with
  a `t.warn` dot; the vote is already surfaced in "Needs your attention".

### 5. High. Notice carries meaning by colour alone; tone glyphs are typed by hand (ui.tsx:399-411)
- `Notice` has no icon; `info/warn/bad/good` differ only by text/background colour (cyan vs blue is hard to separate for colour-blind
  users and in dark mode). Call sites compensate inconsistently with typed glyphs: "↑" (EntryCard.tsx:276, Dashboard.tsx:154,
  ExpenseSheet.tsx:333) and "✓" (EntryCard.tsx:333), plain text elsewhere (about 40 uses).
- Change: add a leading `Icon size 18` in the tone colour: info `info`, warn `alert`, bad `alert` (stroke 2.4), good `check`; layout
  `flexDirection:'row', gap space.sm`, body `flex:1`. Strip the typed "↑ " and "✓ " prefixes. `accessibilityLiveRegion` stays; icon is
  `importantForAccessibility="no-hide-descendants"`. Do it once in `ui.tsx`; every screen gets it.
- Notices with buttons inside (GroupScreen.tsx:605-609 Undo + OK; :613-616; RepaymentSheet.tsx:89-96) stack full-width 48dp buttons in
  a tinted box: 3 stacked rows for one message. Spec: text row, then a `flexDirection:'row' justifyContent:'flex-end' gap space.sm`
  with quiet `sm` buttons (Undo, OK). At most one filled/outlined button per Notice.

### 6. Medium-high. Mixed button styles for the same decision (several)
- Destructive-but-not-confirmed actions use `tone="secondary"` (blue outline): RepaymentSheet.tsx:98 "Delete payment", Settings "Sign out"
  (:456) identical to "Use MoniSplit on the web" (:453). Outline blue says "safe".
- Change: add Button `tone="dangerQuiet"` (transparent, `t.bad` text and 1px `t.bad` border, same sizes) or reuse `ListRow tone="danger"`
  in a `ListGroup`. Apply to Delete payment, Delete expense, Sign out, Remove from this phone. Keep the filled `danger` only inside ConfirmSheet.
- Paste screen (Paste.tsx:124,139): two filled primaries on one screen ("Paste" and "Review expense"), plus Save to Inbox, Clear, Cancel =
  five full-width buttons. Spec: "Paste from clipboard" -> `Button tone="secondary" icon="clipboard" size="sm"` aligned right of the
  Field label (or an inline trailing control in `Field`); bottom: Review expense (primary), Save to Inbox (secondary),
  Cancel (quiet) in one `gap space.sm` column; "Clear" -> small `quiet` next to the char count above the field.
- Inbox card (InboxScreen.tsx:93-95): "Review" filled + "Discard" outlined at equal width, repeated per card; with 5 items that is 5
  filled buttons. Spec: Review `secondary sm` flexGrow 1; Discard as `IconButton` trash (48dp, `accessibilityLabel`) at the right of the title row.
- Dashboard payment actions (Dashboard.tsx:120-131) are consistent, but "I paid / Confirm received" in "Your next payment" is `secondary`
  though it is the main money action: make that one `primary` (the "See all payments" list stays secondary).

### 7. Medium. Group action strip is weaker than Home's chips (GroupScreen.tsx:~548-566)
- People / Invite / Activity / Requests are four `quiet` `sm` Buttons: accent-text only, 48dp tall, `gap space.xs` (4), so the rows
  look like captions and the touch targets almost touch (4dp apart). Home uses `Chip dense` for the same level of action.
- Change: `ChipRow` of `Chip dense icon=…` with labels "People 4", "Invite", "Activity", "Requests 2". Gap `space.sm` (ChipRow
  default). Same strip, same look as Home; frees the quiet Button style for inline text actions.

### 8. Medium. Group header is noisy: freshness line, count line, role line (GroupScreen.tsx:587-602)
- Four stacked muted lines under the title: "Balances updated 6:37 PM", "3 people · INR", viewer help, plus the StatusBadge. Home dropped the
  freshness line on purpose; Group still shows it in the normal state (and "Checking for balance updates…" on every open).
- Change: show the freshness line ONLY when `freshness.failed` (same rule and a `Notice tone="warn"` one-liner "Could not refresh
  - showing saved balances", testID `group-feed-freshness` kept); drop the "Checking" text. Merge people + currency into the title's
  meta: `Heading` then one `Body muted small` "3 people · INR" with the StatusBadge inline. Raw gaps: `gap: 10` (:597) -> `space.md`, `gap: 12` (:622) -> `space.md`.
- Top padding `insets.top + 8` (:577) matches Home (`space.sm`); Inbox uses `+16` (InboxScreen.tsx:66), Paste/review shell `+24`
  (PasteScreen.tsx:102,118, InboxReviewScreen.tsx:67). Use `insets.top + space.sm` everywhere.

### 9. Medium. Balance list "Paid / Share / Balance" is three wrapped muted fragments (Dashboard.tsx:241-254)
- Per person: bold name, then `Paid X`, `Share X`, `Gets back X` as a wrapping flow. Amounts are different lengths so columns never
  align; "Gets back/Owes" is the only signal and is small 13pt coloured `t.good/t.bad`. Words carry the meaning (OK), but there is no icon and
  the key figure (balance) is the smallest-looking item.
- Change: two-line row: line 1 `name` (semibold, `flex:1 numberOfLines={1}`) + right-aligned balance `Body semibold tabularNums`
  with `Icon arrowIn|arrowOut 14` + word ("Gets back"/"Owes"); line 2 `Body small muted` "Paid X · Share X". `gap space.xs`, hairline between rows
  (already). Even people show `Even` with `check`. `gap: 2` (:243,245) -> `space.xs`.
- Same fix for payment rows: `{from} pays {to}` + amount (:223-226) amount lacks `tabularNums`; (:185) has it. Make all money
  `tabularNums` (also `Row` :312, `Bars` :327, ExpenseSheet, PersonalSpending). Add `flexShrink:0` to amounts, `flex:1` to labels instead of wrap.

### 10. Medium. "Your next payment" card: heading and rows mix scales (Dashboard.tsx:159-197)
- `gap: 10`/`6` raw (:161,166,182). A 3-line card (heading, "X pays you ₹ 120.00", buttons) is fine, but `Body` at 14 and `Heading 3`
  at 16 (subheading 19*.85) are nearly the same size, so the heading does not lead.
- Change: heading becomes the Home-style small label: `Body small semibold` ink2 "Your next payment"; the row "You pay Asha" +
  amount uses `Body` + `Body semibold tabularNums`; amount row `flexWrap` removed (same as finding 3). Gaps -> `space.sm`/`space.xs`.
  "Your next payment" and "Needs your attention" cards (NeedsAttention.tsx:23) share the same small-label heading so the two stacked cards read as a pair.

### 11. Medium. RepaymentSheet hierarchy is inverted (RepaymentSheet.tsx:83-88)
- Sheet title "Payment", then `Heading 2` "Asha paid Balu", then `Heading 1` amount (26pt) below, so the larger heading is under the
  smaller one; amount is a heading (no tabular, wraps) and the StatusBadge floats on its own row.
- Change: drop the inner `Heading 2` into `Body semibold`; amount = hero pattern from finding 1 (`fontSize.title`, hero weight,
  `tabularNums`, one line); date + StatusBadge on one row (`flexDirection row, gap space.sm, alignItems center`). Same shape as ExpenseSheet view
  so Expense and Payment sheets feel like siblings (ExpenseSheet currently has amount, paid-by, split, authorship stacked as 5 `Body`
  lines :264-269; fold paid-by/date/category/split into a `ListGroup` of read-only `ListRow value` rows: Paid by, Date, Category, Split).

### 12. Medium. Entry form: label styles disagree; spacing off-scale (ExpenseForm.tsx:156,163,359; ui.tsx:344)
- Field labels are `small semibold ink2` (ui.tsx:344) with no colon; "Who paid", "Or tap one" use `small 700` (:156); `Row` labels
  are `small 700` with a trailing colon ("Split:", :359) followed by a `body` value and an accent "Change" text link (:369). Three
  label looks on one sheet; links that look like text, 13pt label beside 14pt value on different baselines.
- Change: one `FieldLabel` (small, `weight.semibold`, ink2, no colon) used by Field, chip groups and Row; Row becomes label above,
  value + "Change" below in a row (`alignItems:'baseline'`), or a `ListRow` with `value` and chevron (consistent with Settings). Keep
  `testID`s. Form root `gap: 14` (:163) -> `space.md` (12) or `space.lg` (16); pick `space.lg` between fields, `space.sm` inside a group.
- Field box: `paddingHorizontal: 14`, `paddingVertical: 10` (ui.tsx:356,369) -> `space.md` and `space.sm`, `minHeight TOUCH + 4` kept.
- Amount field uses `fontSize.heading` (20 at default); good, add `tabularNums`.
- Currency assumption block (EntryCard.tsx:289-295) is a Notice + two full-width buttons + `gap: 10`: collapse to Notice with an inline row
  [Currency is correct (secondary sm)] [Change currency (quiet sm)].

### 13. Medium. Filters panel is the noisiest list of controls in the app (ExpenseList.tsx:158-241)
- A search `Field` + "Filters" outline button is always above the list once there is one expense; opening it adds 9 `Heading 3`
  labels, chip rows, and four free-text fields including two "YYYY-MM-DD" typed dates.
- Change: search `Field` with trailing filter `IconButton` (badge dot when `active`), removing the full-width button; filters open as
  a `Sheet` ("Filter expenses") with `Apply`/`Clear` footer so the list is not pushed down 600dp; label style = `FieldLabel` above. Replace typed dates with the
  existing `StepButton`/date picker pattern from ExpenseForm. Muted result count stays ("3 of 12").

### 14. Low-medium. Settings: Account stacks undifferentiated buttons; section chrome differs (SettingsSheet.tsx:408-488, 505-529)
- Hub uses `ListGroup`/`ListRow`; Account reverts to a paragraph + 4-6 equal-weight full-width buttons (Add/Sign in with email, Use on the
  web, Sign out, Recover, Delete).
- Change: Account = `ListGroup title="Sign-in"` rows (Email, Use on the web, Recover groups with a code) + separate `ListGroup`
  with Sign out (`tone danger`) and Delete account (`tone danger`, secondary confirmation already exists). Keep only "Add email sign-in" as a
  `primary` button when `needsEmail` (:436 already).
- Appearance: section labels "Theme"/"Text size" are `Body muted small` (:506,513) while the hub uses `ListGroup` caps titles; extra
  "Text size 85%" line (:528) repeats the selected chip. Change: use `ListGroup`-style caps label (small, ink3, semibold, letterSpacing 0.6)
  as a shared `SectionLabel`; delete :528 and put the percent in the chip's `accessibilityLabel` only (already :521). Sample text stays,
  and show it in a `surface2` rounded box so the preview is visibly separate. Chip label "Small (default)" wraps at 320dp: allow the
  Chip text `flexShrink:1`.
- "Delete account" `Heading 3` has an ad hoc `marginTop: space.md` (:486); it goes away with the ListGroups.

### 15. Low-medium. PersonalSpendingSheet: section labels are bold Body, amount is Heading 2 (PersonalSpendingSheet.tsx:42-53)
- "By month / By category / By group" are `Body fontWeight 700` with no header role (screen readers cannot jump); the total is `Heading 2`
  (20pt) in a card on `surface`; three stacked bar lists make a long scroll; `gap: 14` raw.
- Change: label = `Body small semibold` ink2 with `accessibilityRole="header"` (new `SectionLabel`, shared with finding 14); total amount =
  hero pattern (title size, hero weight, tabular, one line) in the card; card header row "INR" chip-like label left; collapse
  "By category" and "By group" into `Collapsible` (default open for month only) as the group Dashboard already does. `gap` -> `space.md`.

### 16. Low. Inbox card amount shares a line with the merchant (InboxScreen.tsx:87)
- `Heading 3` "₹ 450 · Swiggy" mixes the amount with text at one weight, not tabular, can wrap mid-amount. Change: amount on its own line
  (`Body semibold tabularNums`), merchant as `Body small muted`; "Needs details" stays `Heading 3`. Also `gap: 10` (:93) -> `space.sm`; the dashed
  empty box `gap: 6` (:73) -> `space.xs`. Empty state should offer the action ("Paste a transaction") as a `Button secondary`, not text.

### 17. Low. Chip text is body size inside a 48dp pill (ui.tsx:190)
- At 0.85, 14pt text in a 48dp pill looks hollow. Change: `dense` also uses `fontSize.small` semibold and vertical padding `space.xs`;
  if the visible box drops below 48, add `hitSlop` so the touch target stays 48.

## Cross-cutting spacing and token notes
- Off-scale raw spacing (58 hits of 2/6/10/14/18/20): GroupScreen.tsx:597,622;
  Dashboard.tsx:161,166,182,222,243,245,322; ExpenseList.tsx:287,302; ExpenseForm.tsx:163; ExpenseSheet.tsx:271; InboxScreen.tsx:73,93;
  PersonalSpendingSheet.tsx:42,43. Map 2->`xs`, 6->`xs` or `sm`, 10->`sm` or `md`, 14->`md`.
- Add to `ui.tsx` (all small, token-only): `FieldLabel`, `SectionLabel`, `Amount` (hero/title/body size prop, `tabularNums`, one-line fit,
  tone colour + optional icon) used by Dashboard, ExpenseList, ExpenseSheet, RepaymentSheet, PersonalSpending, Inbox. One component fixes
  findings 1, 2, 3, 9, 11, 15, 16 together.
- One filled button per screen: Group = FAB; Entry = footer Add expense; Paste = Review expense; Inbox = none per card; Settings = `needsEmail` only.

## Check at 85% and at 130%+
- Primary facts set in `Body small` (13pt at default): Dashboard.tsx:207-217 (who paid whom), HistorySheet.tsx:101 (what changed). Use `Body`;
  keep `small` for meta only. ListRow/ListGroup caps titles hold up at 13 (ink3 passes 4.5:1).
- Verify on device: 320dp hi/te (strip chips, Needs attention), `INR 12,34,567.00` in `Amount`, dark `surface2` card, OS font 130% over 85%.
## Open questions for owner
1. Should the group screen honour Home's "Hide amounts"? Spec above leaves group amounts visible.
2. Confirm FAB replaces the group bottom bar (finding 4); keep list `paddingBottom` at 96+.
