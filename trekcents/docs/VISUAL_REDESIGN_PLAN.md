# MoniSplit visual redesign and execution plan

Prepared 10 October 2026. Status: implementation in progress.

## 1. Product direction

Make MoniSplit a calm, clear shared-expense app that answers three questions quickly: **What is happening in my group? What do I owe? How do I add an expense?**

Use a mobile-first redesign, followed by a matching responsive web experience. Keep the warm paper, burnt-orange, and muted-violet identity, but improve hierarchy, information density, and task flow. Use “MoniSplit,” the current in-app name, as the working brand; the repository is named TrekCents. Confirm public naming before producing store assets.

This plan is based on source inspection, not a rendered-device audit or user research. Layout and usability findings below are hypotheses to validate in phase 0. The older `UI_PREMIUM_AUDIT.md` predates several improvements already present in the code.

## 2. Current implementation and opportunities

| Evidence in the current code | Design implication | Proposed change |
| --- | --- | --- |
| `src/theme/tokens.ts` already supplies light/dark palettes, spacing, radii, type, shadows, and contrast pairs. Shared controls provide 48 dp targets. | A useful foundation exists. | Extend the current system and remove local exceptions. |
| `GroupScreen.tsx` renders `EntryCard` before `Dashboard`. | Returning users encounter a full entry form before their balances. | Put group context and balances first; open expense creation from a persistent labeled action. |
| `Dashboard.tsx` places All expenses in a collapsed section after settlement, people, and charts. | Reviewing recent expenses requires substantial navigation. | Show recent expenses directly below the balance/settlement summary; move analysis below them. |
| Home cards make total group spending the largest number. `HomeGroupCard` has no personal-balance field. | A group total does not answer what the current user owes. | Keep a clearly labeled group total in the first release. Add personal balances only after an identity-aware read model is available. |
| `ExpenseForm.tsx` shows payer chips and multiple editable sections; `EntryCard` owns draft IDs, receipt state, and saving. | Visual simplification can accidentally break drafts or retry safety. | Refactor presentation around the existing draft lifecycle before moving it into a composer. |
| `Sheet.tsx` has a visual grabber but no drag gesture; its Modal always requests slide animation. | Affordance and reduced-motion behavior need review. | Remove the grabber unless dragging is supported; make transitions respect motion preferences. |
| `ConfirmSheet` always uses a danger button, including recording a repayment. | Routine confirmations look destructive. | Introduce an explicit confirmation tone; use primary for recording and danger for deletion. |
| Web imports mobile tokens through `web/src/theme/cssVars.ts`, but many CSS dimensions remain literal values. | Brand sharing exists; component rhythm can still drift. | Consume shared scales consistently while retaining platform-specific layouts. |

## 3. Scope and boundaries

**First release:** shared design foundations, Home, Group, expense creation/editing, settlement, standard sheets and feedback states, followed by web alignment. Include English, Hindi, Telugu, light/dark themes, offline/pending/error states, viewer/revoked access, and the read-only sample.

**Later:** store artwork, custom typography, optional haptics, richer analytics, and personal balances on Home. These should follow evidence from the core journeys.

Keep existing money calculations, allocation rules, exchange-rate handling, membership permissions, local persistence, receipt processing, account recovery, and sync semantics. A visual redesign must not silently introduce payment processing, currency conversion across unrelated groups, new onboarding requirements, or backend schema changes.

## 4. Information architecture and screen specifications

Keep the existing Home → Group navigation and supporting sheets. There are not enough top-level destinations to justify a new bottom tab bar.

### Home: find or create a group

Order: brand/settings header → Your groups heading and New group action → active group cards → Join with code → archived groups disclosure.

- Each card: group name, people and currency, explicitly labeled group total, latest activity, options. Use a compact initial/icon marker for recognition.
- Use accent color for the primary action; reserve status colors for meaningful states.
- Show pending or attention indicators only when actionable; retain visible local-only and revoked explanations.
- Empty state: one sentence explaining group expenses, Create group as primary, Join as secondary, sample trip as a quiet option.
- Provide distinct loading, empty, and read-failure states. Never display an empty state before the first read completes.
- Do not show a single total across groups with different currencies.

### Group: understand first, then act

Order: back/name/more header → people/currency and necessary sync notice → balance summary → compact settlement preview → recent expenses → secondary analysis.

- Keep People and Invite discoverable with quieter controls; place Activity, export, categories, and management in clearly labeled secondary actions.
- When the user's participant identity is known, show “You owe,” “You get back,” or “You're settled up.” Show group total as supporting information.
- When identity is unknown or data is incomplete, show group total and the existing identity-selection prompt. Never infer a zero personal balance.
- Show a short settlement preview with a View all action so large groups cannot push expenses far below the initial content.
- Show expenses without requiring an accordion expansion. Use date sections, description, payer/category metadata, and an aligned amount. Keep receipt and retry controls visible with flexible row height.
- Provide a persistent bottom “Add expense” action for editors, with safe-area clearance and list padding. Hide mutation actions for viewers, revoked access, and the read-only sample.
- Place category/day analysis behind “Spending details.” Keep existing late-joiner explanations and actions reachable.

### Expense composer: quick entry with visible defaults

Use a large sheet or full-height modal presentation on compact screens, sized after keyboard and large-text testing. Retain the existing route model.

1. Large amount field and explicit currency selector.
2. Description, with a limited set of recent suggestions.
3. Clearly visible “Paid by” and “Split between” summary rows with edit actions.
4. Visible date/category summaries and receipt attachment action; expand advanced currency/rate controls only when relevant.
5. Save action pinned above the safe area, remaining reachable with the keyboard open.

Reuse current defaults and validation. Never silently choose a payer where the existing form requires a choice. Preserve foreign-currency/rate details, pre-join validation, category overrides, receipts, and first-invalid-field focus.

Keep draft state above conditional presentation mounting. Closing a dirty draft asks whether to continue or discard; opening a picker and returning preserves every field. Prevent closing during an unresolved save, or explicitly define how its result returns to the parent. Rotate operation/expense IDs only at the existing successful-save boundary. Preserve local-save versus cloud-sync messaging and a fast “Add another” path.

### Settlement: clear direction and honest confirmation

- Each row reads “Maya pays Ravi” with the amount, currency, and text labels; avatars only supplement the names.
- Use “Record payment” for the action. Confirm that the payment already happened, then preserve the existing undo/delete behavior.
- Explain that MoniSplit records payments and does not transfer money.
- Use a neutral settled state rather than an error-like zero. Announce successful changes accessibly.

### Settings, people, and supporting flows

Settings is a first-class redesign workstream. Follow [Settings experience and execution specification](SETTINGS_EXPERIENCE_PLAN.md) for the complete information architecture, defaults, storage scope, dependencies, and acceptance criteria. Use a Settings hub with focused detail views rather than one long sheet. This is an intentional extension of the original supporting-sheet approach; keep Home → Group as the main navigation and use Expo Router for the Settings hierarchy.

Keep dangerous actions separated and precisely named. Preserve differences between archiving, removing a local copy, leaving/access removal, and deletion. Apply the same spacing, fields, action hierarchy, and feedback patterns to Create/Join, People/Invite, recovery, history, export, and receipt sheets.

### Web adaptation

Match terminology, semantic color, money formatting, action hierarchy, and states. On wider screens, use an overview column alongside the expense list; on narrow screens, use the mobile content order. Keep keyboard-accessible dialogs, focus restoration, direct links, and browser navigation. Replace rigid expense-row assumptions with measured or adaptive heights so receipt errors, translations, and text zoom fit.

## 5. Visual system specification

| Element | Proposed rule |
| --- | --- |
| Color | Retain existing paper `#FAF6EF`, ink `#1F1A14`, orange `#A84B00`, violet `#5B4B9A` as initial light-mode anchors. Use the existing dark palette as the starting point. Validate all actual pairings. |
| Semantic tokens | Add explicit input border, selected surface, pressed surface, disabled, and balance roles where needed. Decorative dividers and essential control outlines must not share an inadequately contrasting token. |
| Type | System font for all supported scripts initially. Existing 30/24/19 heading scale, 17 body, 15 supporting text; 34–40 for selected key amounts only. Use tabular figures and currency-aware formatting. |
| Spacing | Existing 4/8/12/16/24/32 scale; 16 minimum mobile page gutter, 24 between major sections. Avoid arbitrary per-screen offsets. |
| Shape | 14 controls, 20 cards, 24 sheet corners; pills only for chips/status. Use fewer nested cards and lighter elevation. |
| Icons and avatars | Existing SVG icon system; no Unicode glyphs as interactive chrome. Initial avatars with stable participant-based colors and text alternatives. |
| Motion | Short, purposeful press/transition feedback; reduced motion removes nonessential movement. No celebratory animation blocking entry or repayment. |
| Accessibility | Preserve at least 48 dp app targets; verify text contrast, essential control boundaries, focus visibility, screen-reader reading order, and OS text scaling. Status requires words/icons in addition to color. |

Avoid fixed-height money/text containers. Long names, large values, and Hindi/Telugu strings may wrap. Do not solve overflow by shrinking important amounts below readable text sizes.

## 6. Architecture and component plan

Keep `src/theme/tokens.ts` as the source of shared visual values and `web/src/theme/cssVars.ts` as the CSS bridge. Keep React Native and DOM implementations separate; share definitions and behavior contracts rather than forcing universal view components.

Proposed reusable presentation components: `MoneyText`, `Avatar`, `BalanceSummary`, `SettlementRow`, `ExpenseRow`, `EmptyState`, and `ScreenHeader`. Extend existing Button, Field, Notice, and Sheet rather than building a competing UI kit.

Extract the expense draft lifecycle from `EntryCard` into a controller/hook with the existing validation and mutation functions. The sheet composes this controller with `ExpenseForm`; editing continues to use the established edit semantics. Document state transitions: pristine → dirty → validating → saving → locally saved or retryable error. A visual component never generates its own accounting values or operation IDs.

Derive personal balances from the existing dashboard model and claimed participant mapping. Home personal balances require extending the read model deliberately; do not add per-card full-history reads without measuring their cost. Scope cached/draft state by group and account, and clear it according to existing sign-out/reset behavior.

## 7. Execution backlog

Estimates are planning ranges for one engineer with design review available, not delivery commitments. Re-estimate after phase 0. Follow the ordered dependencies; each PR must leave the app usable.

| Phase / PR | Deliverables and principal files | Estimate | Exit gate |
| --- | --- | --- | --- |
| 0 — Baseline and prototype | Capture current iOS/Android/web journeys; map loading/error/permission states; create annotated Home, Group, Expense, and Settlement mockups in light/dark. Record baseline usability and performance. | 2–3 days | Inspectable prototype covers normal and exception states; top three tasks tested with 3–5 representative users where available. |
| 1 — Foundations | Extend tokens, `ui.tsx`, `Sheet.tsx`, `Icon.tsx`; introduce money/avatar/feedback primitives; consume shared CSS scales. Fix confirmation tone and misleading sheet affordance. | 2–3 days | Components work at narrow widths and large text in all locales; contrast tests include new semantic pairs. |
| 2 — Group hierarchy | Update `GroupScreen.tsx`, `Dashboard.tsx`, and `ExpenseList.tsx`; expose recent expenses, compact settlement preview, identity-aware summary, persistent entry action. Introduce the composer shell with existing entry behavior preserved. | 3–4 days | Users can locate balances and recent expenses immediately and open entry in one tap; read-only and pending states remain correct. |
| 3 — Expense workflow | Refactor `EntryCard.tsx` draft ownership and `ExpenseForm.tsx` presentation; implement composer keyboard/dismissal behavior and picker transitions. | 3–5 days | Save/edit, duplicate-tap/retry, split/date/rate, receipt, and dirty-draft scenarios pass; local save survives interruption. |
| 4 — Home and supporting flows | Update Home/GroupCard, settlement rows, People/Invite, Create/Join, settings/recovery, and standard empty/error states. | 2–4 days | Entire create → invite/join → expense → repayment journey uses consistent patterns and preserves permissions. |
| 5 — Web alignment | Update `web/src/routes/Home.tsx`, `Group.tsx`, `ExpenseDialog.tsx`, and `styles.css`; align common screens and adaptive expense rows. | 2–4 days | Narrow/desktop, keyboard, dialog focus, receipt failures, and browser navigation verified. |
| 6 — Release validation | Native release builds, full critical-journey regression, visual comparison, localization/accessibility review, performance comparison, release notes. | 2–3 days | No blocking regression; rollback path tested and release evidence recorded. |

Total initial estimate: **16–26 working days**. Personal-balance Home read-model work, new illustration/store assets, and new native libraries are excluded and estimated separately if selected.

Expanded Settings scope adds **4–7 working days** for the core Settings hub, persisted preferences, sync/data status, and recovery safeguards beyond the basic restyling above. Revised core estimate: **20–33 working days**. Advanced notification delivery preferences, device/session management, cloud account deletion, and portable backup/restore are additional service-backed milestones; estimate them after their API and data-retention contracts are designed. These explicitly extend the original presentation-only boundary.

Review prototype direction at phase 0 and rendered screens at phases 2–3 before expanding to every supporting flow. This keeps expensive visual revisions early.

## 8. Validation and success criteria

### User outcomes to validate

- On opening a populated group, 4 of 5 test participants can correctly explain who owes whom within 10 seconds without assistance. Small-sample results are directional.
- Add expense is discoverable without scrolling, and opens in one tap from the group screen.
- Median completion time for a simple expense improves against the measured baseline; propose 20% as the initial target, then adjust using evidence.
- Participants can distinguish group spending, their own balance, a recorded repayment, and an actual money transfer.
- No duplicate expense or lost saved expense in retry, offline, interrupted-save, or account-switch regression scenarios.

### Test matrix

Cover iOS and Android release builds plus web narrow/desktop; 320 dp compact layout, a typical phone, and tablet/wide screens; light/dark; English/Hindi/Telugu; default and enlarged text; reduced motion; screen readers and web keyboard navigation.

Include fresh/empty, populated, many expenses, long names, large amounts, multiple currencies across groups, unknown participant identity, viewer/revoked access, sample, offline/pending, sync failure, receipt upload failure, expired invite, and recovery states. Use sanitized fixtures, not personal expense data, for visual baselines.

Run mobile lint/typecheck and existing relevant UI/domain tests per PR. Extend behavioral tests for changed draft lifecycle and permissions; add stable screenshot coverage for the core screens and their critical states. For web, run typecheck/build, existing tests and browser accessibility/journey checks. Preserve useful test IDs and change assertions only where intended behavior changes.

Record startup time, group-open responsiveness, and scrolling using the same representative dataset and devices before/after. Investigate regressions greater than 10% before release rather than masking them with animations.

Before any implementation touching Expo or React Native APIs, follow `AGENTS.md`: verify the installed SDK and matching versioned documentation. The inspected package currently declares Expo 57.

## 9. Rollout and risks

- Ship cohesive, reversible PRs in an internal build first. Keep database/protocol changes out of the redesign so reverting presentation commits remains practical.
- Draft unmounting is the highest implementation risk: preserve controller ownership, receipts, IDs, retry state, and group/account boundaries before changing the container.
- Personal balance is only trustworthy with a resolved participant identity and current summary; use explicit unknown/loading states.
- Persistent actions can obscure content or conflict with keyboards: test safe areas, scrolling, and large text on real devices.
- Nested pickers can lose focus or dismiss the composer: define back/close behavior and verify it on both platforms.
- The existing icon library and system fonts are sufficient for the first release. Add dependencies only for a demonstrated need and after compatibility review.
- After internal validation, release through the existing distribution process. Monitor existing diagnostics, user-reported entry failures, crashes, and accessibility issues; revert on saved-data or permission regressions. Do not introduce collection of expense contents for redesign analytics.

## 10. First execution milestone

The first implementation pass has moved the group overview ahead of entry, exposed expenses directly, added a persistent expense action and draft-preserving composer, shown an identity-aware personal balance when known, and adjusted sheet confirmation tone and motion. Settings implementation progress is recorded in the companion plan.

Next, capture the actual app on iOS and Android, record the usability/performance baseline, and produce the four-screen prototype using realistic sanitized data. Then refine expense rows, settlement preview, Home, and web layout against rendered screens. The estimates above remain planning ranges and should be re-estimated after that visual review.
