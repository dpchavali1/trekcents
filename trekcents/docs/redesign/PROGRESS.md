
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
