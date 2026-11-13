# Home redesign: information architecture (2026-11-12)

Scope: Home only (src/features/groups/HomeScreen.tsx and children). Not re-proposed: "Group" naming, keep .00, UPI local, app share link-only, design-review M2 (dead-end Add expense with 0 groups), M3 (named default group), L6 (collapse New group/Join) are already accepted; this doc builds on them and says where they land.

## How Home is actually used
1. Returning, 80% of opens: "who owes what, do I need to act?" Read-only glance, then open a group.
2. "I just paid for something": add an expense. The group matters more than the form.
3. Settle/remind: lives inside a group; Home only needs to point there.
4. New user / invite link: create or join. Needed rarely after day 1.

Today the first screen (~700px) is spent on: header, tip card, 3 stacked button rows, a heading, a freshness line, then ONE card. Frequency order is inverted: rare actions (New group, Join) sit above the content people open the app for.

## Data available (HomeGroupCard, src/data/groups.ts:16, no backend work)
groupId, name, currencyCode, role, revoked, archived, pinned, addedAt, peopleCount, totalMinor, latest{description, expenseDate}, myBalanceMinor (null if not linked), settlement{toPay,toReceive}, pendingCount (unsynced), attentionCount (sync failures, NOT payments to confirm). Also on Home already: inbox count (captures.count), feed freshness (useFeedFreshness), recent group (readRecentGroup), tips/what's-new/update stores.

Not on the card: payments awaiting MY confirmation, last-activity timestamp (only latest.expenseDate, a date), unread/new-since-last-seen. See "Needs data-layer change" at the end.

Currency caveat (global app): balances are per group currency. A single "net across groups" number is only valid when all groups share one currency. Never sum across currencies; show one line per currency (max 2 lines + "+N more").

## Ranked changes

### 1. Summary strip at the top: "Across your groups" (HIGH value, small)
Directly under the header. Computed client-side from cards where `myBalanceMinor != null && !revoked && !archived`, grouped by currencyCode:
- `You are owed INR 4,200` (good) / `You owe INR 1,150` (bad) / `All settled`. Two currencies: two lines. 3+: top 2 by magnitude then "+1 more currency".
- Second line: "across 3 groups" and tap target = scroll to list (or no-op; keep it non-interactive v1).
- Hidden with 0 groups, or when no card has a balance (all unlinked). Replaces the huge per-card number as the first thing the eye lands on.
- Files: new src/features/groups/HomeSummary.tsx; pure helper `summarizeBalances(cards)` next to homePosition.ts (unit-testable); HomeScreen.tsx.

### 2. Demote the three-row button block; one primary action (HIGH)
- Remove "+ New group", "Join with code", "My spending" as standalone full-width buttons.
- Header right side: [+] menu icon (New group, Join with code) and settings gear. In the 0-group state they come back as the two primary buttons (empty state, see wireframe).
- "My spending" is analysis, not an action: move to a quiet text row below the summary strip ("My spending  >") or into the summary strip as its tap target. Needs ≥1 group (already gated by hasGroup).
- Add expense: see 3. Inbox button appears only when pending>0, inside the attention list (change 4), not beside Add expense.
- Files: HomeScreen.tsx (header, button rows ~155-175); components/ui IconButton exists (use icon "plus"; a small menu = reuse the Sheet options pattern already used for card options); i18n keys only reused.

### 3. Add expense: make the destination explicit, per group (HIGH)
Ambiguity is real with 2+ groups. Proposal:
- 1 group: Home "Add expense" goes straight to that group's add flow (today it already does; keep the sheet only for Scan vs Enter choice, which #184 added). Label: "Add expense".
- 2+ groups: the Home button stays but its label names the target: "Add to Goa trip" with a small "Change" affordance (a chip row in the existing capture sheet already exists: reuse). Target rule = last-added-to (readRecentGroup), else first pinned, else most recent activity. This is M3, applied to the button label, not only the Scan button.
- Also add a per-card quick "+" on each group card (right of the ⋯ menu, 48dp) that opens that group's add flow directly. This is the most unambiguous path for 10+ groups: the group is the context. Home-level button then becomes a shortcut for the usual group.
- Position: the Add button is a sticky bottom bar (above safe area) rather than in scroll, so it stays reachable with long lists and removes ~64px from the top. Option B if bottom bar rejected: keep inline, directly below summary strip.
- Files: HomeScreen.tsx (capture sheet 267-295, `dest`), GroupCard.tsx (new onAdd prop), readRecentGroup in share/state.

### 4. "Needs your attention" band (HIGH value, small data work for part of it)
Single compact list, max 3 rows + "See all", ranked, above the group list and below the summary. Row = one line + chevron, tap opens the relevant group/inbox:
1. Sync needs attention (sum of attentionCount; exists today per card).
2. Inbox: "N items saved for later" (exists: inboxCount).
3. Payments to confirm / unanswered (NEEDS DATA, see end).
4. Pending upload (pendingCount): only when offline is not the explanation (see 8).
Hidden when empty. Per-card StatusBadge stays but only for that card.
- Files: new HomeAttention.tsx; HomeScreen.tsx; reuse StatusBadge text.

### 5. Single slot for tip / what's new / update (MEDIUM)
Today up to three can stack (UpdateBanner + WhatsNew + Tip; TipCard already yields to WhatsNew and coach). Make it strictly one slot, priority: Update (only if mandatory/available and not snoozed) > What's new > Coach hint > Tip.
- Placement: UNDER the group list's first screenful? Recommendation: tip goes at the bottom of the list (after the last card, before archived), update banner as a thin one-line bar under the header (no card chrome), What's new stays a dismissible card but only after the first group card. New users (0 groups) see no tip at all (already so: `when={hasGroup}`).
- Tip card shrinks to one line + "Show me how", with the close icon replacing "Got it" (remove the redundant second button row; saves ~48px). 
- Files: HomeScreen.tsx (order), TipCard.tsx (layout, dismiss), UpdateBanner.tsx (thin variant), WhatsNewCard.tsx.

### 6. Group card hierarchy (HIGH, fixes the wrapping number)
Problem: headline at fontSize.title/weight.hero ("You get back USD 707.76") wraps; text label and amount are fused, so size is wasted on words.
New card, top to bottom:
1. Row: avatar, name (bold, 1 line ellipsis), [pin glyph if pinned replaces the "Pinned" text line], right: + and ⋯.
2. Sub line (small, muted): "4 people · USD · Latest: Bills, yesterday" (one line, ellipsis; latest merges here so the card loses a row).
3. Balance row, split: small colored label left "You get back" and large amount right-aligned or beneath: `USD 707.76` in title size, `numberOfLines=1` + `adjustsFontSizeToFit`. Label + status ("3 people owe you") in small text on one line. Never put the verb and the amount in the same big string.
4. Total moves to the footer line, muted: "Group total USD 975.64" (only shown if no balance, else small right-aligned in the sub line). Total is least important daily.
5. Status badge only when not SYNCED (unchanged). Revoked unchanged.
Settled groups (`bal === 0`): collapse to a compact one-line card (name, "All settled", check glyph), no big number.
- Needs i18n: new strings "You get back", "You owe", "Group total"; replace positionLines headline with {label, amountMinor, tone, status} (homePosition.ts + its test). Keep existing a11y label composed in full.
- Files: GroupCard.tsx, homePosition.ts (+ test), theme tokens only.

### 7. List ordering, many groups, settled (MEDIUM)
Order: pinned first (exists) > groups where I owe or have attention > groups where I'm owed > settled > no balance (unlinked). Within a bucket, most recent `latest.expenseDate`, then addedAt. Computed client-side from the card fields.
- Sections only at 6+ groups: "Active" and "Settled" (collapsed by default, count shown), plus existing Archived. Under 6 groups: flat list, no section headers.
- Search appears at >4 (exists). Raise to >6 once the compact settled rows land; keep sticky? No: leave scrolling.
- Remove the "N groups" count next to the heading (low value) and the always-on "Group list updated 6:37 PM" line (see 8).
- Files: HomeScreen.tsx (sort + sections), new pure `sortHomeCards` in homePosition.ts or groups helpers (+ test).

### 8. Loading / offline / error states (MEDIUM)
- Loading: keep Skeleton but shape it like 2 cards.
- Freshness line: show only when stale or failed ("Showing saved groups · last updated 6:37 PM", warn tone); drop "Group list updated ..." on success and drop "Checking for group updates..." (use a thin top progress/refresh indicator or pull-to-refresh instead).
- Offline: single banner "Offline: changes are saved on this phone" replaces per-group Waiting badges as the explanation; Waiting badges then only appear when online (real stuck uploads).
- Error: keep LoadError with retry; do not hide the header/actions on error.
- Files: HomeScreen.tsx, useFeedFreshness.ts (expose `stale`), Notice from ui. Connectivity signal: reuse whatever feedHealth derives from; no new native module if feedHealth.failed suffices (v1).

### 9. Empty state, 0 groups (MEDIUM)
No summary, no tip, no Add expense (M2 accepted). Two equal-weight cards: "Create a group" (primary button) and "Join with a code" (secondary), the promise line, then "Try with a sample group" (existing offerSample) as a text link. Join is as likely as create (invite link first-run), so it must be a visible button here, not only in the menu.
- Files: HomeScreen.tsx empty block (~196-203).

### 10. Tail: archived, revoked
Keep archived section collapsed at bottom. Revoked cards sink to the end of active (below settled) so they do not occupy the prime slot.

## Wireframes (text)

### 0 groups
```
[logo] MoniSplit                          [gear]
(update bar, only if available)
+------------------------------------------+
| Split costs with people you trust        |  (promise line)
| [ Create a group          ] primary      |
| [ Join with a code        ] secondary    |
| Try with a sample group   (link)         |
+------------------------------------------+
```

### 1 group
```
[logo] MoniSplit                  [+] [gear]
You are owed USD 707.76     (summary strip; "across 1 group")
My spending >
Needs attention (only if any)
  Inbox: 2 items saved for later        >
Your groups
+------------------------------------------+
| (G) Goa trip                    [+] [...] |
| 4 people · USD · Bills, yesterday        |
| You get back          USD 707.76         |
| 3 people owe you   Group total USD 975.64|
+------------------------------------------+
[ Add expense ]            (sticky bottom)
(tip as thin one-line row below the card)
```

### Many groups (10+)
```
[logo] MoniSplit                  [+] [gear]
You are owed INR 4,200 · You owe USD 35  (per currency lines)
My spending >
Needs attention  (max 3 rows, "See all")
[ Search groups ]
Pinned/Active
  card (pinned) / card (I owe) / card (owed) ...
Settled (6)  v   (collapsed, compact one-line rows)
Archived (2) v
[ Add to Goa trip  · Change ]   (sticky bottom)
```

## Implementation order
1. Card hierarchy (6) and summary strip (1): biggest visible win, pure client.
2. Button demotion + header menu (2) + empty state (9) + one-slot cards (5).
3. Sorting/sections (7) + states (8).
4. Add destination + per-card + (3), sticky bar.
5. Attention band (4) after data work.

## Needs data-layer change (flag)
- Payments awaiting my confirmation (owner-confirm PR #116, unjoined-receiver #165): HomeGroupCard has no field. Add `needsMyAction: number` to HomeGroupCard computed in groups.homeCards from locally synced payments (client data layer, no worker/backend change if payments are already in the local DB; verify). If not local, needs a worker endpoint.
- "Last activity" for ordering beyond expenseDate (e.g. last payment/edit time): only if sort by recency proves wrong; not required for v1.
- Cross-currency total: needs FX rates; do not build. Per-currency lines only.
- Everything else above (summary, sorting, sections, card layout, states, one-slot cards, per-card add) uses existing fields.

## Tests / i18n
Update homePosition tests, HomeScreen e2e testIDs (capture, new-group, join-group, my-spending move: keep testIDs on the new controls). New strings need hi/te review.
