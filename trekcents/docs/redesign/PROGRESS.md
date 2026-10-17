
## Phase 1 done (web quick wins)

Shipped (all in web/, tests in web/test/phase1.test.tsx; tsc clean, vitest 30 files / 243 tests passing):
- Sign-in: static "separate sign-ins" explainer; Google and emailed-code options as two equal labelled sections (both secondary buttons); per-browser "Last used" chip (localStorage `trekcents.lastSignIn`, try/catch, set on Google click and on verified email code). No account-existence signal, no auth change.
- Recovery cues: emailAccountElsewhere notice (moved out of EmailSignIn) and empty-Home hint now render as a top-of-Home `.notice` (role="note"); hint is normal-size text and is suppressed when the more specific other-account notice shows. Account line reads "Signed in with Google/an email code as <address>" when the account has exactly one method, else the old wording.
- Roles: `roleLabel()` (i18n) used on Home rows and Members; role chip + "View only" line on the group page; a skeleton (role=status) shows until the role is known.
- Styles: `.btn.danger` (solid for confirm, `.secondary.danger` outline for triggers) on Delete account/payment/expense; `--line-strong` (web-only, in theme/cssVars.ts; light #8A7F70, dark #857B6E, >=3:1 on bg/surface/surface2) for inputs and secondary buttons; `.notice`, `.chip`, `.skeleton`; new rules use --space-*/--radius-*/--good.
- Router fallback and Unavailable.tsx use t()/"MoniSplit" (i18n key renamed; hi/te updated).

Deferred / notes:
- hi/te strings for the new keys are machine-written and need native review.
- "Signed in with ..." is only on Home's account bar, not the global header (Layout has no session access yet).
- `--line-strong` lives in web cssVars, not the shared tokens.ts (shared with mobile); promote in a later phase if wanted.
- Role skeleton persists if the role lookup keeps failing (poll retries); no error state yet.
- Group-page "Delete" row trigger buttons are outline-danger; other destructive actions (leave group, remove member, revoke invite) not restyled.

## Phase 2 done (Group page)

Shipped (web/src/routes/Group.tsx, styles.css, webResources.json; tests in web/test/phase2.test.tsx; tsc clean, vitest 31 files / 257 tests passing; no existing test needed changes):
- Status region under the header: `notice`/`remindNote` (merged into one message), sync states (partial/refreshing/offline) and the newer-version/totals error live in one `.status-region`. Messages are `.notice.good|warn`, role=status, dismissible ("Dismiss message"), good ones auto-clear after 7 s, warnings (approval waits, declined, failed request/copy) stay until dismissed; new messages scroll into view. The newer-version error has a "Reload page" button. Per-action errors (repay, restore) keep role=alert beside the action.
- Votes banner: `Requests` reports its `needsMyVote` count through a new optional `onVotes` prop (passed via `Members`), so there is no second fetch. `.notice.warn` "{0} requests waiting for your vote" with "Review requests", which scrolls to and focuses `#requests`. Hidden at 0.
- Balance hero (word + amount + glyph; owed/owes/settled tones) with Group total beside it; unlinked accounts get a `.notice` with the existing message. People table: Balance second, `td.num`, "is owed/owes/settled" words with glyphs; table min-width 360px on phones.
- Settle rows: you-rows first with a "You" chip, amount right-aligned, one primary action (Mark as paid; Remind for viewers), Request payment / Remind under a "More" details, the "does not move money" note, and the record-payment confirm inline under its row (falls back below the list for payments started from a payment request). Row text is still read as the full "A pays B ₹x" sentence for screen readers.
- Filters: search always shown, the other ten controls in a "Filters (n)" details; "Clear filters" when any filter is active. Empty states: new group (writer button / viewer text) and filtered-zero with Clear filters.

Deferred / notes:
- The fixed 480 px inner scroll region (`VIEWPORT`) is unchanged: the virtual list needs a fixed height; the fix (window-height list or "Show more") is a separate change.
- Not done: active-filter chips, sync notice for ERROR status with a loaded group, moving the expenses card above People, tabs, and the Get started checklist rework (UI_AUDIT 3.3 items 5, 7).
- Auto-dismiss timing is not covered by a test (polling timers make fake timers fragile).
- The votes banner only appears once the dashboard (and so Members/Requests) has loaded.
- hi/te strings for the 15 new keys are machine-written and need native review: Dismiss message, 1 request / {0} requests waiting for your vote, Review requests, Reload page, You are settled up, You, More, the money note, Filters, Filters ({0}), Clear filters, the three empty-state lines, Add the first expense. phase2.test.tsx now checks hi/te presence and placeholder parity for every webResources key.

## Phase 2b done (Group page leftovers)

Part A (browser check) was blocked: the web dev server starts, but sign-in and data need the API on localhost:8787 (proxy target; the e2e mock sign-in `?mockEmail=` also goes through it), which is not running here, and the repo has no front-end-only fixture mode. Layout is covered by jsdom tests only; a real-browser pass at desktop and 390px is still owed (`npm run e2e` has layout-a11y.spec.ts).

Shipped (web/src/routes/Group.tsx, Members.tsx, receipts/ReceiptStatus.tsx, styles.css, webResources.json; tests in web/test/phase3.test.tsx; tsc clean, vitest 32 files / 263 tests passing, no existing test changed):
- Active-filter chips (one per filter, each removable with a 44px x) under the search/Filters row; the button there reads "Clear all" (aria-label still "Clear filters").
- Page order: overview card (header, status, balance, settle, get started), recurring, Expenses card, then a lower card with People / Members / By category / Insights using `h2.section` (1.15rem). "Highlights" heading on the group page is now "Insights".
- Get started: each open step has a button (Add person / Create invite link scroll to and focus the Members forms via `#add-person` and `#invite-someone`; "Add first expense" opens the dialog). Done steps show a check glyph and "Done:" for screen readers. Members reports active invites through a new optional `onInvites` prop.
- Expense row: title over meta, amount right, Edit/Delete as 44px icon buttons (glyph + sr-only word, same aria-labels), receipt "uploading/unavailable" states as `.chip`.
- Sync: "Updated HH:MM" (last complete load) plus an "Offline" chip when the browser is offline or the load is stale; the "Refreshing…" notice is gone.

Deferred / notes:
- The checklist still disappears once the first expense exists (existing test and behaviour), so the third tick is never seen.
- 480 px virtual-list region unchanged.
- hi/te for 9 new keys (Offline, Updated {0}, Insights, Done, Active filters, Remove filter: {0}, Search: {0}, Clear all, Add first expense) are machine-written and need native review.
- Icon glyphs (pencil, wastebasket) are emoji/unicode text; swap for SVGs if they render inconsistently.

## Batch A done (Home + /account + header menu)

Shipped (web/; tests in web/test/phase4.test.tsx; tsc clean, vitest 33 files / 277 tests passing, e2e chromium 6 passed; nothing committed):
- Home (UX step 9): "New group" button in the heading row (phones only; `aria-expanded`, focuses the form). With groups the create form is collapsed on <=800px and always shown on desktop; with none it is open. Home is a grid (top notices, heading, form, list, footer link) so the opened form sits right under the heading. After create it navigates into the new group (`prepareCreateGroup` returns a send fn with `.groupId`). One list (no per-currency sections), currency code on each row. Skeleton rows while loading; failed load is a `.notice.warn` with Try again. "This is how other people see you in this group." hint under the name field.
- Account (step 10): `/account` (lazy) with cards Signed in (+Sign out), Profile (name, "Saved." with check glyph), Sign-in methods (EmailSignIn), Phone (Link my phone / Recover links, only without email sign-in), Danger zone (Delete my account is now `.btn.secondary.danger`). Header avatar `<details>` menu (Layout reads the session): "Signed in ... as <address>", Account, Sign out; closes on Escape / outside click. Home keeps one "Account settings" link. `/link` and `/recover` unchanged and reachable from /account. Signed-out visitors of /account go to Home. `signedInAs` moved to `auth/signedInAs.ts`.
- Google add-sign-in now returns to `/account` (EmailSignIn); the worker's failure redirect `/?google=...` is forwarded by Home to `/account?google=...` (worker untouched).
- Destructive actions restyled `.danger`: turn off link (x2), remove access, leave this group, Resolution's Leave/Remove.
- 3.8: Offline banner is sticky. Skipped: Settings popover/preferences consolidation, `.prefs select` font floor (risk at 320px header), footer links.
- Browser check at 1280 and 390 done (screenshots in the scratchpad); axe serious/critical clean on Home and /account; no horizontal overflow. Temp spec deleted.

Tests changed: delete-account, email-sign-in, phase1, join (route /account, one list, no region per currency), e2e specs (no click on the group link after create; sign-out via Account menu).

Deferred / notes:
- Per-group balance on Home rows skipped: `GroupSummary` has no balance and the audit says no new calls.
- Two strings still say "on your home page" (SIGN_IN_REQUIRED, recovery-codes message in RecoverPhone); the controls are now on Account. Changing the keys needs hi/te rewrites.
- "Group created" confirmation not shown (navigation only). Currency select still bare codes. Role chips on Home rows still plain text.
- Account page has a Sign out button and so does the menu; tests scope by region/menu.
- hi/te for 11 new keys machine-written, need native review: Account, Account menu, Account settings, New group, Signed in, Profile, Sign-in methods, Phone, Danger zone, Open your account, the name hint, Could not load your groups.
- Legacy `.account-actions` link row on /account is small text links; could be buttons.

## Batch B done (group tabs + expense detail)

Shipped (web/; tests in web/test/phase5.test.tsx; tsc clean, vitest 34 files / 287 tests passing, e2e chromium 6 passed incl. axe + no overflow at 320px on every tab; nothing committed):
- Step 11: in-page tabs Overview / Expenses / People / Insights on the Group page (`role=tablist/tab/tabpanel`, `aria-selected`, roving tabindex, Arrow/Home/End, 44px, hash `#overview|#expenses|#people|#insights` via `history.replaceState`, hashchange listened). Header, status region, sync line and votes banner stay above the tabs. All panels stay mounted and are `hidden` when inactive, so filters, forms, Requests polling (votes banner) and open dialogs survive tab switches; ExpenseDialog, PhotoViewer and the new detail sit outside the panels. `jumpTo(tab, id, sel)` switches tab, then scrolls and focuses (checklist buttons, "Review requests", new "Choose who you are" button in the unlinked "Your position" notice). Legacy hashes #requests/#add-person/#invite-someone/#choose-who open People.
- Overview = balance hero, settle up, get started, recurring. Expenses = filters, export/import, list. People = one list (Members.tsx): name, "You" chip, role chip, Linked / Not linked chip, balance word+amount+glyph, Paid/Share line, row "Actions" menu (rename, make owner, disconnect account from person, remove access); grid on desktop, stacked cards at <=520px (no table). Members admin, invites, Requests, Resolution kept. Insights = By category with inline bars + Highlights.
- Jargon: "Matching people to accounts" + explainer, "Owner approves account matches", "Disconnect account from person".
- Step 14: expense title is a button opening `ExpenseDetail` (dialog, focus trapped and returned): amount (+ original currency), date, payer(s), category, split per person (via `allocate`, from loaded data), receipt status/View photo. Writers get Edit and Delete (Delete opens the edit sheet at its confirm step via new `ExpenseDialog startDelete`; payments use the existing delete-payment confirm). Viewers get the read-only view.

Tests changed: the group-page tests set `window.location.hash` in their open helper (people/expenses/overview) or click a tab; members.test and phase2/3 updated for renamed labels and the People list; e2e specs click tabs.

Deviations / deferred:
- No "notes" field exists on expenses, so the detail view has none.
- Detail for payments shows "Paid to" and Delete only; no Edit (as in the row).
- hi/te for ~18 new keys machine-written (Actions, Linked, Not linked, Matching people to accounts, etc.); removed keys: Who is who, Owner approves who is who, Unlink, Unlink {0}.
- Role chip for other members is shown only to owners (roster is owner-only); others see Linked without a role.
- Tab switching does not move focus into the panel.

## Batch C done (expense sheet)

Shipped (web/src/routes/ExpenseDialog.tsx, ItemizeFields.tsx, ReceiptTotalCheck.tsx, styles.css, webResources.json; tests in web/test/phase6.test.tsx; nothing committed):
- Sheet: still `role=dialog aria-modal` with `useDialog` (focus trap, Escape, focus returns to the opener); full-height sheet (100dvh, no radius) at <=520px. No unsaved-changes guard existed, so none added.
- Order: Description, Amount + Currency (grid 2fr/1fr, stacks <=420px), exchange rate (only when a foreign currency is chosen), Paid by, Split between, then a "More options" `<details>` with Date, Category, Receipt photo. It opens by itself when editing an expense with a photo or category, when a photo is picked, and on a date error.
- Required marks (`*` aria-hidden + "(required)" hint, `aria-required`), per-field inline errors (`aria-invalid`, `aria-describedby`, `.field.invalid`), summary `.notice.bad role=alert` focused on a failed save, its items focus their field; an error clears when its field is edited.
- Sticky Save/Cancel (`.sticky-actions`, "Saving…" only while saving, full-width halves <=520px); Delete is `.btn.secondary.danger` in a danger zone above the bar.
- Split hint per mode in words; remaining/over as a chip with check or ! glyph; rate hint ("We do not look it up" + last manual rate for that currency in this group).
- Receipt: `.file-drop` label wrapping the focusable (opacity 0) input, 56px, "uploads after you save", 72px thumbnail + name + size + Remove, "Processing…" chip, duplicate and error notices. ReceiptTotalCheck gets an opt-in `explain` prop (match chip, "Couldn't read a total", spinner-less checking notice); default output unchanged so its tests are untouched.

Deviations / deferred:
- The exchange-rate field stays beside Amount (it is required once a foreign currency is picked) instead of inside More options.
- No recurring control exists in this dialog; the Itemize screenshot was not taken (By item is feature-flagged off in the mock-auth e2e); ItemizeFields only got aria-describedby + glyph on its errors.
- hi/te for ~20 new keys are machine-written and need native review; four older keys (Add or replace photo, Photo ready, Remove photo, This expense has a photo.) had no hi/te and now do.

## Batch D done (Help, polish, offline)

Shipped (web/; tests in web/test/phase7.test.tsx; tsc clean, vitest 36 files / 313 tests, e2e chromium 6, firefox+webkit 12 passed; nothing committed):
- Help deep links: `/help#help-<answer id>` opens the topic and answer, scrolls and focuses its question; `#topic-<id>` opens a topic and focuses its heading; unknown hashes show the topic list. `components/HelpLink.tsx` is the "?" link: Group tabs (Overview/Insights -> balances, Expenses -> add-expense, People -> this-is-me), the Account heading (signin) and the expense sheet (add-expense, opens in a new tab so the form is kept).
- Videos: they exist (six mp4s) but there are no caption files, so no `<track>`; each video now has "Read the written steps for this video" linking to the matching written answer. Real captions/transcripts still need to be produced.
- Icons: `components/Icon.tsx` (check, alert, info, x, plus, camera, receipt, user, eye, chevron, cloud-off, pencil, trash, arrows), currentColor, aria-hidden. Replaced notice glyphs, Edit/Delete buttons, Offline chip and banner, balance hero and People arrows, back arrow, add plus, ->, group row chevron, error glyphs. Names and visible text unchanged. camera, receipt, user, eye are defined, only receipt (empty state) is used.
- Type floor: `--text-xs` (.8rem) and `--text-sm` (.875rem) in theme/cssVars.ts; everything under .78rem raised to --text-xs (brand subtitle, eyebrow, badge, header selects). Radii and `gap` px values in styles.css now use tokens; duplicate reduced-motion block removed.
- document.title per route ("Account · MoniSplit", group name, Help, Sign in, Page not found, "MoniSplit" for signed-out Home); `<html lang>` already followed setLanguage (now tested). Focus moves to the page h1 (tabIndex -1) on route change (not on hash-only changes, not when typing in a field or a dialog is focused). Dialog focus return was already in useDialog for both dialogs.
- Offline: Mark as paid, Create invite link and expense Save are `aria-disabled` (still focusable) with a visible "You are offline. Reconnect to do this." and the click/submit is ignored.
- "on your home page" strings now say "on your Account page" (keys renamed, hi/te updated). "Group created." notice after creating a group (router state).

Deviations / skipped:
- (h) Preferences/footer consolidation skipped again: the header is already two rows at 390px and a Settings menu is a larger change.
- No contrast pairs added (the new tokens are sizes, not colours).
- Spacing px outside `gap` (padding/margin) were left as is; only obvious radii and gaps were tokenised.
- Help "?" for Insights reuses the balances answer (the insights answer is app-only).
- Help.tsx now uses useLocation, so help.test.tsx renders inside a MemoryRouter; phase2 hero-glyph tests check the svg class instead of the text glyph.

## Redesign status (phases 1-2b, batches A-D)

Done: sign-in explainer and recovery cues, roles, destructive styling, group page status region/votes/balance/settle/filters, tabs, expense detail, expense sheet redesign, Home, /account and header menu, Help deep links and contextual links, icon set, type floor, titles, focus on navigate, offline reasons, token cleanup.

Deliberately skipped / deferred: Preferences consolidation into a Settings menu and footer links; video caption files; 480px virtual list region; per-group balance on Home rows (no API data); role chips on Home rows; notes field on expenses (no data model); By-item screenshot (flag off in mock e2e); native-language recording of videos.

Needs native hi/te review (all machine-written): every key added in phases 1-2b and batches A-D, notably Account/Profile/Danger zone, tab and People strings, expense sheet strings, and the batch D keys: Help with {0}, {0} (opens in a new tab), Read the written steps for this video, You are offline. Reconnect to do this., Group, Group created., plus the two "on your Account page" messages.

Still owed: real-device pass, and a commit (nothing from batches A-D is committed).

## Expenses tab redesign

- Fixed-height virtualisation removed (it clipped rows). Rows now flow with the page and size to their content; lists page in 25 at a time ("Showing N of M" + "Show more"). `VIEWPORT`, row-height constants and `useRowHeight` are gone; `visibleRange` stays in dashboard.ts, unused by the page.
- Count is the tab's one h2 ("N expense" / "N expenses", two keys, hi/te). The "Your activity" eyebrow is gone.
- One toolbar: search (grows) + Filters (n) + Share and export buttons (`aria-expanded`); their panels open below, full width, and stay mounted (`hidden`). ExportPanel now takes `id`/`open`. Splitwise import moved under the list.
- Row: title (single-line ellipsis, opens detail) over date · payer · category with the receipt chip/button inline; tabular amount + Edit icon on the right, wrapping below on narrow screens. Rules use `.vlist ul.list > .vrow` to beat the legacy `.group-overview .list li`.
- Tests: web/test/phase8.test.tsx (plural, toolbar, no fixed height, paging); removed the rowHeightPx test; phase2/group updated for the moved queries.
