# Home redesign: UI spec (2026-11-12)

Scope: `HomeScreen.tsx`, `GroupCard.tsx`, `TipCard.tsx`. Existing tokens only (`space` 4/8/12/16/24/32, `radius`, `GUTTER`,
`type`/`leading`/`weight`, `tabularNums`, `surfaceStyle`, `useTheme` colours). Components reused: `Button`, `IconButton`,
`Chip`/`ChipRow`, `Heading`, `Body`, `Card`, `Skeleton`, `Notice`, `StatusBadge`. Prior decisions kept: ".00" decimals,
"Group" naming, UPI local. No new colours; no new dependencies.

## 1. Principles
1. One screen = one answer: "Where do I stand, and what do I add?" Everything else is demoted.
2. One filled button on the whole screen (the primary action). Everything else is text, chip or icon.
3. Money is read first, labels second. Colour is never the only signal (sign word + icon + position of text).
4. Above the fold at default font size: header, summary, first two group cards.

## 2. Layout (top to bottom)
`ScrollView` padding `GUTTER`, `gap: space.lg` between sections, `gap: space.sm` inside sections.
Bottom padding = `insets.bottom + 96` so the last card clears the FAB.

```
+--------------------------------------------+
| [logo] MoniSplit              [gear 48]    |  header, 48dp row
|                                            |
| +----------------------------------------+ |
| | Across all groups                      | |  summary card (surface2, radius.lg)
| | You get back   ₹ 707.76    [v] small   | |  hero line, one line
| | You owe ₹ 120.00 in 1 group            | |  secondary line (only if both exist)
| +----------------------------------------+ |
| (i) Tip: Scan a UPI screenshot…   [Show][x]|  tip strip, 1-2 lines
|                                            |
| Your groups   (3)        [+ New] [Join] [Spending] chips
|                                            |
| +----------------------------------------+ |
| | (G) Goa trip            (a)(b)(c)  [⋮] | |  group card
| |      4 people · USD                    | |
| |  ↑ You get back                        | |
| |  USD 707.76                            | |  one line, 24/title-ish
| |  3 people owe you                      | |
| |  ─────────────────────────────────    | |
| |  Total USD 975.64 · Bills · Yesterday  | |  one meta line
| +----------------------------------------+ |
| +----------------------------------------+ |
| | (F) Flat 4B      ✓ All settled     [⋮] | |  settled card is short
| |     3 people · INR · Total ₹ 4,210.00  | |
| +----------------------------------------+ |
|                                            |
|                        [ + Add expense ]   |  extended FAB, bottom-right
+--------------------------------------------+
```

## 3. Header
- Row: `BrandMark size={36}`, `Heading level={1}` (wordmark), `IconButton settings` (already 48dp). No change except
  `paddingTop: insets.top + space.sm` (was 16): saves 8dp.
- "Group list updated 6:37 PM" is removed from the normal state. Show a freshness line ONLY on failure
  (`feed.failed`): a `Notice tone="warn"`-style one-liner "Could not refresh · showing saved groups" with the existing
  testID `home-feed-freshness`. "Checking for group updates…" is dropped; the Skeleton state (below) covers first load. Pull-to-refresh (`RefreshControl`) shows the spinner; the time is not displayed anywhere.

## 4. Summary header (new, replaces the 3-button block as the visual anchor)
Purpose: the one number people open the app for. Shown when `hasGroup` and at least one card has a position; otherwise hidden
(empty state takes over). Multi-currency: sum only per currency, so show the **largest-magnitude currency** line plus
"+ N more currencies" as a quiet `Body small muted`; never add across currencies.
- Container: `surfaceStyle(t)` with `backgroundColor: t.surface2`, `radius.lg`, padding `space.lg`, `gap: space.xs`.
- Eyebrow: `Body small muted`, weight `semibold`: "Across all groups".
- Hero line (one row, `flexWrap: 'wrap'` so it breaks only under large font scale, `numberOfLines` not capped):
  - Label `type.body`/`weight.semibold`, colour by tone: "You get back" `t.good`, "You owe" `t.bad`, "All settled" `t.ink`.
  - Amount `type.title` (30) / `weight.hero` / `tabularNums` / `letterSpacing -0.5`, colour `t.ink` (amount in ink, tone
    carried by label + icon, which keeps 4.5:1 on surface2 in both themes and avoids colour-only meaning).
  - Leading icon (18dp, tone colour): `plus`-style up arrow for get back, down arrow for owe, check for settled
    (use existing `Icon` names; if no arrows exist add `arrowUp`/`arrowDown`/`check` to `Icon`).
- Secondary line when both exist: `Body small muted`: "You owe ₹120.00 in 1 group".
- Not a button; not pressable (avoids a fourth interaction style). `accessibilityRole="summary"`, label reads the full sentence.

## 5. Primary vs secondary actions: pick an extended FAB
Decision: **one extended FAB "Add expense" (bottom-right), plus a row of three quiet chips under the "Your groups" heading.**
Why:
- One-handed use: the FAB sits in the thumb arc (bottom-right, 16dp from edges, above `insets.bottom`); the current filled
  button is at the top, the hardest reach on a tall phone.
- It stays visible while scrolling a long group list, so the most frequent action costs one tap at any scroll depth.
- Frees ~120dp at the top (no button stack) and ends the "form of buttons" feel.
- Left-handed users: not mirrored (platform norm); the chips and cards are full width and reachable.

FAB spec (new local component `HomeFab` in `HomeScreen.tsx`, built on `Pressable` + `usePressScale`, not a new ui primitive):
- Position `absolute`, `right: GUTTER`, `bottom: insets.bottom + space.lg`. Height 56, min width 56, `borderRadius: 28`,
  paddingHorizontal `space.xl` (24) with icon+label (`plus` 24dp + gap `space.sm` + `type.body` `weight.semibold`).
- Colours: `t.accent` fill, `t.accentInk` text/icon (existing 4.5:1 pair). Elevation: `shadow` as in existing cards
  (elevation 4 Android, shadowOpacity .2 iOS); dark theme adds 1dp `t.line` border instead of shadow.
- Pressed: scale .97 (usePressScale) + fill darkened by `opacity: .9`. Focus-visible/keyboard: 2dp `t.focus` ring offset 2.
- Disabled never; with no group the FAB is hidden and the empty state's "Create your first group" is the primary
  (keeps the review rule: no Add expense without a group).
- Large font: label scales; at font scale >= 1.6 collapse to icon-only 56x56 circle with `accessibilityLabel="Add expense"`
  (label text is dropped, not truncated). Hindi/Telugu: "खर्च जोड़ें" / "ఖర్చు జోడించండి" fit extended at 1.0-1.3x.
- `accessibilityRole="button"`, `testID="capture"` (unchanged, so existing tests keep working).
- Inbox: when `pending > 0` it is a chip "Inbox 2" in the chip row (below), count in the label, not a second filled button.

Secondary action row (sits under the "Your groups" heading, `ChipRow`, wraps, chips are >= 48dp tall hit area):
`[+ New group]  [Join]  [My spending]  [Inbox 2]` (Inbox only when pending). Existing `Chip` unselected style (border
`t.lineStrong`, text `t.ink`); `Chip` already meets 48dp. "Join with code" is shortened to "Join" with
`accessibilityLabel="Join with link or code"` (UX review item 12). Hindi/Telugu: chips wrap to a second row rather than truncate.
Order by frequency: New group, Join, My spending, Inbox. Pressed: existing Chip pressed state.

## 6. Group card (`GroupCard.tsx`)
Container unchanged (`surfaceStyle`, row with trailing options `IconButton` 48dp). Padding `space.lg`, gap `space.sm`.
Pressed state: bg `t.surface2` (not opacity .85, which dims text below contrast); 100ms.

Row 1, identity: avatar tile 40x40 `radius.md`, `t.accentSoft` bg, initial `t.accent` bold (existing, 36 -> 40);
name `type.subheading`/`weight.bold`, `numberOfLines={1}` with `flex:1` (the full name is in the a11y label);
pinned shown as a 14dp pin icon after the name (not a text row: saves a full line). Options button on the right.
Row 2: `Body small muted`: "4 people · USD" (currency code stays; people count is the plural helper).
Optional member avatars: overlapping 24dp circles (max 3 + "+N"), `t.surface2` bg, `t.ink` initial, 2dp `t.surface` ring,
right-aligned on row 1 before the options button. Needs member initials on `HomeGroupCard` (today only `peopleCount`);
if not added, omit avatars rather than fake them. Hidden at font scale >= 1.4.

Row 3, position (hero, one line):
- Layout: leading tone icon 20dp + label + amount, single row, `alignItems: 'baseline'`.
- Label ("You get back" / "You owe") `type.small`/`weight.semibold`, tone colour (`t.good` / `t.bad`).
- Amount: `type.title` (30)/`weight.hero`, `tabularNums`, `adjustsFontSizeToFit`,
  `minimumFontScale 0.7`, `numberOfLines={1}`. Label sits ABOVE the amount (two short lines, never wraps):
  `You get back` (small, tone) / `USD 707.76` (title, ink). This fixes the current two-line wrap of
  "You get back USD 707.76" and keeps ink 4.5:1 on surface.
- Currency formatting: keep `formatMoney` output with ".00" (owner decision). Code/symbol first, thin spacing as
  `formatMoney` gives; Indian grouping (12,34,567.00) for INR via locale. No change to the formatter.
- Status line under the amount: `Body small muted` "3 people owe you" (existing `pos.status`).
- Settled: no hero number. One row: check icon 20dp `t.good` + "All settled" `type.body`/`semibold`/`t.ink`; the card
  collapses to ~72dp (identity row + this row on the same line right side). Calm, quiet, scannable.
Row 4, meta (one line, muted, `type.small`, `numberOfLines={1}`, separated by a hairline `t.line` above):
"Total USD 975.64 · Bills · Yesterday". Total is no longer a separate row; "Latest:" prefix dropped (the description is
self-evident next to a day label). With no expenses: "No expenses yet".
Row 5 (conditional): `StatusBadge` (pending/attention) or revoked row, unchanged.

Colour and non-colour cues (WCAG 1.4.1):
| State | Colour | Icon | Words | Position |
|---|---|---|---|---|
| Owed to you | `t.good` label | arrow up | "You get back" | above amount |
| You owe | `t.bad` label | arrow down | "You owe" | above amount |
| Settled | `t.ink` | check | "All settled" | inline |
Amounts stay `t.ink`; good/bad pairs already pass 4.5:1 on `surface` and `surface2` in `tests/ui/theme.test.ts`.

A11y label (existing structure kept): "{name}, {n} people, total {X}, {headline}, {status}".

## 7. Tip strip (`TipCard.tsx`)
Replace the full `Card` with a one-row strip: `t.accentSoft` bg, `radius.md`, padding `space.md`, `minHeight: 48`.
- Left: bulb/info icon 20dp `t.accent`. Middle: `Body small` (`type.small`), `numberOfLines={2}`, tip text only; "Tip of the day"
  title is removed (the icon says it; `accessibilityLabel` keeps "Tip of the day: ...").
- Right: text button "Show me" (`type.small`/`semibold`, `t.accent`, 48dp tall hit area) then `IconButton close` (48dp).
  "Got it" is dropped: the X is the dismiss. Hindi/Telugu: "Show me how" translations may be long; allow the action
  to drop to a second line under the text (`flexWrap: 'wrap'`), the X stays top-right.
- Height ~56dp one line, ~72dp two lines (was ~190dp). Placed under the summary card, never above it.
- Precedence unchanged (waits for What's new / coach hint / UpdateBanner; at most one strip at a time).
- Pressed: strip bg `t.surface2`. Dismiss: 150ms fade/collapse (`motion.ts`), skipped when reduce-motion is on.

## 8. Type and spacing scale (Home)
| Role | Token |
|---|---|
| Wordmark | `Heading level 1` |
| Summary amount, card amount | `type.title` 30 / `weight.hero` |
| Section heading "Your groups" | `Heading level 2`; count `Body small muted` same row |
| Card name | `type.subheading` 19 bold |
| Labels / meta / chips | `type.small` 15 (semibold for labels) |
Spacing: sections `space.lg` (16); intra-card `space.sm` (8); chip gap `space.sm`; card-to-card `space.md` (12);
screen gutter `GUTTER`. Remove ad-hoc `gap: 6` and `paddingTop: 16`. Touch targets: FAB 56, chips/IconButtons 48,
cards fully pressable (min 72).
Font scaling: hero amounts use `adjustsFontSizeToFit` with `minimumFontScale 0.7`; every other text wraps (no truncation of
labels). At scale >= 1.6 the FAB goes icon-only, avatars hide, chip row stacks. Never use `allowFontScaling={false}` except the
avatar initial (existing).

## 9. States
- Loading: replace `Skeleton` with three card-shaped skeletons (same 72-120dp heights, `t.surface2` blocks: 40dp circle, 60% and
  35% bars); summary placeholder 88dp. No text. Existing `Skeleton testID="groups-loading"` stays on the wrapper.
- Empty (no group): no summary, no FAB, no chips except "Join". One dashed card (existing) with
  `Heading 2` "Start with a group", the promise line, and the single filled `Button` "Create your first group";
  "Try with a sample group" as `tone="quiet"` below. Tip strip hidden (already `when={hasGroup}`).
- Error: `LoadError` unchanged, above where cards would be; summary hidden.
- Offline / refresh failed: one warn line (section 3); cards show saved data.
- Archived: `tone="quiet"` toggle stays; archived cards render with `opacity .7` on identity row only (amounts stay full).
- Search: field stays hidden until the existing `searchable` threshold; sits under the chip row.

## 10. Dark theme
All fills from `useTheme`: summary `t.surface2`, strip `t.accentSoft`, FAB `t.accent`/`t.accentInk`, card pressed `t.surface2`.
No hex literals. Check new pairs in `CONTRAST_PAIRS`: `good/surface2`, `bad/surface2`, `accent/accentSoft`, `accentInk/accent`
(add any missing to `tests/ui/theme.test.ts`).

## 11. Implementation notes and risks
- Files: `HomeScreen.tsx` (summary, chips, FAB, freshness removal), `GroupCard.tsx` (rows 1-4), `TipCard.tsx` (strip),
  `homePosition.ts` unchanged. Summary needs a small pure helper `summarizePositions(cards)` (per-currency, excludes revoked,
  sample and archived groups) with a unit test.
- Keep testIDs: `capture`, `new-group`, `join-group`, `my-spending`, `home-inbox`, `group-card-*`, `group-position-*`,
  `group-total-*`, `tip-card`, `tip-close`, `tip-help`; `tip-dismiss` is removed (update tests).
- i18n: new strings: "Across all groups", "Join" (short), "You owe {0} in {1} groups", "Show me". Hindi/Telugu need native review;
  the layouts above wrap instead of truncating.
- Open: member avatars need data (`HomeGroupCard.memberInitials`); arrow/check/bulb icons may need adding to `Icon`.
- The FAB may overlap the Android gesture/keyboard area on small phones; hidden when keyboard is open (search field).
