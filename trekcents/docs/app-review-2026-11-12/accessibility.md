# Accessibility audit, code-level (2026-11-12)

Standard: WCAG 2.2 AA, TalkBack/VoiceOver semantics read from code. No device or screen reader run; items marked (verify) need a device check.
Scope: src/features/**, src/components/ui.tsx, Sheet.tsx, StatusBadge.tsx, theme. Skipped: items in docs/design-review-2026-11-11/PROGRESS.md.

## What is solid (keep)
- Button, IconButton, Chip, ListRow all have role, state (selected/checked/disabled/busy) and >=48dp targets (ui.tsx:82, 135, 176, 269).
- Sheet is `accessibilityViewIsModal`, backdrop hidden from AT, Back/Close labelled (Sheet.tsx:70-89). Skeleton is a labelled progressbar. Group card reads as one sentence (GroupCard.tsx:48).
- Colour is never the only signal: StatusBadge, Side, group position use icon + words. Reduce-motion respected in usePressScale and Sheet.
- Contrast: every CONTRAST_PAIRS and NON_TEXT_PAIRS entry passes in both themes (re-computed). Off-list pairs I computed also pass: ink3/surface2 5.6 (L) 6.1 (D), good/surface2 5.55, bad/surface2 6.2, cyan/surface2 4.64 (tight), ink3/accentSoft 5.4, white knob on lineStrong 3.85.

## Findings, ranked

### 1. SERIOUS: default 85% scale silently shrinks the user's OS text size (1.4.4 Resize Text)
src/theme/preference.ts:17-19, src/theme/tokens.ts:105-120, src/theme/index.tsx:29-31.
`type` = token x app scale, and RN then multiplies by the OS font scale. A user who set OS text to 130% because they need it gets 130% x 85% = 110% without asking; one at Android's smallest (85%) gets small = 15 x 0.85 x 0.85 = 10.8sp. Settings only shows "Small (default)", never that it stacks with the OS setting.
Rendered minimums at app 85%, OS 100% (Math.round in `scaled`): small 15->13 (leading 20->17), body 17->14, input 18->15, subheading 19->16, heading 24->20, title 30->26. The 13sp `small` token carries labels, descriptions, hints, errors, badges, group card meta (ui.tsx:215, 281, 344, 375, 391; StatusBadge.tsx:52; GroupCard.tsx:45). 13 is above the 12 floor at OS 100% but below it for OS < 100%.
Fix: apply the app scale only when OS fontScale <= 1 (effective = OS >= 1.15 ? 1 : app), or make the default 1 and offer 85% as an opt-in "Compact". Floor small at 14 (`Math.max(14, Math.round(...))`) and body at 16. Show "Also follows your phone's text size" under the Text size chips.

### 2. SERIOUS: hidden amounts are read as "bullet bullet bullet bullet" (1.1.1, 1.3.1)
src/features/groups/HomeSummary.tsx:35 and GroupCard.tsx:95 (HIDDEN_AMOUNT = '••••', GroupCard.tsx:23).
GroupCard's pressable label is overridden with "Amounts hidden" (good), but HomeSummary is not pressable and its amount Text is read raw by TalkBack/VoiceOver. Also the "in 2 groups" caption stays and leaks counts (fine) but the owed/owe sides are 3 separate stops each.
Fix: on the amount Text in `Side` add `accessibilityLabel={hide ? tr("Hidden") : undefined}`; make each `Side` one `accessible` element with a label `${label}, ${hide ? tr("Hidden") : formatMoney(...)}, ${caption}`. Also set the same on GroupCard.tsx:88-96 and 103-110 (Total) for non-pressable reads.

### 3. SERIOUS: async results not announced (4.1.3 Status Messages)
- SettingsSheet.tsx:541: "Copied." / "Couldn't copy" is written into `description`, which ListRow maps to `accessibilityHint` (ui.tsx:263). Hints are not announced on change, so a TalkBack user gets no confirmation. Fix: `AccessibilityInfo.announceForAccessibility(tr("Copied"))` in copySupportInfo, and render the result in a visible live-region Text or Notice.
- ExportSheet.tsx:66: the button title flips to "Copied"; no live region. Same fix.
- Notice (ui.tsx:408) is `accessibilityLiveRegion="polite"` on a view that mounts with its text; Android usually does not announce a live region that appears with content. Fix: keep the wrapper mounted and change its text, or call announceForAccessibility from the code that sets the message. Applies to LoadError, Settings pending-upload Notice (SettingsSheet.tsx:535), JoinBanner (JoinBanner.tsx:13), UpdateBanner/TipCard appear/dismiss.
- Field `hint` (soft warning, ui.tsx:375) is neither live nor in the accessibilityHint; only `error` is exposed (ui.tsx:367). Fix: `accessibilityHint={error ? ... : hint ?? undefined}` and wrap hint in a polite live region.
- Hide/Show amounts (HomeSummary.tsx:57-62): the label swaps but no state is announced; add `AccessibilityInfo.announceForAccessibility(hide ? "Amounts shown" : "Amounts hidden")` and `accessibilityState={{ checked: hide }}` with role switch.

### 4. MODERATE: no visible focus indicator for keyboard, switch access, TalkBack-with-keyboard (2.4.7, 2.4.11)
`t.focus` is defined (tokens.ts:34, 49) but never used (grep: zero uses in src/components, src/features). Pressable styles only react to `pressed`. Fix: in Button/IconButton/Chip/ListRow/GroupCard use `onFocus/onBlur` state and a 2px `t.focus` outline (outlineColor/outlineWidth, RN 0.77+ or borderWidth swap); one shared `useFocusRing()` in ui.tsx.

### 5. MODERATE: Hindi/Telugu line heights too tight (1.4.12 Text Spacing, clipping)
tokens.ts:111-120: ratios are ~1.31 for small (13/17 at 85%), 1.41 body. Devanagari matras and Telugu vowel signs need ~1.5-1.6; many Texts also set fontSize with no lineHeight (ExpenseForm.tsx:360-361, 375, 387; JoinBanner.tsx:16; ExpenseSheet.tsx:264 uses fixed 24, ignoring the app scale). With numberOfLines={1} on group name/latest (GroupCard.tsx:68, 117) hi/te text is truncated, and the card's spoken label omits the latest expense.
Fix: per-language leading multiplier (`lang !== 'en' ? 1.2 : 1`) in `scaled`, set lineHeight everywhere a Text sets fontSize, replace the fixed 24 with `fontSize.heading`, and allow 2 lines for the card name at scale >= 1.3.

### 6. MODERATE: no cap on compounded text size (1.4.4, 1.4.10 Reflow)
No `maxFontSizeMultiplier` anywhere. App 150% x OS 200% = 3x. FAB handles OS >= 1.6 only through useWindowDimensions (HomeScreen.tsx:43-45) and ignores the app scale; at app 150% x OS 130% the label pill grows and sits over the last card (bottom padding fixed at 104, HomeScreen.tsx:193). Fix: compute `iconOnly` from `fontScale * app scale`; set `maxFontSizeMultiplier={2}` on tokens-driven Text via a shared `Text` wrapper (or Text.defaultProps once), and scale list bottom padding with leading.

### 7. MODERATE: small tap area on tip action (2.5.8; Material 48dp)
TipCard.tsx:53: "Show me how" minHeight 40 (+hitSlop 8 = 56 effective, but the visible and TalkBack focus box is 40). Fix: minHeight TOUCH. Same file: no `accessibilityHint`; label "Show me how" is context-free in a TalkBack link list; use `accessibilityLabel={tr("Show me how: {0}", [tip.help])}`.

### 8. MODERATE: JoinBanner buttons unlabeled context (2.4.6, 4.1.2)
JoinBanner.tsx:15-18: first Pressable has no label (text child only, OK) but no hint that it opens the group; the Dismiss button's label "Dismiss" does not say what. Banner is absolutely positioned over the header (top + space.sm) and can cover the Settings IconButton and Heading, with no auto-timeout info. Fix: `accessibilityHint={tr("Opens the group")}`, label `Dismiss notice`, and move into the scroll flow, or add `accessibilityViewIsModal=false` + announce on mount.

### 9. MODERATE: sheet open does not move screen-reader focus (2.4.3 Focus Order)
Sheet.tsx:76-92: on open, focus is left wherever TalkBack puts it (often the first control, the Back/Close button) instead of the title. Sheet itself has no label. Fix: `accessibilityLabel={title}` and `accessibilityRole` on the panel, and `AccessibilityInfo.setAccessibilityFocus(findNodeHandle(headingRef))` in `onShow`; return focus to the trigger on close (verify). Title Heading is `role=header` (good); footer buttons come after the scroll content in order, so the primary action is the last stop, which is acceptable.

### 10. MINOR: Field label is a separate, redundant TalkBack stop (1.3.1, 3.3.2)
ui.tsx:344: label Text with `nativeID` (not wired to the input on native) plus `accessibilityLabel` on TextInput, so the label is read twice. Fix: `importantForAccessibility="no"` + `accessibilityElementsHidden` on the label Text. Also ui.tsx:367 duplicates the error as hint while ErrorText is role=alert: remove the hint, keep the alert. Required-ness is not exposed anywhere in Field (add `(required)` to the label or `accessibilityHint`).

### 11. MINOR: Text size and Theme chips are not grouped (1.3.1)
SettingsSheet.tsx:507-529: "Theme" and "Text size" are plain muted Body, not headers/groups; chips use role=button + selected. Fix: `accessibilityRole="radiogroup"` wrapper with `accessibilityLabel` and `role="radio"` on Chip when it belongs to a group (add `role` prop), or at least make the two labels `Heading level={3}`. Label for chip is good ("Small (default), Text size 85%"); the sample line at :515 is not tied to the chips, so add `accessibilityLiveRegion="polite"` to the "Text size N%" line (:529) so the new size is spoken after a change.

### 12. MINOR: remaining small items
- HomeSummary.tsx:75: 1dp divider View in a wrapping row stands alone when the two Sides wrap at large text (decorative, hide it: `importantForAccessibility="no"`, and hide when wrapped).
- GroupCard.tsx:64: initial `allowFontScaling={false}` in a fixed 40dp box is deliberate; fine, but it is `accessible` text read before the name. Hide with `importantForAccessibility="no-hide-descendants"` (the pressable label already says the name).
- ui.tsx:260 ListRow read-only rows use `accessibilityRole="text"`; fine, but value is passed as `accessibilityValue.text`, which TalkBack on Android reads inconsistently for non-range roles (verify). Safer: fold the value into the label (`${label}, ${value}`).
- CameraCapture.tsx:21-81 hard-coded 13/15sp white text over the live camera with only a text shadow (contrast unverifiable); add a 0.5 black scrim behind the captions.
- ui.tsx:95 disabled Button uses opacity 0.55 (WCAG exempts disabled, but the busy state keeps full opacity: ok).
- Chip `selected` icon is the only non-colour cue besides border width 2; adequate.
- ExpenseForm.tsx:362 `Row` action label is built by lowercasing the label (`Change paid by`), which breaks in hi/te (grammar). Pass an explicit translated label.

## Not verified / needs a device
TalkBack: items 2, 3, 9, ListRow value reading, FAB over content at app 150% x OS 130%, hi/te clipping at 85% default. VoiceOver: `accessibilityLiveRegion` is Android-only; on iOS the Notice/ErrorText live behaviour relies on `role=alert` and mount announcements, so every item in finding 3 needs `announceForAccessibility` for parity.

## Suggested order
1 (default scale policy) -> 2 -> 3 -> 4 -> 5/6 -> 9 -> rest. Add tests: a render test that `Side` and GroupCard with hide=true expose no bullet glyphs in the accessibility tree, and a token test that `type.small >= 14` at every scale in FONT_SCALES.
