# App and web review — November 7, 2026

Reviewed mobile and browser authentication, account switching, local receipt/item storage, group feeds, selected expense and spending flows, membership and invitation checks, legacy modules, and branding. This is a source review with local reproductions, not a production penetration test. No application behavior was changed.

## Findings

### 1. P1: a late web save completion can put one account's private photo into another account's storage

Locations: `web/src/routes/ExpenseDialog.tsx:243`, `:285`; `web/src/auth/api.ts:18`; `web/src/receipts/upload.ts:24`, `:94`.

The save request captures the expected account when it starts, but accepts its response after that account has changed. `ExpenseDialog.run` then runs its success callback even if the dialog unmounted. That callback remembers item details and starts the photo upload. Upload storage uses the current global `owner`, rather than the account that made the expense.

Reproduced with the actual API and upload modules: start A's save, clear A's local state, restore B, then deliver the successful save response. A's private photo appeared in the in-memory upload list and the vault record had `uid: account-B`. The subsequent upload was denied with 403, but the private local record remained under B. This demonstrates local account contamination; it does not demonstrate bypassing server group membership. If B also has write access to the same group, the subsequent upload is attempted using B's credentials.

Fix: bind every authenticated request and post-save side effect to an immutable account generation. Reject stale completions, pass the originating uid into receipt/item persistence, and invalidate pending mutation continuations on sign-out or switch. Check generation again before any follow-up approval command, not just successful saves.

### 2. P2: an old account's failed request can clear the new account's signed-in UI

Locations: `web/src/auth/api.ts:26`; `web/src/auth/session.tsx:71`.

The API wrapper dispatches a global session-expired event for any non-auth 401, without checking whether the request belongs to the current account. Reproduced: issue A's request, switch the API account to B, return A's 401; the event still fires. SessionProvider handles it by clearing B's stores and showing signed-out UI, although B's cookie can remain valid. This can interrupt work and discard local item state.

Fix alongside finding 1: ignore authentication failures from obsolete request generations. Add a regression using delayed responses across a real provider-level account switch.

### 3. P2: duplicate names are ambiguous in financial controls

Locations: `src/features/expenses/PayerSheet.tsx:61`; `web/src/routes/ExpenseDialog.tsx:366`, `:375`, `:403`, `:416`; `web/src/routes/Group.tsx:324` (names map).

Two participants named Alex render as indistinguishable options/labels in payer and split controls. Amounts remain associated with different participant IDs internally, so choosing the wrong identical label assigns money to the wrong person. The group page also builds its visible name map directly from displayName. This is a user-selection correctness issue, not an authorization bypass.

The existing `participantLabels` helper disambiguates duplicate names, but source references show it is only used by exportModel. Apply those same group-scoped labels to payer/split selectors, claims, balances, repayment confirmations, and reminders on both platforms. Keep participant IDs as the actual keys and authority.

### 4. P2: native account switching ignores failures to erase private auxiliary storage

Locations: `src/features/app/switchDeps.ts:23`; `src/features/expenses/entryDraft.ts:45`; `src/features/expenses/itemMemory.ts:23`.

Switch cleanup suppresses failures from clearing items, expense drafts, and payment handles. These stores use device-wide keys, or keys containing only group/expense IDs. The switch can therefore commit B's credential while A's auxiliary records remain. If B opens the same group or matching expense, the surviving draft/item data can be read without an owner check. Surviving payment handles can also be used as B's own handles. This finding follows the explicit storage-error path; it was not reproduced on a failing physical device.

Fix: scope records by environment and account and verify ownership on every read. Until that migration exists, fail the switch closed on private-storage cleanup errors and retain the switch journal for retry. Best-effort notification dismissal can remain separate.

### 5. P2: My spending can display stale financial totals without identifying them as stale

Locations: `web/src/routes/Spending.tsx:24`, `:26`, `:88`.

If a previously hydrated group's refresh fails, its store becomes OFFLINE_STALE. The spending loader accepts it exactly like COMPLETE, then drops the freshness information. The aggregate displays ordinary totals without saying that some groups are cached. This can mix fresh and outdated values after another member edits an expense. On an initial load failure the page says “Try again” but provides no retry control; loading runs only on uid change.

Fix: carry stale and failed groups separately into the view, label cached totals with freshness information, and provide a Retry action. Refresh on reconnect/focus with cancellation and account-generation protection.

### 6. P2: unchanged web polls invalidate the full group and recompute financial summaries

Locations: `web/src/groups/store.ts:60`, `:65`, `:127`; `web/src/routes/Group.tsx:323`; `src/domain/insights.ts:67`.

Every successful poll publishes a new snapshot and copies all entity arrays, including when no changes arrive and status is already COMPLETE. Group's snapshot-dependent memoization then rebuilds the dashboard, allocation totals, filters and insights. Insights sorts expense history for its largest-expense list. This repeats roughly every five seconds in the visible group page.

Reproduced: two empty syncs publish a change and replace the expense-array reference on the second sync. The code path is established; no device timing or battery claim was measured.

Fix: track actual entity/status changes, preserve array references for unchanged entity collections, and avoid notifying subscribers for an empty successful poll. Keep last-contact time separate from financial data identity. Compute expensive insights lazily or cache by entity revision.

### 7. P3: group loading creates unbounded request fan-out and retains every visited group

Locations: `web/src/groups/api.ts:19`; `web/src/routes/Spending.tsx:22`; `web/src/groups/store.ts:141`.

Home loads one membership list plus one feed request per group on each refresh. My spending repeats the summary reads and concurrently hydrates every group. All group stores remain in the module-level map until account clear; leaving a route never evicts them. Large accounts therefore create request bursts and retain full historical expense collections for the session.

Fix: return permitted group summaries with the membership list, bound hydration concurrency, and add an eviction policy for inactive stores. The spending loader's abort signal currently reaches summary requests but not store.sync hydration, so route exit can leave those downloads running.

### 8. P3: a disconnected legacy implementation remains in the source tree

Locations: `src/BillPicker.js`, `src/calc.js`, `src/bills.js`, `src/categories.js`, `src/charts.js`, `src/ui.js`, `src/store.js`, `src/tabs/ListTab.js`, `src/tabs/InsightsTab.js`, `src/theme/legacy.js`.

Repository import searches found a separate legacy UI/calculation cluster whose consumers are other legacy files, rather than the current Expo Router screens. Some legacy utilities are still exercised by Node tests. These duplicate money/date/category/storage behavior and make it easier to fix the wrong implementation. Also, `web/src/groups/dashboard.ts` exports the old fixed-row `visibleRange` helper although the current page uses Show more pagination.

Remove or archive the legacy cluster after confirming bundle/entry-point reachability and deciding whether any legacy migration remains required. Retire or replace tests of obsolete behavior. Do not claim a shipped bundle-size saving merely from deleting unreachable files.

## UX, UI and branding recommendations

The blue/cyan MoniSplit identity is consistent in the examined brand constants, app metadata and web header. No rebrand is needed. Internal trekcents identifiers, existing bundle IDs and storage keys should not be renamed for cosmetic consistency.

These are design recommendations, separate from the correctness findings above:

- **Align the landing-page action with its promise.** Home promotes sharing screenshots to the mobile app, but its primary CTA is web sign-in and Get the app is in the footer. Put Get the app beside Use on the web in the hero, with clear platform availability. The `/get` generator already handles the placeholder iOS listing safely; do not introduce a direct placeholder App Store link.
- **Keep personal balance visually primary.** The saved iPhone Home screenshot makes group Total larger than You owe. Prefer the user's own obligation or amount receivable as the largest number; keep group spending secondary. Current source may already differ from these saved marketing screenshots.
- **Reduce competing actions above the group list.** In the saved Home screenshot Capture, New group, Join and My spending consume substantial vertical space. Keep Capture/Add primary, make group management compact, and expose the groups sooner. Preserve large touch targets.
- **Keep expense review focused.** Use amount, description, payer and split as the initial review. Reveal advanced currency/date/category controls progressively. The saved expense screenshot contains many chips and supporting controls before the save action; verify the current build with keyboard open and enlarged text before changing its layout.
- **Use the existing icon and spacing systems consistently.** Replace remaining emoji receipt/photo indicators with labeled vector icons where practical. Reserve saturated blue for primary actions; retain restrained cyan accents, clear contrast, and distinct pending/error states.
- **Label freshness and recovery actions consistently.** Cached financial data needs an explicit stale state. Errors that invite retry need a working retry control. Duplicate participant names need consistent disambiguation in both visuals and accessible labels.

Visual inspection used the saved iPhone Home and Add expense screenshots under `store-assets/app-store-iphone-6.3/`. No fresh simulator/browser screenshot run or manual assistive-technology test was performed.

## Existing fixes verified in current source

Compared with the November 4/6 review documents: paymentConfirmers now refuses departed receivers; departure revokes ordinary invitations; native sign-out has server session revocation; bad enrollment codes have a distinct error; pending requests are fetched independently of closed-history limits; receipt bytes have a browser vault; mobile lists are virtualized; Home capture destinations use the full active-group set; mobile notices have structured tones; native response-body timeouts are covered. These were rechecked in source and are not repeated as open findings here.

The examined API paths validate live group access, and browser mutations use cookie/CSRF/origin/expected-account checks. Receipt reads authenticate the reader and check membership. This is consistent with [OWASP's authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html); the account-isolation issues above concern asynchronous client work and auxiliary storage. No direct cross-group server read bypass was demonstrated by this review. Expo version was checked as SDK 58 and the [matching documentation](https://docs.expo.dev/versions/v58.0.0/) was consulted.

## Verification

- App lint and app/web/worker TypeScript checks passed.
- App: 8 Node tests passed; 184 Jest suites passed, 2,253 tests passed and 1 skipped.
- Web: 50 test files / 385 existing tests passed.
- Three additional local reproductions passed: late photo ownership contamination, stale 401 dispatch, and empty-poll snapshot invalidation. Source is retained in `review-2026-11-07/reproductions.ts.txt`; these assert current defects and are not permanent regression tests.
- Worker: 47 test files / 551 tests passed.
- Current shell Node is 22.22.2, below the app's declared >=24.12 engine. Repeat release validation on the supported toolchain.
- No production data was accessed, no native binary was built, and no dependencies were changed. This pass did not refresh registry vulnerability audits or run the full browser E2E suite. The admin UI was outside the review scope.

Recommended order: fix account-generation handling and auxiliary-store ownership first; disambiguate participants and label stale spending next; then optimize polling/loading and remove verified legacy code.
