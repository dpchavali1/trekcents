# MoniSplit design-system integrity review (read-only)

Baseline: the native token system is strong. Hard-coded hex outside theme/brand: ~25 hits, nearly all intentional (camera overlay, QR, printable HTML, scrim). Only 5 raw `fontSize:` numbers in all of src. Spacing is mostly tokenised. The findings below are the real gaps, not noise.

## High

1. Control borders and the off-state toggle fail 3:1 non-text contrast on native, while web already fixed this.
   - Native Field border `t.line`: src/components/ui.tsx:350. Chip border: ui.tsx:178. Toggle off track `t.line`: ui.tsx:283, with a white knob on it. Expense-form icon button: ExpenseForm.tsx:379. Multi-share checkbox box: MultiShareList.tsx:48.
   - `line` is #D3DBF0 on white (~1.4:1) and #2C376B on #121A3A in dark (~1.4:1). Web defines `--line-strong` (#7480B0, comment cites WCAG 1.4.11) at web/src/theme/cssVars.ts:15 and uses it for inputs, buttons and chips (web/src/styles.css:41,51,70). Native never got it.
   - Why it matters: for users with low vision or in sun, input boxes and the off-state switch nearly vanish. A white knob on a pale track makes on/off ambiguous.
   - Fix: move `lineStrong` into the `Palette` in src/theme/tokens.ts (add it to CONTRAST_PAIRS at 3:1) and have web consume it from there. Use it for Field, Chip (unselected), Toggle off-track and checkbox borders. Keep `line` for dividers and cards.

2. Web text inputs are 15.36px, which triggers iOS Safari focus-zoom, and the web type scale is unmoored from native tokens.
   - web/src/styles.css:51 sets `input, select { font-size: .96rem }`. Native input is 18 (tokens.ts `type.input`).
   - Why it matters: iPhone users on the web app (guest or receipt links, India-focused) get the page jumping and zooming on every field tap. Amount fields are the key path.
   - Fix: set input/select/textarea to `font-size: max(16px, 1rem)`; ideally 1.125rem to match native.

## Medium

3. Web has no type scale. About 12 distinct rem sizes are hand-written in styles.css (1.16, .9, .85, .92, .82, .8, 1, 1.5, 1.1, 1.15, 1.05, 2rem...). Only `--text-xs` and `--text-sm` exist (cssVars.ts:24), and `type`/`leading` are not shared even though space/radius/palette are.
   - Why it matters: .9/.92/.94/.96rem near-duplicates (styles.css:39 `.btn` .94rem, :51 .96rem) cause visible inconsistencies between buttons, fields and body. Native has an 8-step scale.
   - Fix: emit `--text-*` vars from `type` in tokensCss and replace the ad-hoc values. Collapse .8 to .96rem into 3 to 4 steps.

4. Off-scale radius `12` is hard-coded in 10 or more places while the scale is sm10 / md14.
   - BatchItemCard.tsx:28, MultiShareList.tsx:45, JoinBanner.tsx:14, ShareInboxGate.tsx:116, ShareImportScreen.tsx:969, ExpenseList.tsx:283, ExpenseForm.tsx:379, ExpenseSheet.tsx:312.
   - Why it matters: the same icon button and Field (RADIUS=14, ExpenseForm.tsx:379 sits beside Fields) differ by 2dp. This is the share-import flow, which is the most visible new surface.
   - Fix: replace with `radius.md` (or `radius.sm`); add a lint or grep test for `borderRadius: \d+`. 19 raw `borderRadius: N` hits in total.

5. Off-scale spacing literals: ~51 uses of 5, 6, 10, 14, 18 or 20 for gap/padding/margin, against tokens xs4/sm8/md12/lg16/xl24.
   - Examples: Chip gap 6 and paddingHorizontal 16 (ui.tsx:171,181); Button paddingHorizontal 18 and paddingVertical 10 (ui.tsx:91-92); HomeScreen.tsx:158,163 gap 10; StatusBadge.tsx:41 gap 6 / padding 10x4; JoinBanner padding 12.
   - 61 uses of `gap: 8` and 14 of `gap: 12` are literals instead of `space.*`.
   - Why it matters: no single source for rhythm; a density change means editing 100+ sites.
   - Fix: add `space.xxs=2`, `space.xs2=6` (or snap to 4/8) and replace literals; swap the 18/10 in Button for lg/sm.

6. Touch-target inconsistency: three different minimums.
   - TOUCH=48 for Button/IconButton/Chip, but JoinBanner.tsx:15,18 and ShareInboxGate.tsx:117 use 44. Only 3 hitSlop uses in the app.
   - Fixed 24x24 checkbox and 26x26 step badge are visuals only, which is fine when the row is the target (MultiShareList row is minHeight 56, OK).
   - Why it matters: the banner Dismiss and Open actions are the primary tap targets in the join and share-import entry flow; 44 is at the floor and below the app's own 48 rule.
   - Fix: use `TOUCH` everywhere; delete the literal 44s.

7. Home group card has two competing 30px/800 numbers.
   - GroupCard.tsx:62 (your position headline) and :72 (Total) both use `type.title` + `weight.hero`.
   - Why it matters: the card's key number (what you owe or are owed) has to out-rank group total; at equal size and weight a scanning user cannot tell which is theirs. Group name at 19px bold sits below both, inverting the usual hierarchy.
   - Fix: keep the headline at `title`; demote Total to `subheading` (19) with `ink2`.

## Low

8. Bare literals for colours that should be tokens: the Toggle knob `#FFFFFF` + `#000` shadow (ui.tsx:284); pressed overlay `rgba(0,0,0,0.14)` (ui.tsx:102); the sheet scrim `rgba(8,12,40,0.55)` (Sheet.tsx:65); the checkmark glyph `'✓'` in MultiShareList.tsx:50 (a text glyph where `Icon name="check"` already exists and Chip uses it). Fix: add `scrim`/`onAccentKnob` tokens and use Icon for the check.

9. Disabled Button uses `opacity: .55` over a filled accent (ui.tsx:~108): white text on blended blue drops well below 4.5:1 and the button reads as "loading" rather than unavailable. Fix: dedicated disabled tokens (surface2 bg, ink3 text) instead of blanket opacity.

10. Photo/Expense detail one-off `fontSize: 24, fontWeight: '800'` (ExpenseSheet.tsx:263) ignores `type.heading` and `weight.hero`; and CameraCapture.tsx:20,29,69,80 uses 13/15 raw sizes (13 is off the scale; small=15). Fix: use tokens; camera overlay exemptions acceptable for colour only.

11. GroupCard avatar initial is `allowFontScaling={false}` (GroupCard.tsx:50) inside a fixed 36dp circle while the app has a user font-scale setting. Acceptable for the circle, but verify Hindi/Telugu glyphs (taller) do not clip at 36dp; use a 40dp circle.

12. Web brand mark / avatar / badge sizes are px literals (26, 34, 38, 39, 40 in styles.css:26,93,112,161) rather than a size token; step badges are 34/38/28 on different screens. Fix: one `--badge-md` token.

Not flagged (checked, fine): dark palette is complete and contrast-tested via CONTRAST_PAIRS; reduce-motion respected on both platforms (motion.ts:10, styles.css:244); Button/IconButton/Chip/Field minimum 48; semantic colours always paired with bg tokens.
