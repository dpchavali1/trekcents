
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
