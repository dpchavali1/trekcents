# Premium UI/UX audit (2026-10-09)

Code-based audit: no screenshots, because `react-native-web` is not installed. No motion, haptics, custom fonts, gradients or icon library are in the app today; `react-native-svg` is the only visual dependency.

## Biggest weaknesses
- **Unicode glyphs as chrome:** ⚙ ⋯ ▲▼ ‹ ✓ ⚠ ↑↻ (`HomeScreen.tsx:85`, `GroupCard.tsx:60`, `Collapsible.tsx:38`, `GroupScreen.tsx:132`, `ui.tsx:111,216`, `StatusBadge.tsx:9-12`). They render differently per OS, and are the single biggest "cheap" tell.
- **Flat hierarchy:** type is size-only (`tokens.ts:92-100`), with weight 700/800 everywhere and no line heights or tabular numbers. Money is plain 17px bold; the group total (`GroupCard.tsx:42`) is not a hero.
- **Wireframe surfaces:** 1px borders and no elevation. Radii are inconsistent (12/14/16/20). There are no spacing tokens: only `GUTTER=16` and `RADIUS=14`.
- **Clutter:**
  - 5 stacked buttons in the group header (`GroupScreen.tsx:136-153`).
  - A "Synced" badge on every card.
  - The language picker on Home and on every group screen.
  - On Home, the groups list sits below a tagline, a notice, the chips and the buttons.
- **Sheets:** a stock Modal with a "Close" text button, no grabber, and a `bg` background (`Sheet.tsx`).
- **App icon and splash:** the icon is a generic rainbow ₹ donut on navy, clashing with the paper and orange palette. The splash is not wired in `app.json`.

## First PR (zero new dependencies, low risk)
1. Tokens:
   - a `space` scale (4/8/12/16/24/32) and a unified `radius` set (10/14/20/pill);
   - warm `shadow(1-3)`;
   - type additions: `display` 40, `hero` 34, line heights, letter-spacing, `tabular-nums` on money, and a 600/500 weight split;
   - keep `CONTRAST_PAIRS` green.
2. `Icon.tsx` on `react-native-svg` (about 15 paths). Replace the glyphs, keeping text labels and `accessibilityLabel`.
3. Card, GroupCard, Collapsible and expense rows: shadowed surfaces instead of borders (a hairline border only in dark mode). The group card gets a hero total. Show `StatusBadge` only when not synced.
4. Buttons:
   - press-scale 0.98 with a darker fill;
   - a tinted borderless secondary;
   - a `size` prop;
   - drop the "+" text prefixes.
5. Home: groups first, a compact New/Join row, the language picker moved into Settings. Group header: Invite and People stay visible; the rest go into a "More" sheet.
6. Sheet: grabber, icon close button, `surface` background with radius 24, stronger scrim.
7. Core `Animated`/`LayoutAnimation`: press-scale, and Collapsible expand. Respect reduce-motion.

## Later (needs a dev-build rebuild or design assets)
- **Avatars:** initials on `chart` tints, used in people, settle, rows and paid-by.
- **Dashboard:** "Who pays whom" becomes the hero, shown as avatar → avatar with an amount pill. Balances become a diverging bar. Total spent becomes a 40px display number.
- **Expense rows:** a category icon circle, a "Maya paid · Today" line, a large right-aligned amount, day section headers, and hairline dividers inside one card.
- **Empty states:** an SVG illustration, a headline and one CTA.
- **Amount field:** display size, with a currency chip and a focus ring. Field borders need at least 3:1 non-text contrast; `line` on `bg` is about 1.4:1 today.
- **Group screen order:** total, then settle-up, then expenses, then a floating "Add expense" button that opens a sheet. The inline form moves out.
- **`expo-haptics`:** on save, chip select, settled, and errors.
- **`expo-font`:** one display face for headings and numbers. Keep body text on the system font for hi-IN and te-IN.
- **`expo-linear-gradient`:** optional, for the header hero only.
- **Onboarding:** 3 skippable screens, with a seen flag in AsyncStorage.
- **New app icon and splash:** the `expo-splash-screen` plugin, background = `bg`, a dark variant, and the adaptive icon background changed to the new brand colour.
- Accent: `#C2570A` is brighter but about 4.3:1 with white, so check it or darken it slightly.

Keep the 48dp touch targets and the existing `testID`s. Run `npx expo lint` and `npx tsc --noEmit` before shipping.
