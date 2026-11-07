# MoniSplit code, security, and UX review

Review date: November 6, 2026 (America/Chicago).

## Scope and result

Reviewed the mobile authentication and account-switching paths, offline outbox/sync, expense validation and allocation, repayment confirmation, invitations and membership departure, receipt access/upload, guest links, browser authentication, selected admin authorization, and principal mobile screens. Inspected the saved iPhone Home, Group, and Add expense screenshots under `store-assets/app-store-iphone-6.3/` alongside current source. Screenshots may lag the current build; this was not a fresh device usability test or a production penetration test.

Two high-priority authorization/business-logic defects were reproduced locally. Passing existing tests does not cover these scenarios. Application behavior and dependencies were not changed during this review.

## Findings, in priority order

### 1. High: departed receivers bypass repayment confirmation

Locations: `worker/src/approvals.ts:27`, `worker/src/approvals.ts:244`, `worker/src/expenses.ts:172`, `src/domain/expenseCommands.ts:230`.

`consentFor` skips anyone with a `left_date`, rather than requiring or refusing their consent. Expense validation still accepts an expense dated before that boundary. Consequently, an editor can backdate a repayment to a departed receiver, and `paymentConfirmers` returns no voters. `createExpense` writes the payment directly. The same consent helper also governs removal and modification of existing repayments.

Reproduction: receiver Bob has `leftDate = 2026-11-01`; editor Alice submits a repayment of INR 100 to Bob dated `2026-10-31`. Actual domain validation returned no error, `paymentConfirmers` returned `[]`, and the actual `createExpense` handler persisted revision 1. This was run against an in-memory SQLite adapter with all worker migrations; no production service was accessed.

Impact: remaining editors can record an unconfirmed payment to a departed person and alter historical balances. It violates the stated invariant that the receiver must confirm a claimed repayment.

Fix: give payment consent an explicit departed-receiver policy that fails closed. Preserve receiver identity for protected historical payments; use an auditable resolution process if the receiver cannot participate. Avoid applying a blanket change to the general consent helper without checking other departure flows.

Required regression: backdated creation, update, deletion, and restoration involving a departed receiver must not silently bypass confirmation.

### 2. High: old editor invitations revive after viewer readmission

Locations: `worker/src/invites.ts:195`, `worker/src/invites.ts:215`, `worker/src/membership.ts:156`.

Departure permanently revokes guest report links, but leaves ordinary invitations unrevoked. Redemption only checks that the issuer currently has live access; ordinary invites do not require the issuer to retain a write-capable role. An old editor invite becomes usable again when its issuer rejoins as a viewer.

Reproduction using actual handlers, without directly changing access roles: owner admits an editor; editor creates an editor invitation; owner removes the editor; owner issues a new viewer invitation; removed account redeems that viewer invitation; a third account redeems the old editor invitation. Result: `{ role: 'editor', alreadyMember: false }`.

Impact: a viewer can retain an old capability that admits new editors, defeating the owner's decision to reduce access. Preconditions: an unused, unexpired invitation and subsequent readmission of its issuer.

Fix: permanently revoke outstanding invitations in the departure transaction, as already done for guest links. Also require a live owner/editor issuer at redemption and preview, with the corresponding access revision guard in the write batch. Review whether reduced owner/editor invitation limits should invalidate previously issued capabilities.

Required regression: remove -> readmit as viewer -> redeem old editor invite must fail; the old invite must remain dead even after editor readmission.

### 3. Medium: payment UI announces completion before server confirmation

Locations: `src/features/groups/GroupScreen.tsx:283`, `src/features/groups/GroupScreen.tsx:287`, `src/features/groups/GroupScreen.tsx:481`.

After only a local outbox save, the UI says `Recorded: ... paid ...`, offers Undo, and hides matching incoming settlement requests. The confirmation says this updates everyone's balances. However, a payment recorded by its sender may still need the receiver's approval; offline delivery and rejection are also possible. The transport distinguishes `APPROVAL_SENT`, but the initial success copy does not.

Fix: distinguish “Saved on this phone”, “Sent for confirmation”, and “Confirmed”. Keep requests visible with a pending indicator until the server closes them. Describe whose confirmation is needed before submission, and update success copy when the authoritative result arrives.

Required regression: sender records payment offline, receiver has not approved, and the screen never presents that payment as confirmed or the request as resolved.

### 4. Medium: Home search changes available scan destinations

Locations: `src/features/groups/HomeScreen.tsx:64`, `src/features/groups/HomeScreen.tsx:93`, `src/features/groups/HomeScreen.tsx:286`.

`scanTargets` is derived from the search-filtered `list`. With five or more active groups, search for an unrelated name, then open Capture. Existing editable groups disappear from scan choices; with no matches the UI incorrectly says to create or join a group first.

Fix: derive scan destinations from the full eligible active-group collection. Give the destination picker its own search if needed. Distinguish “no editable groups” from “no groups match”.

Required regression: changing the Home search cannot change the set of valid scan destinations.

### 5. Medium: PDF export failures are silently swallowed

Location: `src/features/dashboard/Dashboard.tsx:74`.

`shareTripPdf(...).catch(() => undefined)` discards unavailable-sharing, print, and file-generation failures. Users receive no explanation or retry path. There is also no busy state while generating the PDF.

Fix: show export progress, prevent duplicate generation, and display an actionable error with Retry. Treat intentional share-sheet cancellation separately from a generation failure.

### 6. Low: errors use success styling

Locations: `src/features/groups/GroupScreen.tsx:263`, `src/features/groups/GroupScreen.tsx:303`, `src/features/groups/GroupScreen.tsx:380`.

The shared `notice` string includes “Couldn't send...” and “Couldn't undo...”, but every notice renders with `tone="good"`. This visually signals success after a failed action.

Fix: store structured notices with text, tone, and optional action; use error styling for failures and neutral styling for waiting states.

## Dependency audit

Ran registry-backed `pnpm audit --prod --json` separately in all four independent projects.

| Project | Registry result |
| --- | --- |
| Mobile | 1 high, 4 moderate, 1 low vulnerable dependency instances; 0 critical |
| Worker | 0 reported production dependency vulnerabilities |
| Web | 0 reported production dependency vulnerabilities |
| Admin UI | 0 reported production dependency vulnerabilities |

The mobile findings resolve through Expo CLI, Expo config, Sentry bundler tooling, and Jest paths. Their presence in the production dependency graph does not demonstrate exploitability in the shipped mobile runtime. Reachability analysis is still required.

- Zod 3.25.76 through `expo > @expo/cli`: [advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), rated high by the registry.
- Glob 13.0.6 and 10.5.0: [advisory](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4).
- Minimatch 10.2.6 and 9.0.9: [advisory](https://github.com/advisories/GHSA-g3hv-75wg-m249).
- Deepmerge 4.3.1 through Sentry's Expo config dependency: [advisory](https://github.com/advisories/GHSA-gcqx-w48m-w2h4); registry reports no patched release.

Prefer compatible upstream Expo/Sentry updates. Do not force Zod 3 to 4 or Glob/Minimatch across major versions without validating their callers. Confirm that developer servers are not publicly exposed and assess whether untrusted project configuration reaches affected tooling.

## Existing protections worth preserving

- Live access checks and access revision guards on many writes.
- Idempotency ledger and group sequence serialization.
- Integer minor units and exact decimal currency conversion.
- Native secrets in SecureStore, with migration from legacy AsyncStorage.
- Cookie/CSRF/origin protections for browser mutations and expected-account checks.
- Receipt upload byte limits, content/hash checks, and authenticated receipt reads.
- Hashed random invitation/guest tokens, escaped guest HTML, no-store responses, and generic push content.

These are positive findings from the examined paths, not a claim that all authorization paths are safe.

## UI and UX direction

The current blue/cyan identity, readable typography, theme tokens, dark mode, touch-target baseline, and sticky Add expense button are a sound base. The largest improvement is clearer hierarchy and fewer decisions before common tasks.

### Home

The saved screenshot spends substantial vertical space on Capture, New group, Join, and My spending before the first group. Several actions carry similar visual emphasis. Group total is also much larger than the user's own amount owed.

- Keep one strong primary action. Consolidate Capture/manual entry into an Add action with clear Scan, Paste, and Manual choices; retain a single destination picker.
- Make New group and Join compact secondary actions. Turn My spending into a lighter summary/link.
- Make “You owe / You get back / Settled” the card's primary number; show total group spending as supporting information.
- Use compact cards with group initial/avatar, latest activity, and visible overflow options. Preserve current accessibility sizes.
- Keep currencies separate in any cross-group summary.

### Group

In the saved screenshot, the expanded list of everyone else's settlement suggestions occupies most of the first viewport and pushes the expenses below it.

- Show the current user's next settlement first, followed by “See all payments”.
- Keep the balance summary compact and bring recent expenses higher.
- Retain the persistent Add expense button. Present People, Invite, and Activity as quieter shortcuts.
- Use role-aware payment actions: “I paid” for the sender, “Confirm received” for the receiver, and an explicit confirmation-request flow for other editors.
- Keep long reports, categories, and administrative actions out of the everyday expense path.

### Expense entry

- Show amount, description, payer, and split first, with defaults visible in compact rows.
- Move date, category, currency conversion, receipt attachment, and advanced splits into progressive disclosure. Keep currency visible by the amount.
- Prefer a short review screen with a persistent Save action and a readable split preview.
- Use recent payer/group defaults carefully; never hide an automatically selected destination.
- Highlight uncertain OCR values and duplicates at the exact field requiring review. Preserve explicit user confirmation before adding an expense.
- Save recoverable drafts so incidental dismissal, relocking, or interruption does not lose entered work.

### Visual polish and accessibility

- Reduce the number of filled blue/lavender button blocks; reserve saturated blue for the current primary action.
- Use quieter surface borders, consistent spacing, and restrained elevation from the existing theme tokens.
- Use consistent vector icons rather than mixing emoji and UI icons in capture controls.
- Add skeleton/loading states and inline retry actions where data is not yet available.
- Preserve dynamic type, 48 dp targets, reduced motion, screen-reader labels, and text alongside status colors. Validate these on device in all supported languages.

Suggested usability targets to measure on both platforms: create a basic expense in under 15 seconds; reach scan in at most two taps from a known group; identify personal balance and next action without scrolling; recover from an offline or rejected save without re-entering data. These are proposed product targets, not measured results.

## Accepted tradeoff to revisit

`worker/src/nativeSession.ts:28` intentionally revokes the session if a rotated refresh response is lost and the previous token is retried. This is documented security policy, not a newly discovered bypass. It can still produce unexpected sign-outs on unstable mobile connections. Consider a carefully designed, bounded idempotent refresh protocol and a clear recovery experience; simply accepting old tokens indefinitely would weaken protection.

## Verification

- App lint: passed.
- App, worker, web, and admin UI TypeScript checks: passed.
- App Node tests: 8 passed.
- App Jest: 174 suites passed; 2,164 tests passed, 1 skipped.
- Worker: 46 files, 549 tests passed using the local Cloudflare runtime.
- Web: 50 files, 386 tests passed; jsdom emitted canvas warnings.
- Admin UI: 1 file, 3 tests passed.
- Security reproductions: actual worker handlers with all SQL migrations in a local in-memory SQLite adapter; both high-priority scenarios succeeded unexpectedly.
- Used installed Node 24.21.0 for the app Jest and worker runs to meet the declared Node >=24.12 requirement. The shell initially selected Node 22.
- No native release builds, new device interaction, production probing, or deployed-configuration verification were performed.

## Recommended implementation order

1. Fix the two authorization/consent defects and add the missing regression cases.
2. Correct payment states, scan destination selection, and error/export feedback.
3. Triage dependency reachability and apply compatible upstream updates.
4. Refine Home and Group hierarchy, then simplify expense entry.
5. Run device usability checks for small screens, large text, keyboard handling, app lock interruptions, offline operation, and Hindi/Telugu layouts.
