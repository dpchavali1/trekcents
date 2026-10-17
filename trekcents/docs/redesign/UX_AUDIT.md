# MoniSplit web UX audit

Scope: web/src (routes, components, auth). Read-only. Line refs are `web/src/<file>:<line>`.
Constraints honoured: same email never merges; unauthenticated screens never reveal whether an address has an account; all copy via t() with hi/te entries in i18n/webResources.json; existing tests in web/test must keep passing (the ones most likely to need edits are listed per step).

## 0. Root problem in one paragraph

The app has exactly two real pages for a signed-in user, Home (`routes/Home.tsx`) and Group (`routes/Group.tsx`), and both are long, flat scrolls where everything shares one card. Account/identity facts live at the very bottom of Home (`Home.tsx:199-211`), group admin (people, invites, roles, requests, owner transfer, leave) is buried at the bottom of a ~15-section overview card (`Group.tsx:333`), and the one screen that could prevent the Google/email-code mix-up (SignIn) says nothing about it. Fixing navigation and promoting the right facts to the right place fixes most findings below.

---

## 1. P0 findings (cause real failures or silent dead ends)

### P0-1. Sign-in page never says Google and email-code are separate accounts (the reported failure)
- `SignIn.tsx:43-66`: heading "Welcome back", Google button first (primary), then "or", then email code (secondary styled). No sentence about separate sign-ins. Google is visually primary even for people who signed up by email.
- `SignIn.tsx:47` Google link is the first and strongest button, which steers returning email-code users into creating a new account.
- Fix (all allowed by the server rule, none reveals account existence):
  1. Static line under the title: "Google and email-code are separate sign-ins. Use the same one you used before to see your groups." (neutral, same text for everyone).
  2. Remember the method used on THIS browser in localStorage (`lastSignInMethod: 'google'|'email'`, wrapped in try/catch like WhatsNew.tsx:21). Set it on successful verify (`SignIn.tsx:34`) and on return from Google. On the next visit show "Last time on this device you used an email code" / "...Google" with a small "Last used" tag on that option and put it first. This is client-only knowledge, so it reveals nothing about the server.
  3. Equal visual weight for both options, each as a labelled section ("Continue with Google" / "Email me a code") rather than primary/secondary buttons.
  4. Put a one-line confirmation before the Google redirect is not possible without a page, so instead rely on 1 and 2, plus P0-2 after the fact.
- Test impact: `signin-methods.test.tsx`, `auth.test.tsx` (button order/classes). Add a test that the notice and the "last used" tag render and that no string depends on server data.

### P0-2. After the mistake, the recovery cues are buried or generic
- `Home.tsx:185` empty-state hint is generic ("You may have signed in with a different method... Sign out and try the other one") and rendered as `<small>` below the create prompt, so it reads as fine print. It is shown to every brand-new user too, which makes it noise for them and invisible for the confused one.
- The precise, authoritative signal `session.emailAccountElsewhere` exists (`auth/api.ts:4`) but is only used inside the account section at the very bottom of Home (`EmailSignIn.tsx:56-61`, rendered `Home.tsx:207`). The user with an empty list never scrolls there.
- Fix: when `emailAccountElsewhere` is true, show a top-of-page alert banner on Home (above WhatsNew and the groups card, `Home.tsx:176`), not only at the bottom, and replace the empty-state hero with it: title "Looking for your groups?", body "This address also has a separate account that signs in with an email code. Your groups are on that account.", primary button "Sign out and use the email code". Keep the generic hint (without the elsewhere flag) as a visible sentence, not `<small>`, but only when the list is empty AND this is a Google account (`session.methods.providers` includes google and not email). Move the "also sign in with email" action into the same banner.
- Also show the signed-in method next to the email in the header (see section 3): "Signed in with Google as x@y.com" so the user can see which identity they are using at all times. Today `Home.tsx:200` shows only "Signed in as {email}" and only at the bottom.
- Test impact: `signin-methods.test.tsx`, `email-sign-in.test.tsx`, `shell.test.tsx`.

### P0-3. Viewers get no explanation for missing actions
- `Group.tsx:272`: "Add expense" is simply absent when `!canWrite`; `Group.tsx:298`, `:446`, `Members.tsx:191` same. Nothing says "You can view this group" or who can change it. A viewer (or a user whose role is still loading, since `role` starts `null`, `Group.tsx:114`) sees a page that looks broken.
- Fix: a role chip near the title ("Owner", "Editor", "Viewer") and, for viewers, one line: "You can view this group. Ask an owner if you need to add expenses." While `role === null` show a skeleton/disabled button, not an absent one (also avoids buttons popping in after 1 request).
- Test impact: `group.test.tsx`, `members.test.tsx`.

### P0-4. Confirmation and errors appear far from the action
- `Group.tsx:358` the `notice` ("Saved", "Recorded...", "Request sent...") renders inside the Expenses card, far below the overview where "Mark as paid" (`Group.tsx:298`), "Request payment" (`:299`) and reminders live. The user presses a button at the top and sees nothing change near it. `restoreError`, `remindNote` (`:305`) are similarly placed.
- Fix: one global, sticky status region (toast-like, `role="status"`, dismissible, 6 s) at the top of the Group page, used by every handler; errors stay `role="alert"` next to the action that failed. Keep text through t().
- Test impact: tests that query `getByRole('status')` text (`group.test.tsx`, `repayment.test.tsx`, `settlement-requests.test.tsx`) keep working if the region is still role=status.

### P0-5. Pending votes/approvals are buried
- `Requests` (needs my vote, `Requests.tsx:84-86`) is rendered inside `Members` at the end of the overview card (`Members.tsx:322`, `Group.tsx:333`). The only cue off-page is a badge on the Home group row (`Home.tsx:25`). Someone asked to approve a payment or removal must scroll past summary, settle up, people table, invite forms.
- Fix: when `mine.length > 0`, surface a banner at the top of the Group page ("2 requests waiting for your vote" with an anchor/button that opens the Requests section). Move Requests under a Members/Activity tab (see section 3).

### P0-6. Group page is a single endless scroll with a 12-field filter wall
- `Group.tsx:369-423` always shows 12 filter controls (search, category, paid by, with, when, show, from, to, min, max, currency) above the expense list. On a phone the list starts several screens down; the first thing a user wants after adding an expense (seeing it) is hidden.
- `Group.tsx:437`: fixed `VIEWPORT = 480` px internal scroll region inside a page scroll (scroll-in-scroll, bad on touch and for keyboard users).
- Fix: show only search + a "Filters (n)" disclosure with the rest; show active-filter chips with "Clear all". Keep the virtual list but let it use window height on narrow screens (or paginate "Show more").
- No empty state for a filtered-out list or a brand-new group: `Group.tsx:434` only prints "0 expenses" and `:435` renders nothing. Add: "No expenses yet. Add the first one." (button for writers) and "No expenses match these filters. [Clear filters]".
- Test impact: `group.test.tsx` (filter label queries; keep labels, just move into the disclosure/open by default in tests via a prop or click).

---

## 2. P1 findings (hunting, unclear states, jargon)

### First visit / welcome (`Home.tsx:144-165`, `SignIn.tsx:38-42`)
- Logged-out Home only offers "Sign in to get started"; no mention of invite links or what an invite looks like, and the Highlights block sits below. Add a one-line "Got an invite link? Open it to join" under the button.
- The sign-in page reuses a hero that repeats welcome copy; the card eyebrow "Welcome back" is wrong for new users (`SignIn.tsx:44`). Use "Sign in or create an account" (one flow).
- `Privacy policy` is a plain `<a href="/privacy">` at the bottom of the card (`SignIn.tsx:66`); fine, but add a consent-style line ("By continuing you agree to ...") only if legal wants it.
- Layout header (`Layout.tsx:12-17`): no sign-in state, no account menu, no sign-out. Help is a tiny link inside Preferences (`Preferences.tsx:35`). See IA.

### Home when signed in (`Home.tsx:173-214`)
- Create-group form is an `<aside>`; on mobile with groups it lands below the whole account section (`styles.css:149-153`: only reordered when the list is empty). Users with groups cannot find "Create a group" without scrolling past profile/delete/email controls. Promote: a "New group" button in the page heading that opens the form (or scrolls to it), and move the form below the list, above nothing else.
- Account controls are an unlabeled run of links at the bottom (`Home.tsx:201-206`): "Link my phone", "Recover on a new phone", "Sign out" share one row; "Delete my account" is another link in the same area (`DeleteAccount.tsx:33`). Phone linking is an advanced task shown to everyone.
- Group rows show raw role strings (`Home.tsx:24` `{g.role}` is not translated: "owner"/"editor"/"viewer" leak untranslated and lowercase into hi/te UI). Translate and show as a chip.
- Groups are split into currency sections headed only by the code (`Home.tsx:186-191`, "USD"); users think in trips, not currencies. Prefer one list sorted by recent activity with the currency as small text. Archived groups hidden in `<details>` is fine.
- No balance cue per group row. A "You owe / You are owed" amount on each row is the most useful thing on Home and is not shown.
- Loading uses plain text "Loading…" (`Home.tsx:142`, `:184`); layout jumps. Use skeleton rows.
- `Home.tsx:183` error message says "Showing what was last loaded" even when nothing was ever loaded (`groups === null`).

### Create group (`Home.tsx:63-105`)
- "Your name in this group" is mandatory but the profile name already exists; the helper copy lives on a different form at the bottom (`Home.tsx:55`). Add a one-line hint here: "This is how other people see you in this group."
- Currency is a bare 150-item `<select>` of codes (`Home.tsx:97-101`): show name + code and pinned shortcuts; explain "All balances in this group are shown in this currency. You can still add expenses in other currencies." (this is exactly the currency confusion at `ExpenseDialog.tsx:254`).
- Error is generic (`Home.tsx:81`); no field-level validation or hint of what failed.
- After success there is no navigation or confirmation: `onCreated` just reloads the list (`Home.tsx:79`). Navigate straight into the new group (its "Get started" checklist exists, `Group.tsx:316-325`) and say "Group created".

### Join by invite (`Join.tsx`)
- Signed-out invitees see "Sign in to see which group it is before you join" plus a "Already use MoniSplit on your phone? Link it..." block (`Join.tsx:118-125`). That is the same Google/email-code trap: nothing says "Use the same sign-in method you use for your other groups" and the phone-link hint is shown at the wrong moment and in terms (Settings -> "Use MoniSplit on the web", 8-digit code) that `LinkPhone.tsx:28` itself says are retired for email accounts. Update the copy to match current rules (email sign-in is how phone and web share an account).
- The link-phone hint also shows on the ready step for signed-in users (`Join.tsx:145`), after the primary button; confusing for new users. Collapse behind "Use MoniSplit on your phone too?".
- "Which person are you?" (`Join.tsx:151`) lacks an explanation: "Pick your name from the people the group already added. This links your account to that person so your balance is right." Add it.
- Pending state: "Waiting for the group owner to confirm" (`Join.tsx:134`) with only "Go home"; add "You will see the group on your home page once approved."
- Join error states reuse "Invalid" with a Go home button (`Join.tsx:35-37`); fine per the no-reveal rule but add "Sign in with another account?" is not appropriate; keep it, but add Help link.
- Group preview shows count only; add role being granted ("You will be able to add and edit expenses" or "view only") since the invite role is known to the inviter (`Members.tsx:206`). Requires the preview API to return role; if not available, mark as a server follow-up.

### Group overview (`Group.tsx:266-348`)
- Order today: back link, "Group overview" eyebrow, title, Add expense, totals, payment requests, Settle up, mark-as-paid sheet, get-started, People table, Members admin, By category, Highlights, then recurring, then expenses card. The user's main questions: "what do I owe?", "what's recent?", "add an expense". The recent expense list is the last thing on the page.
- "People" appears three times: the balances table (`:326-332`), the Members "People" list with Rename (`Members.tsx:230-249`, writers only), and "Remove access" (`Members.tsx:298`). Roles (owner/editor/viewer) are never listed per person; `Members.tsx:286` shows a role only for unlinked members. Show one People list with: name, role chip, "you" tag, linked/not-linked indicator, balance, and a row menu for rename/make owner/remove/unlink.
- "Unlinked" is the core concept (a person added by name vs. a real account) but the words used are "Who is who", "Unlink", "Owner approves who is who" (`Members.tsx:265-267`, `:303`). Replace with plain words: "Matching people to accounts", "Disconnect account from person", and add a one-sentence explainer at the top of the section.
- Get-started checklist (`Group.tsx:316-325`) is not interactive and only the first item gets a ✓; items 2 and 3 never do. Make items links/buttons (scroll to Add person, Create invite, Add expense) and tick all three.
- "Your position" tile when unlinked: "Your account is not linked to a person in this group" (`Group.tsx:285`) with no action; add a button "Choose who you are" (the control exists in `Members.tsx:183-190`).
- Settle up rows are sentences with up to three buttons ("Mark as paid", "Request payment", "Send a reminder", `Group.tsx:294-301`). Mark as paid is shown for any transfer including ones between other people; "Send a reminder" is hidden if you are the payer. Group by "You owe" / "You are owed" / "Others", with the user's rows first and at most one primary button each. Add one sentence the first time: "MoniSplit does not move money. Pay outside the app, then record it here." (this exists only on Help, `Help.tsx:27`).
- "Mark as paid" confirmation card appears below all transfers (`Group.tsx:306-315`), not by the row clicked; move it inline under the row or use a real dialog (it has autoFocus, so focus jumps away from the list silently).
- Status messages for sync (`Group.tsx:273-275`) are `<p>` in the header; "Refreshing…" flashes every 5 s poll. Show a small timestamp "Updated 12:03" instead of flashing text, and an "Offline" chip.
- `dash === 'ERROR'` copy: "Reload the page" (`Group.tsx:277`) should be a button.
- "Highlights" under a group (`Group.tsx:336`) is the same heading used for marketing on logged-out Home; rename to "Insights". "Most spent at" lists merchants; "{0} a day over {1}" is hard to parse.
- "By category" is a plain list without proportions; add inline bars.

### Add/edit expense (`ExpenseDialog.tsx`)
- Rendered inline inside the Expenses card under the filter-free area (`Group.tsx:365-368`), not as an overlay, although it has `role="dialog" aria-modal="true"` (`ExpenseDialog.tsx:226`) and `useDialog`. The user taps "Add expense" at the top of the page and the form opens near the bottom; sighted users lose context. Make it a true modal sheet (full screen on mobile) or scroll it into view.
- Field order puts Amount, Currency, Description, Paid by, Date, Split, Category, Receipt (`:240-334`). Better: Description, Amount (+currency inline), Paid by, Split, Date, Category, Receipt. Required fields are not marked (no asterisk or "required"), errors only show as a list on submit (`:236`) with no per-field association (`aria-describedby`/`aria-invalid` missing).
- Save/Cancel are at the bottom of a long form (`:335-336`) with Delete below them (`:345`); a sticky footer with Save is needed on mobile. Delete sits right under Cancel (close misclick risk, though it confirms at `:341`).
- Currency (`:249-258`): when it differs from the group currency, the user must type a rate ("1 USD equals how many EUR?") with no suggested value or source. Show the last rate used in this group and say "Enter the rate you used. We do not look it up." Show both amounts live (preview exists but only as `<small>`).
- Split choices: "By amount / By percentage / By shares / By item" (`:290-295`) are jargon with no explanation; add a hint line for each ("Shares: 2 shares costs twice as much as 1"). `Only some people` vs the checkbox variant (`:298`) differs by feature flag, producing two different forms for similar users.
- "Include people who had not joined by this date anyway" (`:316`) appears with no explanation of why the others are excluded; add "X joined on DATE, so they are left out by default."
- Receipt photo (`:325-334`): the file input uses the browser-native control (no camera/gallery choice labels), "Add or replace photo" is the only copy. After Save the photo uploads in the background (`:215`) and the only feedback is a small status in the list row (`ReceiptStatus.tsx:16-25`). Tell the user at pick time: "The photo uploads after you save." Show the thumbnail of what was picked (currently only the filename, `:328`). The OCR total check (`ReceiptTotalCheck`) appears inside the Amount label; its states (checking / mismatch / dismissed) are easy to miss.
- Itemization ("By item", `ItemizeFields.tsx`) lacks an empty state and the line "The amount is the total of the items." (`:242`) is a small hint; surface a running total and the per-person result right in the list.
- Conflict flow: "Use the latest" simply closes the form and discards the user's edits (`:232`), with no diff. Show both versions side by side or at least what changed.
- Approval-required flow messages are good (`:54`) but the dialog closes and the explanation is a `<p>` in the list card far from the dialog.
- Server errors are mapped to a small English table (`:33-52`), several not user-actionable ("OPERATION_REUSED"). Keep but add generic fallback copy with a "what to do" clause and make sure each key has hi/te.

### Members, roles, requests (`Members.tsx`, `Requests.tsx`, `Resolution.tsx`)
- Add person vs Invite someone (`Members.tsx:193-229`): the explanation that "adding a person only names them for splitting; an invite lets a real account see the group" exists only in a code comment (`:16-19`). Put it in the UI.
- Invite role control is a select labelled "They can" with options "Add and edit expenses" / "Only view" (`:206-210`): good copy, but there is no way to change someone's role after they join (no UI), and no listing of roles per member. Either add "Change role" in the People row menu or document it in Help.
- Invite link: "Share this link. It works for 10 people and expires in 7 days." (`:223`) is good; add a native share button (the app already uses navigator.share for reminders at `Group.tsx:156`) and a confirmation after Copy (only a notice at the bottom of the component, `:326`).
- Revoke: "Turn off this link" appears twice with the same label (`:226`, `:256`); fine, but confirm for links with uses.
- Three destructive admin actions side by side per row ("Unlink", "Remove access", "Make owner", `:303-311`), all `btn secondary`, same weight. Group into a "Manage" menu, mark destructive ones visually.
- "Ask everyone affected before expenses are changed or deleted" (`:318`) is a major group policy setting shown as a stray checkbox at the end; move it under a "Group settings" section with a one-sentence consequence.
- Leave group button is the last thing in the card (`:324`); fine, but add an explanation of balances when non-zero (Resolution handles; ok).
- Owner-only sections (`:263`, `:298`, `:316`) vs writers (`:191`): non-owners get no hint that these exist ("Only owners can change who is who").

### Account, linking, recovery, deletion
- Account lives only at the bottom of Home. There is no /account route, so "where do I change my name, see how I sign in, add Google/email, delete my account?" has no single answer. Create `/account` (see IA).
- `EmailSignIn.tsx:55` "Signs in with: Email (x), Google" is the key identity fact, shown last.
- Method-adding is split across two controls: "Also sign in with Google" link (`:68`) and "Also sign in with email" link (`:69`), both link-styled; the Google add result is carried in a query param on `/` (`:24-26`, `googleResult`) and never cleaned from the URL.
- "Link my phone" (`LinkPhone.tsx`) and "Recover on a new phone" (`RecoverPhone.tsx`) are two pages describing retired/legacy code flows (`LinkPhone.tsx:28`, `RecoverPhone.tsx:27`). For email accounts the answer is "sign in with the same email on the phone". Merge into one "Use MoniSplit on your phone" page that leads with the email answer and shows code flows only when still needed.
- Delete account (`DeleteAccount.tsx`): good content (erased vs kept). Gaps: it is a link at the end of a dense section; the typed word "DELETE" is not translated or explained for hi/te users (`:9`, `:40`); the ownerless-groups warning (`:43`) tells the user to "use Make owner on that group's Members page" but there is no Members page (it is a section of the group page); there is no list of the groups where the user is sole owner or has a balance before they try. Fetch and show blockers up front.
- Sign out: error is shown at the far end of the section (`Home.tsx:210`).
- Display name form (`Home.tsx:50-60`) saves silently on the profile but "Saved." is `<small>` and disappears only on edit.

### Offline / loading / error
- Offline banner is good (`OfflineBanner.tsx`) but it does not disable or label buttons that will fail; writes just error later. Disable write buttons with a tooltip/aria-description "Offline" or queue them.
- Lazy-route fallback is the English string "Loading…" not through t() (`router.tsx:18`). I18n violation.
- Error boundary exists (`components/ErrorBoundary.tsx`); verify its copy goes through t() and offers "Reload" and "Go home".
- `SessionUnavailable` says "Could not reach TrekCents" (`auth/Unavailable.tsx`), the old brand name; use "MoniSplit".
- `NotFound` is fine; add Help link.

### Help
- `Help.tsx` is discoverable only via a small link in the header Preferences cluster (`Preferences.tsx:35`) and WhatsNew. Not contextual: no "?" next to Settle up, Split, Who is who, Invite. Add contextual "Learn more" links deep-linking to `#help-{id}` (anchors already exist, `Help.tsx:80`). Note the deep link must also open the `<details>`/topic (topic is state-driven, `Help.tsx:16`, so anchors do not work without reading the hash). Add hash support.
- Video `<video>` has no captions track (`Help.tsx:53`), a11y gap.

### Copy/jargon list
| Where | Now | Suggest |
|---|---|---|
| `Members.tsx:265` | "Who is who" | "Match people to accounts" |
| `Members.tsx:303` | "Unlink" | "Disconnect account from person" |
| `Members.tsx:267` | "Owner approves who is who" | "Owner must approve when someone picks a person" |
| `Group.tsx:285` | "not linked to a person" | "You haven't picked who you are in this group yet" + action |
| `Group.tsx:292` | "Settle up" heading then "Mark as paid" | Explain no money moves; "Record a payment" |
| `Home.tsx:201-202` | "Link my phone", "Recover on a new phone" | "Use on my phone" |
| `Home.tsx:24` | raw `g.role` | translated role chip |
| `ExpenseDialog.tsx:294` | "By shares" | "By shares (2 shares pays double)" |
| `Group.tsx:336` | "Highlights" | "Insights" |
| `Join.tsx:28-29` | phone link code steps | "Sign in with the same method on your phone and web" |
| `auth/Unavailable.tsx` | "TrekCents" | "MoniSplit" |
| `SignIn.tsx:44` | "Welcome back" | "Sign in or create an account" |
| `router.tsx:18` | "Loading…" hard-coded | t('Loading…') |

---

## 3. P2 findings (polish, cues, a11y)

- Visual cues: statuses rely on text only. Add icons + color for owe/owed (green/red with sign and word, never color alone), role chips, "you" tags, offline chip, verification checkmarks in the checklist.
- Money formatting: balances in the People table are bare numbers (`Group.tsx:330`) without sign semantics; show "owes"/"is owed" text (the Members list already has `balanceCue`, `Members.tsx:38-42`). Reuse it.
- Dates: `new Date(...).toISOString().slice(0,10)` used for "expires"/"joined" (`Members.tsx:255,282`) are UTC ISO strings, not localized; use `Intl.DateTimeFormat` with the active language.
- `Group.tsx:445` row layout uses `<br/>` for structure and fixed row height (`ROW_REM`) so long descriptions clip; ensure `line-clamp` plus expand-on-open detail view. There is no read-only expense detail for viewers: a viewer cannot open an expense to see the split (the row only has Edit for writers, `:446-449`). Add a detail view (also gives viewers receipt photo + split).
- Edit/Delete labels on every row are `btn secondary` x2 per row; consider a row tap to open detail, with Edit inside.
- `Preferences.tsx:17-35`: three selects + A−/A+ + Help in the header at all times: noisy on 320 px screens. Collapse into a menu/Settings page; keep Help always.
- No visible sign-out or account entry in the header (`Layout.tsx`). Add an avatar/initial menu: Account, Help, Sign out.
- Breadcrumb/back: Group has a back link (`Group.tsx:269`), Help/Link/Recover do not; page `<title>` is never updated per route (check `index.html` and add `document.title` per route, important for screen readers).
- `aria-live="polite"` on counts that change every poll (`Group.tsx:434`) will chatter; scope it to filter changes only.
- Focus management: after Save the dialog unmounts and focus is lost to body (`ExpenseDialog` `onDone`); return focus to the Add expense button or the new row.
- Forms: errors should use `aria-invalid` + `aria-describedby` (ExpenseDialog, CreateGroup, ProfileName).
- Recurring panel, Splitwise import and Export live in separate cards/disclosures between overview and list (`Group.tsx:350`, `:425-433`); these are secondary and should move to a "More" tab.
- Dark/light/system exist via Preferences; verify focus ring contrast (`styles.css:13`) and `.btn.secondary` contrast in dark mode.
- `ExportPanel.tsx:18` "Share and export" is a `<details>` nested in the filters area, easy to miss; move to the group menu.

---

## 4. Proposed information architecture

Global header (all pages): logo/home link; (signed in) Groups, Account menu (avatar initial: "Signed in with Google as x@y.com", Account, Help, Sign out); preferences (language/theme/text size) move into the Account menu and a compact "Aa" menu for signed-out users. Help always reachable.

Routes (add `/account`; `/link` and `/recover` become sections of `/account/phone`; keep old URLs as redirects so bookmarks, the phone app and tests keep working):

1. `/` signed out (Welcome)
   1. Headline + 3-step "How it works" + primary "Sign in to get started".
   2. "Got an invite link? Open it to join."
   3. One-line note "You sign in with Google or an email code" (precursor for P0-1).
   4. Highlights (demoted below the fold).
2. `/sign-in`
   1. Title "Sign in or create an account".
   2. Notice (static): "Google and email-code are separate sign-ins. Use the same one each time to see your groups."
   3. Two equal options; the last-used-on-this-device one first with a "Last used" tag.
   4. Email step 2: code entry, "Resend code", "Use a different email".
   5. If arriving from an invite: "Sign in to join {group is unknown, so: your invited group}".
   6. Privacy link.
3. `/` signed in (Home)
   1. Top banners in order: identity alert (`emailAccountElsewhere` -> "Looking for your groups?"), requests waiting for you, WhatsNew (dismissible).
   2. Heading "Your groups" + primary "New group" button.
   3. Group list, recent first: avatar, name, role chip, people count, your balance ("You owe 12.00" / "You are owed" / "Settled"), badge for votes. Archived in a disclosure.
   4. Empty state: create-group form inline (with the identity card above it when relevant, otherwise the short "Expecting groups?" sentence as visible text).
   5. Create group form as a sheet (name, your name with hint, currency with explanation) -> navigates into the new group.
   6. Account block is removed from Home (moved to /account); a one-line "Signed in with Google as x@y.com - Account" footer stays.
4. `/groups/:id` (Group) as tabs with a persistent header
   - Header: back to Groups, group name, role chip, sync state ("Updated 12:03" / Offline), primary "Add expense" (writers; viewers see the "view only" line), group menu (Share and export, Invite, Leave, Settings).
   - Global status region for confirmations.
   - Banner: requests waiting for your vote; unlinked account -> "Choose who you are".
   - Tab "Overview": your position tile + group total; Settle up (grouped: you owe / you are owed / others; one-line "no money moves" note); the 5 most recent expenses with "See all"; Get-started checklist (only while incomplete, interactive).
   - Tab "Expenses": search + Filters disclosure + active chips; list; empty states; Deleted expenses (writers); Recurring entry point.
   - Tab "People": one list (name, role chip, you tag, linked state, balance, row menu); Add a person (with the add-vs-invite explainer); Invite (role, for whom, link with Copy + Share); active links; matching people to accounts (owners); Requests inbox; Group settings (approval policy, owner approval for matching); Leave group.
   - Tab "Insights": category bars, per-day/per-person, biggest expenses, top merchants.
   - Add/Edit expense: real modal sheet (full screen on mobile) with sticky Save/Cancel.
5. `/account` (new)
   1. "Signed in with" list (Google, Email x) with verified state, and a single "Add another way to sign in" entry (Google or email), including the "same address, separate account" explanation and the elsewhere card.
   2. Your name (default name for new groups).
   3. Use on my phone (merged link + recover).
   4. Language, theme, text size.
   5. Sign out.
   6. Danger zone: Delete account, with blockers listed first.
6. `/join/:token` unchanged flow with the added explanations (what role, how to pick yourself, what happens next, same-sign-in-method note).
7. `/help` with hash deep-links and contextual "?" links from screens; `NotFound` with Help link.

---

## 5. Suggested implementation order (small, independently shippable)

Each step: one PR, copy added to webResources.json with hi/te, tests updated/added in web/test.

1. Sign-in clarity (P0-1 part 1): static "separate sign-ins" notice + "Sign in or create an account" heading. Pure copy. Tests: `signin-methods.test.tsx`.
2. Last-used method memory (P0-1 part 2): localStorage `lastSignInMethod`, tag and order; try/catch. Tests: new case in `auth.test.tsx`.
3. Identity banner on Home (P0-2): move elsewhere card to top, replace empty-state hint, show "Signed in with ..." line. Tests: `email-sign-in.test.tsx`, `shell.test.tsx`.
4. Quick copy/i18n fixes: translate `g.role` (`Home.tsx:24`), `t('Loading…')` in router fallback, "TrekCents" in Unavailable, ISO date formatting, Join phone-link copy. Tests: `join.test.tsx`, `shell.test.tsx`.
5. Group header role chip + viewer line + disabled-while-role-loading (P0-3). Tests: `group.test.tsx`.
6. Global group status region (P0-4): move `notice`/`remindNote` to top sticky region. Tests: `group.test.tsx`, `repayment.test.tsx`, `settlement-requests.test.tsx`.
7. Votes banner at the top of Group (P0-5) with anchor to Requests. Tests: `requests-review.test.tsx`, `approval-states.test.tsx`.
8. Expenses list usability (P0-6): filters disclosure + chips, empty states, remove the fixed 480 px inner scroll on narrow screens. Tests: `group.test.tsx`.
9. Home: New group button + form placement on mobile, per-group balance, remove currency sectioning; navigate into new group after create. Tests: `shell.test.tsx`, `group.test.tsx`.
10. `/account` page: move name, methods, phone, delete, sign out; add header account menu; redirect `/link` `/recover` to it. Tests: `delete-account.test.tsx`, `link.test.tsx`, `recover.test.tsx`, `preferences.test.tsx`.
11. Group tabs (Overview / Expenses / People / Insights) as in-page tabs with URL hash (`#people`), no route changes, so deep links and tests keep working. Merge the three "People" lists into one. Tests: `members.test.tsx`, `group.test.tsx`.
12. Expense dialog: modal sheet, field reorder, required markers, `aria-invalid`, sticky Save, split hints, rate hint, photo thumbnail and "uploads after you save". Tests: `itemize.test.tsx`, `receipts.test.tsx`, `receiptTotalCheck.test.tsx`, `a11y.test.tsx`.
13. Settle-up redesign (grouped by you owe / owed, inline confirmation, "no money moves" note). Tests: `repayment.test.tsx`.
14. Expense detail view for viewers and row tap. Tests: `group.test.tsx`.
15. Help: hash deep links, contextual "?" links, video captions. Tests: `help.test.tsx`.
16. Remaining P2 polish (cues, icons, focus return, document.title, offline-disabled buttons).

Ordering rationale: steps 1-4 are copy-level and directly address the reported failure; 5-8 fix silent dead ends in the busiest screen; 9-11 restructure IA once the cheap wins are in; 12-16 refine individual flows.

## 6. Cross-cutting constraints checklist
- i18n: every new string via t(), add en keys + hi + te in webResources.json; there is a keyed-by-English format, so renaming an English string orphans existing translations: add new keys rather than editing in place unless updating all three.
- Do not add any server call on unauthenticated screens that varies by email; the "last used" memory is local only.
- Keep roles/ARIA: new tabs need `role=tablist` pattern or simple anchored sections with a skip nav; modals need focus trap (use existing `useDialog`).
- Keep feature-flag branches (`advancedSplits`, `receiptItemization`, `settlementRequests`, `recurringExpenses`) working in the new layout; each of them currently changes the form markup (`ExpenseDialog.tsx:137,288,295`, `Group.tsx:127,350,426`).
