# Home redesign 2026-11-12: progress

Owner asked for a modern, easy, more realistic Home with security in mind. Three agent reviews in this folder:
`ux-architecture.md` (UX Architect), `ui-design.md` (UI Designer), `security.md` (Application Security Engineer).
Before screenshots: `before-top.png`, `before-scrolled.png`.

## Done (branch `home-redesign-2026-11-12`)
- **Summary card** "Across your groups" (`HomeSummary.tsx`): You get back / You owe side by side, per currency,
  never added across currencies, not netted. Leaves out sample, archived, removed and unlinked groups
  (`summarizePositions` in `homePosition.ts`). All settled state.
- **Hide amounts** eye toggle on the summary: per phone, off by default (`hideAmounts.ts`, AsyncStorage
  `monisplit.home.hideAmounts.v1`, listed in DATA_INVENTORY). Hides summary + card amounts and the screen-reader text.
- **Add expense** is a floating button bottom-right (thumb reach, stays while scrolling; icon-only at font scale ≥ 1.6).
  Same `capture` sheet and destination rules as before. Hidden only on the true empty state.
- **Secondary actions** are chips under "Your groups": New group, Join (a11y "Join with link or code"), My spending,
  Inbox (n) when pending. Empty state has Create + Join as buttons and the sample as a quiet link.
- **Group card**: "You get back" (small, tone colour, arrow icon) above the amount on one line (auto-shrinks); status
  line; one meta line under a divider "Total … · Bills · Yesterday"; pin icon instead of a "Pinned" text row; settled
  groups show a check + "All settled"; pressed state tints instead of fading; name clamped to one line.
- **Tip** is a compact strip (info icon, text, "Show me how", X); "Got it" and the title row removed.
- "Group list updated 6:37 PM" removed; a warning shows only when refresh failed.
- Removed groups sort last. `hasGroup` now also excludes the cloud sample.
- Options sheet: Remove from this phone and Delete sample group use the danger tone; deleting the sample needs a
  second tap.

## Not done / follow-ups
- **App-switcher privacy cover always on** (security #1, medium): `AppLockGate` shields only when app lock is on.
  Making it unconditional also sets `concealed`, which unmounts open Modals on every background, e.g. the photo
  picker during Add expense. Needs a shield that doesn't unmount sheets + a device test of the recents snapshot.
- **Needs your attention** band (payments to confirm): needs a `needsMyAction` field on `homeCards`; payments data
  location not verified (UX doc).
- Old 8-character join codes: no group preview before joining (needs a worker preview call; security #5).
- Malformed join link should say "invalid link" (security #6).
- Member avatars on cards: needs member initials on `HomeGroupCard`.
- hi/te strings for the new text were added by Claude: need native review.
- Builds from 2b58e72 installed both phones 11-12. Android Home checked visually by Claude (`after-android.png`: chips on
  one row, summary label not clipped); owner checked the iPhone layout. Still to test by hand: hide amounts, the FAB
  flow, empty state. Web Home unchanged.
