# MoniSplit UX architecture review: IA and navigation

Scope: native app (Expo Router), read-only. Paths relative to /Users/dchavali/GitHub/trekcents/trekcents.
Overall: the two-screen model (Home, Group) with sheets is coherent. Shared primitives (Sheet, Skeleton, LoadError, EntryCard reused by the share/inbox flows, Home cards that lead with "your position") are good. The problems are in the pay-out step, a few navigation edges, and one overloaded screen.

## High

### H1. No in-app path to actually pay by UPI; "I paid" only records after the fact
- Evidence: src/features/dashboard/Dashboard.tsx:90-110 and 163-178 offer only "I paid" / "Confirm received" / "Request in app" / "Remind" on "Your next payment". UPI/Venmo/PayPal links are built only in `remind()` (src/features/groups/GroupScreen.tsx, `payLink`/`methodsFor`) and go inside a shared message text. Nothing in the app opens a UPI intent (the only `Linking.openURL` calls are support/privacy in SettingsSheet).
- Impact: for an India-first app the core job "settle up" has no pay step. The sender must leave the app, find the receiver's UPI ID elsewhere, pay, return and tap "I paid". The receiver's saved handle reaches the payer only if the receiver sends a Remind message.
- Fix: on "You pay X", add a primary "Pay X via UPI" button when the receiver's handle is known (or a "Ask X for UPI ID" fallback). It opens `upi://pay?...` using `payLink`, then returns to the same "I paid?" confirm sheet. The handle can ride the existing participant claim flow or the reminder. Keep "I paid" as the secondary.

### H2. The "who owes whom" block can sit below up to ~8 stacked notices on the Group screen
- Evidence: src/features/groups/GroupScreen.tsx:471-566. Above `dashboardPart('top')` (line ~560) render in order: `notice`, recurring due, `WhoAreYou`, claims waiting, one Notice per `ownerConfirmables`, revoked, viewer note, one Notice per `incoming` request, two CoachHints. The freshness line, a status badge and the people/currency line come first (about 445-465).
- Impact: a group with a few open requests pushes the balance hero and "Your next payment" off the first screen. The same item appears in several places: Requests in the action strip (line ~421), Requests in More (~655), per-request Notices, and "Confirm received" inside the Dashboard card. There are no priorities or caps.
- Fix: put one "Needs your attention (n)" card above the dashboard. It lists items collapsed with a single most-urgent row, and opens Requests for the rest. Move the balance card first. Keep one entry point per item.

### H3. Group load failure is labelled "This group isn't on this phone", with the shared `LoadError` unused
- Evidence: src/features/groups/GroupScreen.tsx:195-212. `data.error` and `!d` share one branch whose heading is always "This group isn't on this phone", with the raw `error.message` as body. Home uses `LoadError` (HomeScreen.tsx:188). The loading branch (lines 195-199) has no Back control.
- Impact: a transient SQLite or read error tells the user their group is gone, which is alarming for money data. The raw error text is shown. On iOS the screen has no visible back during a slow load.
- Fix: split the two cases. For `data.error`, use `LoadError` with "Couldn't open this group" plus Retry and Back. Keep the "not on this phone" copy only for `!raw`. Render the Back row in the loading branch too.

## Medium

### M1. Scan bill is 4 taps and a fixed 400 ms timer from Home, 3 from a group
- Evidence: Home Add expense (HomeScreen.tsx:159) opens the capture sheet (267-295), then "Scan bill" calls `addIn` which pushes `/group/[id]?scan=1`. GroupScreen's skeleton loads, then EntryCard opens, and `setTimeout(() => setSheet('scan'), 400)` (src/features/expenses/EntryCard.tsx:102) opens PhotoSheet, and Camera is a further tap. In a group: Add expense (GroupScreen.tsx:573) then the photo button then PhotoSheet then Camera.
- Impact: the most frequent India job ("bill arrived, split it") takes several taps and a stacked sheet-in-sheet-in-sheet flow. The 400 ms delay is a workaround for nested-Modal behaviour (also noted in the Sheet comment about a second Modal landing behind the first on Android), so it can misfire on slow devices.
- Fix: give Home's capture sheet a direct "Camera" action that opens the camera first and routes to the group's entry afterwards. Replace the timer with an `onShow`/`onLayout` signal from the parent Sheet. Remember the last used group so the destination chip row is rarely needed.

### M2. Home "Add expense" is the page's primary button but is a dead end with no group
- Evidence: HomeScreen.tsx:159 renders it always (secondary tone when `!hasGroup`); the sheet then shows only a Notice "Create or join a group first" (270-274) plus Paste/Inbox buttons (292-293).
- Impact: a first-run user taps the largest-labelled action, opens a sheet, and is told to go elsewhere: two taps wasted and no link to the fix.
- Fix: when `!hasGroup`, hide the button or make it open Create group directly. Put "Create group" and "Join" buttons in that Notice.

### M3. Silent default group for Scan/Enter from Home
- Evidence: HomeScreen.tsx:101-102 (`dest = ... ?? scanTargets[0]`) and chips at 276-287; the `/scan` quick action (src/app/scan.tsx:17-24) uses the recent group only when `targets.length > 1` and falls to Home otherwise.
- Impact: with 2+ groups the first pinned group is preselected without emphasis; a rushed user can add a bill to the wrong group. The two routes (Home sheet vs `/scan`) pick the group by different rules.
- Fix: share one "default group" rule (last-added-to, else pinned first) via `readRecentGroup`, and show the chosen group's name on the Scan button ("Scan bill into Goa trip").

### M4. Push-notification tap always `router.push`es a group, and can run before the navigator exists
- Evidence: src/features/app/AppData.tsx:292-297 calls `router.push({pathname: '/group/[id]'})` after an async `v2OpenPushRef`. The listener lives in AppDataProvider, which wraps the gates and Navigator (src/app/_layout.tsx:75-87).
- Impact: tapping a notification while already inside the same group stacks a second Group screen (Back then shows the same group again). On cold start with the sign-in or lock gate showing, the push can fire before `<Stack>` is mounted. I did not reproduce this; verify on device.
- Fix: use `router.navigate`/`replace` to dedupe on the same `id`, and queue the target in a ref until the Navigator reports ready (or route through a `/open/[ref]` screen that resolves the ref itself).

### M5. Invited friend sees no context until after the sign-in gate, and the https link needs an extra hop
- Evidence: src/app/_layout.tsx:75-87 (SignInGate wraps Navigator, "cannot be dismissed", SignInGate.tsx header). `join/[token].tsx` redirects to Home and opens JoinSheet (src/app/index.tsx:6-7, HomeScreen.tsx:42). Invite links are https (src/domain/joinInput.ts:10-14) served by worker/src/joinPage.ts, which hands off to `monisplit://`. No app-link or universal-link configuration was found (android manifest `autoVerify="false"`, no assetlinks/AASA).
- Impact: a new invitee taps a chat link, lands on a browser page, taps "Open in MoniSplit app", then must complete the email-code sign-in with no mention of which group they are joining (the group preview only appears after the gate). Drop-off is likely at that gate.
- Fix: show "You're joining {group}" on the sign-in gate when a join token is pending (a preview call needs no auth in `previewInvite`; confirm). Consider verified app links so installed users skip the web page.

### M6. Group "More" sheet is a flat list of up to 13 equal-weight buttons, including destructive and duplicate actions
- Evidence: GroupScreen.tsx:638-670. Items: report, Add person, Share and export, View-only links, categories, recurring, Requests (duplicate of the action strip), approval toggle, rename, transfer owner, "Take over as owner" (immediate action, no confirm, line 668), "Leave group" (danger). Share entry points are also on the Dashboard ("Share trip wrap-up", Dashboard.tsx:269, and trip PDF).
- Impact: four overlapping "share/report" doors (report, export, view-only links, wrap-up/PDF); the destructive and ownership actions sit next to benign ones with the same style; a mis-tap on "Take over as owner" sends a request immediately.
- Fix: group into labelled sections (Money and reports / People / Group settings / Danger zone); fold "Share and export", report links and wrap-up into one "Share and export" screen with a pill per format; confirm "Take over as owner".

### M7. GroupScreen is one 808-line component with ~15 sheet states split across an enum and a dozen separate booleans/objects
- Evidence: GroupScreen.tsx:91-120 (`sheet` enum plus `remindFor`, `template`, `occurrence`, `membership`, `shareEarlier`, `repay`, `openExpense`, `entryOpen`).
- Impact: any two can be set at once (for example `sheet === 'people'` with `shareEarlier`, handled by an ad-hoc `!shareEarlier` guard at ~line 757). Android back and Modal stacking issues are managed per case (the Sheet comment mentions Modal-behind-Modal). Home already uses the cleaner single `Open` union (HomeScreen.tsx:35).
- Fix: use the same single discriminated union (`{kind:'repay', row}`...) for all group overlays and split the group data load and notice banners into hooks/components. Do this before adding any further group sheet.

## Low

### L1. Back affordance differs per screen
- Evidence: Group has a top-left Back (GroupScreen.tsx:~455-470); Inbox puts a quiet "Back" button at the bottom of the scroll (src/features/inbox/InboxScreen.tsx:92); Paste and Inbox Review use bottom "Back to Inbox"/"Done" buttons (PasteScreen.tsx:108-110, InboxReviewScreen.tsx:83). `router.replace('/inbox')` there rewrites history, so Inbox then Review then "Back to Inbox" leaves Inbox twice in the stack.
- Fix: one `ScreenHeader` component (Back, title, optional action) used by all stack screens; use `router.dismissTo`/`back` rather than `replace`.

### L2. Inviting takes three taps; the link is not created until asked
- Evidence: Invite (GroupScreen action strip) then "Create invite link" (src/features/groups/InviteSheet.tsx:43) then "Share link". Link creation has side effects, so the choice is defensible, but a sheet that opens straight to a ready link with Share as primary would save a tap for the most common growth action.
- Fix: auto-create on open (reuse the last unexpired link) and make Share the primary button.

### L3. "Getting the latest people for this group…" has no retry or time-out copy
- Evidence: GroupScreen.tsx:566. If the sync never delivers, the group shows only a static notice with no balances. The freshness line (~line 449) can say "Could not refresh", but there is no retry action.
- Fix: show a "Try again" button after ~10 s, wired to `app.sync()`.

### L4. Rename is only reachable under `shared && !revoked` in More
- Evidence: GroupScreen.tsx:660-668 sits inside the `shared` block. A phone-only (local) group, which the code supports (`LOCAL_UID`), has no rename.
- Fix: show Rename whenever the user may edit.

### L5. Settings is a 636-line Sheet acting as a screen with its own internal navigation
- Evidence: src/features/settings/SettingsSheet.tsx:370 (`section` state with `onBack` inside a Sheet), help/about/QR pages inside it.
- Impact: Help and Settings pages cannot be deep-linked or restored; the Home `help` hint is passed as a prop (HomeScreen.tsx:35, 155) instead of a route.
- Fix: make Settings a `settings/` stack route with sub-routes (help/[topic], about), keeping the Sheet for short pickers only.

### L6. Tab-less Home carries seven peer entry points
- Evidence: HomeScreen.tsx:145-174: settings icon, update banner, what's new, tip card, Add expense, Inbox, New group, Join, My spending, then the list. Primary actions plus a New group/Join row plus cards compete for the first screen.
- Fix: collapse New group and Join into one "+ Group" menu (kept in the empty state) so the first screen shows the Add expense button and the group cards.

## Not found / checked OK
- Deep links: `monisplit://join/<token>` goes through `join/[token]` to Home with the Join sheet pre-filled, then an explicit tap (src/app/join/[token].tsx), with Home keyed on the token so a second link re-initialises (src/app/index.tsx:7). Good.
- Share intent and quick actions: `+native-intent.ts` maps `expo-sharing` to `/share` and allowlists scan/paste/inbox. Good.
- Empty, loading and error states on Home, Inbox and Personal spending use shared Skeleton/LoadError. Good.
