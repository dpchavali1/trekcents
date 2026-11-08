# MoniSplit app and web: path to 9/10

Date: November 8, 2026. Status: proposed implementation and validation plan.

Starting assessment: mobile **8/10**, web **7.5/10**. These are subjective product-quality assessments based on source, saved mobile screenshots and repository validation records. They are not measured customer satisfaction scores. A fresh hands-on mobile and browser review is still needed. Completing this plan earns a reassessment; it does not automatically establish a 9/10 rating.

The priority is to make adding and settling an expense feel simple, trustworthy and recoverable. Keep the existing MoniSplit identity, capture-first proposition and shared financial logic. Improve the experience around those strengths before expanding the feature set.

## What is already done

Avoid reopening historical findings as if they were current defects:

- November 7 fixes merged: stale web responses and account changes, native switch cleanup, duplicate participant labels in core controls, stale spending labels/retry, polling and loading improvements, legacy removal, and selected UX changes.
- Current mobile Home source already makes personal balance prominent and uses smaller secondary group-management actions. Expense entry already has progressive options; the web hero already includes Get the app. Saved store screenshots can predate these changes.
- The [November 8 progress record](APP_WEB_LOGIC_POLICY_REVIEW_2026-11-08_PROGRESS.md) reports fixes for departed-receiver approval rules, interrupted imports, identity snapshots after deletion, native deletion cleanup, and privacy disclosures. It records web/worker deployment and installation of updated native builds. Some device and translation checks remain pending.

Use the [November 7 progress record](APP_WEB_REVIEW_2026-11-07_PROGRESS.md), November 8 record and current source together when starting a work item. A recorded merge or deployment establishes implementation status, not a completed usability or physical-device check.

## Ordered changes

### 1. Establish release confidence in money, identity and deletion — P0, both

**Change:** Finish the existing device checklist for the installed builds. Add workflow integration coverage where gaps remain: delayed saves with photos, account changes during imports/retries, failed erasure, revoked membership and approval finalization. Check the documented limitation around edits involving departed senders and backdated ordinary expenses; choose and document the intended rule before changing financial behavior.

**Why:** A polished financial interface needs predictable balances and private data isolation during interruptions.

**Acceptance:** Record exact commit, build, API, device/OS, result and evidence for each applicable row in [DEVICE_QA_CHECKLIST.md](DEVICE_QA_CHECKLIST.md). No unresolved critical or high-severity money, authorization, identity-isolation or deletion defect. Failed cleanup keeps private UI gated through retry and restart. Direct and approval routes enforce the same agreed rules. Mocked tests are recorded separately from device results.

**Likely areas:** `src/data/wipe.ts`, `src/features/app/`, `web/src/auth/`, import/upload workflows, `worker/src/approvals.ts`, existing regression suites.

### 2. Show whether balances are current — P1, both

**Change:** Add a compact, consistent freshness indicator to Home and Group, using existing sync state where available. Use plain states such as “Updated just now”, “Offline · showing saved balances”, and “2 changes waiting to sync”. Explain conflicts and failed uploads beside the affected item, with a working recovery action. Keep confirmed saves visually distinct from locally pending changes.

**Why:** Users should know whether an amount includes the latest shared changes without opening Settings.

**Acceptance:** After disconnecting, saving, reconnecting, rejecting a mutation and interrupting a photo upload, each screen shows the correct state. Retry preserves input and does not duplicate an expense. A pending item never appears server-confirmed. Freshness reflects successful data synchronization, not merely an attempted request. State is understandable with a screen reader and without color.

**Likely areas:** mobile Home/Group and status components, native sync/outbox, web group store and Group/Home routes. Preserve the stale-state handling already present in web Spending.

### 3. Make the first successful expense easier — P1, mobile first, then web

**Change:** Review the actual first-run flow from invitation or empty Home to the first saved expense. Keep one prominent next action per state. Show tips only when relevant and let users dismiss them. Preserve the existing sample-group path. Make the signed-out web journey explicit: use the web now, or get the app to share screenshots from another app.

**Why:** Feature depth should become visible as users need it, without slowing down a first-time group.

**Acceptance:** In a moderated trial with at least five first-time users, at least four create or join a group and save a simple expense without help. Record time and points of confusion; target a median of three minutes or less, reporting email delivery/network waits separately. Invite links retain their intended destination through sign-in. Empty, loading and failed states each provide an appropriate next action.

**Likely areas:** mobile Home, join/sign-in gates and coaches; web Home, Join and sign-in routes. Use these trials as directional evidence, not a statistically representative study.

### 4. Finish the fast expense-entry flow — P1, both

**Change:** Validate the existing progressive form, then refine it around amount, description, payer and split. Keep advanced date, currency, category and itemization options discoverable. Keep Save reachable with the keyboard open, show a concise payer/split summary, and preserve entered values after recoverable errors. Audit duplicate-name disambiguation in remaining selectors, including CSV participant mapping.

**Why:** Adding a routine expense should require little navigation or interpretation.

**Acceptance:** A returning user with a selected group can enter amount/description and save a default equal split without opening advanced options. Five representative users complete that task with a median of 20 seconds or less, excluding network confirmation. Payer and split are clear before saving. Verify small screens, many participants, keyboard open, maximum text size and back/dismiss behavior. Amount validation and rounding remain unchanged unless separately specified and tested.

**Likely areas:** `src/features/expenses/`, `web/src/routes/ExpenseDialog.tsx`, participant labels and `SplitwiseImportPanel.tsx`.

### 5. Make capture accuracy visible and measurable — P1, mobile; supported web capture

**Change:** Establish a consented, redacted real-image evaluation corpus. Measure Android, iOS and web separately. Clearly distinguish a printed total from a guessed amount and expose correction before save. Verify cancel, timeout and manual-entry fallback across capture entry points. Build on existing framing/retake work and OCR plans rather than rebuilding them. State supported receipt scripts clearly.

**Why:** Screenshot capture is the product's strongest differentiator; confidently displaying the wrong total damages trust.

**Acceptance:** Begin with at least 100 representative supported images, categorized by payment screenshot/receipt, quality and format. Keep a held-out subset for evaluation. Publish exact amount-and-currency accuracy, correction rate, cancellation behavior and p50/p95 time by platform and image class. Proposed initial gate: at least 95% exact amount-and-currency accuracy on the declared supported clean-image set; ambiguous inputs visibly require review. Report difficult inputs separately. Set latency targets after measuring a baseline on named devices. No expense is committed without user confirmation.

**Likely areas:** `src/share/`, OCR orchestration and capture screens, `web/src/receipts/`, `tests/share/corpus/`; reconcile with [REVIEW_IMPROVEMENTS_PLAN.md](REVIEW_IMPROVEMENTS_PLAN.md). These are proposed gates, not current measured results.

### 6. Make settlement decisions easier to understand — P1, both

**Change:** Present the user's own net position, who should pay whom, and the next actionable payment consistently. Review payment statuses and wording together: recorded, awaiting confirmation, confirmed, disputed and any owner-confirmation exception. Clearly show who acted and why. Surface the existing explanation of a balance from the settlement view.

**Why:** Users need to trust both the amount and the action that changes it.

**Acceptance:** A first-time user can identify their amount owed/receivable and the relevant counterparty within ten seconds in at least four of five trials. They can explain whether recording a payment means the receiver confirmed it. Partial payments, duplicate names, disputes and owner-assisted confirmation show the right status and audit information on both platforms. This item changes presentation; policy changes require a separately documented decision.

**Likely areas:** group dashboards, settlement requests, payment confirmation and approval review screens, shared settlement text and help.

### 7. Give web layouts a deliberate desktop and phone experience — P1, web

**Change:** Review live authenticated Home, Group, expense entry, Requests and Spending at phone, tablet and desktop widths. Use wider screens for useful summary/detail placement; keep the primary action and reading order clear on phones. Standardize dialogs, focus return, escape/back behavior, spacing and status treatments. Add browser coverage for the hero's two paths and the main authenticated journeys.

**Why:** The web app should feel comfortable for both quick phone checks and longer desktop review.

**Acceptance:** No unintended horizontal scrolling at 360, 768 and 1440 CSS pixels. At 200% browser zoom the main tasks remain usable. Keyboard-only users can finish a full expense and settlement flow; dialogs trap focus appropriately and restore it on close. Run actual browser E2E checks in Chromium, Firefox and WebKit, and spot-check mobile Safari/Chrome. Capture fresh screenshots of each main state.

**Likely areas:** `web/src/styles.css`, shell/dialog components, route layouts, Playwright suites. Preserve existing accessible controls while refining layout.

### 8. Measure and improve large-account performance — P1, web; mobile verification

**Change:** Profile before optimizing. Exercise 50 groups and a group with 5,000 expenses and 50 participants using synthetic data. Check Home summaries, Spending hydration, filtering and list rendering. Retain existing bounded loading and stable empty-poll snapshots. If summary fetches dominate, introduce an additive or versioned server summary response with compatibility tests for existing native clients. Virtualize mobile Home only if its measured list cost warrants it.

**Why:** A small demo should not hide delays that appear after a year of use.

**Acceptance:** Record devices, browser, build mode, network profile and dataset. Proposed budgets: p95 local filter feedback within 200 ms after data is loaded, and no task longer than 200 ms attributable to an unchanged web poll. Repeatedly visiting and leaving 20 groups does not retain an increasing number of inactive stores beyond the documented cache policy. Verify smooth expense scrolling on a lower-end Android device and report cold/warm load times. Treat these budgets as targets awaiting baseline measurements.

**Likely areas:** web group APIs/store/pool, Group and Spending routes, shared insights, mobile Home and expense lists. Avoid claiming speed or battery improvements without measurements.

### 9. Complete accessibility, language and visual polish — P1, both

**Change:** Audit current builds for contrast, text scaling, touch targets, focus order, announcements and non-color status cues. Have fluent readers review pending Hindi/Telugu strings and financial terminology. Apply the existing typography, spacing and icon systems consistently. Refresh store screenshots after the UI is validated.

**Why:** Readable money, clear controls and accurate language are core usability requirements.

**Acceptance:** Complete the main flow with VoiceOver, TalkBack and web keyboard navigation. At maximum supported OS text size, amounts and critical actions remain readable and reachable. Target at least 44 pt touch areas on iOS and 48 dp on Android. Run automated web accessibility checks plus manual contrast/focus checks; resolve serious findings in reviewed flows. Check long names, large and negative balances, dark mode, Hindi and Telugu. Record reviewer and build for language sign-off; no translation is accepted solely because a key exists.

**Likely areas:** shared UI/theme, dialogs/sheets, i18n resources, help and store assets. Prefer targeted refinements over a rebrand.

### 10. Make recovery and data ownership durable — P1, both

**Change:** Inventory auxiliary stores still relying on clear-on-switch behavior. Scope private drafts, item details and payment handles by account/environment where needed, with explicit ownership checks and a safe migration. Review same-account erase failure and partial-cleanup wording. Preserve truthful distinctions between an expense saved remotely and a photo still waiting to upload. Extend tests for deletion across every new structured copy of identity.

**Why:** Fail-closed cleanup fixes immediate exposure paths; ownership-aware storage makes future changes safer.

**Acceptance:** Simulate storage failures, interrupted migration, sign-out, account switch and process restart. Account B cannot read account A's auxiliary data. Migration is retryable and does not guess the owner of ambiguous records. Erase completion is shown only after required stores are cleared. Every changed storage location has an owner, retention rule, deletion path and test documented in `DATA_INVENTORY.md`; keep `PRIVACY_POLICY.md` consistent. No new analytics or crash-reporting collection is implied by this plan.

**Likely areas:** mobile expense drafts/item/payment-handle stores, native wipe dependencies, web item/receipt stores, data inventory and privacy text. Confirm current behavior before choosing a migration.

## Delivery order and scope

| Phase | Deliverables | Exit evidence |
|---|---|---|
| A: trust | Items 1–2; investigate and specify item 10 migrations | Recorded interruption/device results, truthful freshness/recovery states, agreed storage design |
| B: everyday flow | Items 3–4 and 6 | Fresh screenshots and observed first-use, expense-entry and settlement trials |
| C: platform quality | Items 7–9, plus implement item 10 | Browser E2E, accessibility/language results, performance baseline and targeted improvements |
| D: capture proof | Item 5; collection can begin in A | Held-out real-image accuracy and device latency report; correction and fallback verification |

Deliver small PRs grouped by behavior. Do not combine financial-policy changes, storage migrations and cosmetic changes in one PR. Use existing tests and docs; extend them for consequential new behavior. No new dependency is required by this document. Check the pinned Expo SDK documentation before later implementing any Expo/React Native API change. Keep local native builds and the hand-maintained iOS project; do not introduce EAS or run iOS prebuild.

For implementation PRs, run app lint and typecheck, web/worker typechecks where affected, relevant domain/workflow suites, and web production build/browser checks for web changes. Use the repository's pinned pnpm and supported Node version. Local passing checks do not replace physical-device or browser evidence.

## How I would reassess 9/10

Score mobile and web independently after testing the same release candidate. The rubric is a proposed review aid; weights are not empirical measurements.

| Dimension | Weight | Evidence for a 9-level experience |
|---|---:|---|
| Financial correctness and privacy | 30% | Agreed invariants across mutation paths, account isolation and deletion verified; no unresolved critical/high defect |
| Everyday usability | 25% | First-use, add-expense and settlement trials meet the task goals above |
| Reliability and recovery | 20% | Interruptions are recoverable, sync states truthful, retries safe, builds validated on both native platforms |
| Presentation and accessibility | 15% | Consistent layouts, readable amounts, usable keyboard/screen-reader/large-text flows and reviewed translations |
| Performance | 10% | Named-device and browser measurements meet agreed budgets on realistic data |

Reassess at 9/10 only with a weighted score of at least 9 and the correctness/privacy and recovery gates satisfied. Mark missing evidence as unverified rather than assigning assumed passing scores. Include real-image capture results in the mobile usability/reliability assessment and in web where capture is supported. A visual refresh alone will not close the gap.

Implementation and validation results should be recorded against this plan as each phase is completed.
