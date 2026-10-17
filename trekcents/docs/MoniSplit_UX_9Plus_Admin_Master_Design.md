# MoniSplit UX 9+ & Admin Operations — Master Design Specification
## Product, UX, Architecture, Admin & Implementation Plan

**Version:** 1.0  
**Date:** 2026-10-17  
**Repository:** `dpchavali1/trekcents`  
**Baseline reviewed:** `main` at `2bdfbd1e02238fdf9edfeb76080f6915bfa769aa`  
**Audience:** Product owner, Claude/Codex, engineering, QA  
**Primary objective:** Raise MoniSplit mobile and web UX from ~8.7/10 to 9+ while keeping the product extremely easy to use, and introduce a safe internal administration/maintenance system without weakening privacy or financial-data protections.

---

# 1. Executive product direction

MoniSplit should not become a feature-dense expense spreadsheet.

Its product promise should be:

> **Stop entering expenses. Just share them.**

The experience should feel intelligent because MoniSplit removes repetitive work, not because it exposes more controls.

The design target is:

```text
payment happens
    ↓
user shares payment / screenshot / receipt
    ↓
MoniSplit understands what it safely can
    ↓
one compact review
    ↓
one tap
    ↓
group is correct
```

Everything else — search, exact splits, receipts, recurring expenses, history, approvals and settlement — should remain available, but stay out of the way until needed.

At the same time, MoniSplit now needs an internal operations surface. The current repository has feature flags, Worker diagnostics and audit concepts, but no dedicated admin application. Admin functionality must be designed as a **separate operational product**, not as hidden controls inside the consumer app.

---

# 2. Experience goals

## Mobile target

**Current:** ~8.7/10  
**Target:** **9.4/10**

Mobile should be the fastest place to:
- capture an expense
- understand what you owe/get back
- settle
- respond to an invite
- review a shared screenshot
- take a receipt photo

Mobile should minimize typing.

## Web target

**Current:** ~8.7/10  
**Target:** **9.2–9.4/10**

Web should be the best place to:
- review many expenses
- search and filter
- inspect receipts
- manage people
- resolve conflicts/approvals
- work with historical data
- administer a large trip/household

The web app should not merely look like a wide mobile screen.

## Admin target

Create a **safe internal operations console** that lets an authorized operator:
- understand whether MoniSplit is healthy
- investigate user support problems
- manage feature rollout
- manage problematic accounts/groups when justified
- review delivery/queue failures
- perform retention/cleanup operations
- inspect audits
- respond to deletion/support requests

without becoming a backdoor into private user content.

---

# 3. UX principles

### 3.1 Common case first

Equal split + one payer must remain the fastest path.

Advanced capabilities must use progressive disclosure.

### 3.2 Suggestions, never silent financial actions

MoniSplit may suggest:
- group
- category
- payer
- participants
- merchant
- amount
- receipt total
- likely duplicate

But financial state changes only after explicit user approval.

### 3.3 Show actions, not accounting jargon

Prefer:

> You owe Ravi ₹840

over:

> Balance: -₹840

Prefer:

> Ravi pays you $42.50

over:

> Net receivable +$42.50

### 3.4 Preserve user context

When users repeatedly make similar expenses, remember their choices locally where possible.

Do not force them through the same selections every time.

### 3.5 Errors must be recoverable

Every failure should answer:
1. What happened?
2. Was my data saved?
3. What can I do next?

### 3.6 Advanced power without advanced-looking screens

Power users should discover advanced controls.

New users should not be confronted with them.

### 3.7 Privacy is part of the UX

When local processing is a differentiator, say so in context:

> Read on this device

not only inside the privacy policy.

---

# 4. Mobile redesign

## 4.1 Home — make it actionable

Current Home already has MoniSplit, What's New, New group, Join with code, group cards and archived groups. It is functional, but Home should answer:

> **What needs my attention?**

Proposed hierarchy:

```text
MoniSplit                         ⚙

[ optional compact attention card ]

Your groups

┌─────────────────────────────┐
│ Chicago Trip                │
│ You get back $82.40         │
│ 3 payments to settle        │
│ Updated 12 min ago          │
└─────────────────────────────┘

┌─────────────────────────────┐
│ Family                      │
│ You owe $36.25              │
│ 1 payment to settle         │
└─────────────────────────────┘

[ + New group ]   [ Join ]
```

Group cards should show, when available:
- group name
- user's net position
- one concise settlement status
- recent activity indication
- pending action badge if relevant

Examples:

```text
You get back ₹2,350
2 people owe you
```

```text
You owe $42.50
1 payment to settle
```

```text
All settled
```

Avoid showing four or five statistics on each card.

### What's New

Do not permanently occupy prime Home real estate.

Rules:
- show only after a meaningful release
- dismissible
- automatically disappear after acknowledgment
- never displace urgent group actions

---

## 4.2 First-run experience

Mandatory sign-in increases acquisition friction.

The post-sign-in flow should be extremely short.

Target:

```text
Sign in
  ↓
What's your name?
  ↓
Create a group / Join a group
```

Do not show a multi-page tutorial.

Instead use contextual coaching.

Examples:

First group:
> Add the people you're sharing costs with.

First expense:
> Paid for something already? You can also share the payment screenshot to MoniSplit.

After first normal expense:
> Next time, share your bank or UPI confirmation and skip most of this form.

The product should teach itself through use.

---

## 4.3 Group screen — action first

The top of a group should communicate the user's current obligation.

Example:

```text
Chicago Trip

You get back $82.40

Ravi pays you     $42.50   [Remind]
Priya pays you    $39.90   [Remind]

[ + Add expense ]

Recent expenses
...
```

Or:

```text
You owe Ravi $42.50
[ Record payment ]
```

Do not make users mentally translate Paid / Share / Balance before they understand the result.

Detailed accounting can remain available lower on the screen.

---

## 4.4 Persistent Add Expense action

Keep expense creation easy to reach.

Preferred:
- persistent bottom action
- thumb-accessible
- not a tab bar
- clear `+ Add expense`

Do not force opening a More menu.

If Share-to-MoniSplit has a pending candidate, temporarily change the primary action:

> Review shared expense

with a small badge.

---

## 4.5 Expense form — progressive disclosure

The default expense form should visually contain only:

```text
Amount
What was it?
Paid by
Split with
Date
Category
Receipt
```

Advanced split options should live behind:

> Split options

or contextual split selection.

Foreign currency should appear only when the paid currency differs.

Several payers should appear only when selected.

Itemization should appear only after:
- receipt detected, or
- user explicitly selects By item.

### Form rule

The first viewport should never look like a tax form.

---

## 4.6 Smart defaults

Use current context to remove repetitive interaction.

Safe suggestions:
- last payer in group
- user's linked participant
- frequently used category for merchant
- recently used group
- participants used for the same merchant
- common date = today
- previously chosen split style

Do not auto-submit.

### Confidence rules

**High confidence:** prefill and visually mark a subtle suggestion.  
**Medium confidence:** show suggestion chip.  
**Low confidence:** do not prefill.

Example:

```text
Category
[ Transport · suggested ]
```

---

## 4.7 Share-to-MoniSplit — make this the hero interaction

For a high-confidence transaction:

```text
Royal Tea One
$31.44

Chicago Trip
Food
Paid by You
Split with Everyone

[ Add expense ]
[ Edit ]
```

Target:

**2–5 seconds from Share to Add** for a recognized normal transaction.

Do not open the complete expense form unless:
- amount ambiguous
- currency uncertain
- group uncertain
- payer not known
- duplicate warning
- transaction type is unusual

---

## 4.8 Multi-transaction screenshot

Current functionality should become a polished batch workflow.

```text
4 transactions found

☑ Uber              $22.18
☑ Starbucks           $8.40
☐ Netflix            $17.99
☑ Museum             $45.00

Chicago Trip

[ Review 3 ]
```

Then:

```text
1 of 3

Uber
$22.18
Transport

[ Add & next ]
[ Edit ]
```

Final:

```text
3 expenses added
```

Never silently batch-create without review.

---

## 4.9 Receipt UX

After attaching a receipt:

```text
Receipt total found: $82.40
Your amount: $82.40 ✓
```

Mismatch:

```text
Receipt total: $82.40
Entered amount: $28.40

Check the amount before saving.

[ Use $82.40 ]
[ Keep $28.40 ]
```

If itemization is enabled later:

> 6 possible items found — Split by item

Make it optional, never forced.

---

## 4.10 Empty states

Every empty state should provide one next action.

Bad:

> No expenses yet.

Better:

> No expenses yet.  
> Add the first one, or share a payment confirmation to MoniSplit.

Button:

```text
[ Add expense ]
```

---

## 4.11 Feedback and motion

Use restrained motion.

Recommended:
- subtle card insertion after Add
- short balance transition
- checkmark for successful upload
- smooth sheet transitions
- skeletons for web/cloud loading
- non-blocking OCR progress

Avoid:
- celebratory confetti
- bouncing buttons
- long animated transitions
- excessive movement of financial values

---

## 4.12 Mobile accessibility

Required before 9+:
- maximum OS font size
- TalkBack
- VoiceOver
- switch control / keyboard focus where applicable
- landscape sanity
- long Telugu/Hindi strings
- reduced-motion preference
- Android predictive back behavior
- accessible receipt image actions

Financial amounts must never be conveyed by color alone.

---

# 5. Web redesign

## 5.1 Web should be a workspace

Desktop group layout:

```text
┌──────────────────────────────────────────────────────────────┐
│ Chicago Trip                            You get back $82.40   │
├───────────────────────────┬──────────────────────────────────┤
│ Expenses                  │ Group summary                    │
│                           │                                  │
│ Search...                 │ Ravi pays you $42.50             │
│ [Food] [This month]       │ Priya pays you $39.90            │
│                           │                                  │
│ Oct 17 Uber       $22.18  │ [Record payment]                 │
│ Oct 17 Museum     $45.00  │                                  │
│ Oct 16 Hotel     $240.00  │ Spending                         │
│ ...                       │ category summary                 │
└───────────────────────────┴──────────────────────────────────┘
```

Suggested desktop proportions:
- main list: ~60–65%
- summary/context panel: ~35–40%

At tablet/mobile widths, collapse to one column.

---

## 5.2 Web header

Keep persistent access to:
- group name
- search
- Add expense
- people
- more

Do not overcrowd with every management action.

Management options belong in a secondary menu.

---

## 5.3 Search becomes a first-class tool

Desktop search placeholder:

> Search expenses, merchants, people…

Quick filters:

```text
This month
Food
Paid by me
Has receipt
Needs attention
```

Advanced filter drawer:
- date range
- amount range
- payer
- participant
- category
- receipt
- sync/status

Remember filters during the session.

---

## 5.4 Side-by-side expense/receipt review

When a receipt exists:

```text
┌──────────────────────┬────────────────────────┐
│                      │ Dinner                  │
│   Receipt image      │ $82.40                 │
│                      │                        │
│   zoom +/-           │ Paid by Siva           │
│   rotate             │ Split with 4 people    │
│                      │ Food                   │
│                      │                        │
│                      │ [Edit]                 │
└──────────────────────┴────────────────────────┘
```

For OCR mismatch:

```text
Receipt says $82.40
Expense says $28.40
```

Place the warning beside the amount.

---

## 5.5 Expense editor on desktop

Do not create one tall column.

Suggested:

```text
Basic
--------------------------------
Amount       Description
Paid by      Date
Category     Receipt

Split
--------------------------------
Everyone / Some / Advanced

Advanced ▼
--------------------------------
Currency / FX
Several payers
Exact / percentage / shares
Itemization
```

Only expose the advanced area when needed.

---

## 5.6 Keyboard productivity

For web 9+:
- `/` focuses search
- `N` opens New Expense when focus is not in a text field
- Escape closes dialogs
- Enter submits only when safe
- arrow-key navigation in menus
- visible focus state

These are optional accelerators, not required knowledge.

---

## 5.7 Browser performance target

Aim for:
- route interaction immediately after initial render
- expense filtering under ~100 ms typical
- smooth 1,000+ expense scrolling
- lazy-load OCR engine only when a receipt actually needs OCR
- lazy-load large management dialogs
- consider per-language chunks later if worthwhile

---

# 6. Shared mobile + web design system

Define consistent semantic components:

```text
Primary Action
Secondary Action
Quiet Action
Danger Action
Info Notice
Warning Notice
Error Notice
Success Notice
Status Badge
Money Summary
Person Chip
Suggested Value
Needs Attention
```

Use the same semantic language across phone and web.

Example statuses:

```text
Saved on this phone
Syncing
Synced
Needs attention
Waiting for approval
```

Do not invent slightly different phrases on each platform.

---

# 7. Product language

Use plain language.

Avoid, where possible:

```text
Net balance
Allocation
Participant
Revision conflict
Operation rejected
```

Prefer:

```text
You owe
You get back
Shared with
Someone changed this expense
Your change couldn't be saved
```

Domain terminology may remain in code.

---

# 8. Admin operations — product strategy

MoniSplit currently has **no dedicated admin console**.

Do not place admin controls into the normal mobile or consumer web UI.

Create:

> **MoniSplit Operations Console**

Recommended host:

```text
admin.monisplit.com
```

Preferred architecture:

```text
Admin browser
    ↓
admin.monisplit.com
    ↓
dedicated admin Worker/API surface
    ↓
same D1/R2 where needed
```

Do not expose admin functions through ordinary consumer callable names unless there is a strong reason.

---

# 9. Admin security model

Admin access is much more sensitive than user access.

## 9.1 Roles

### SUPPORT_READONLY

Can:
- look up account status
- inspect group membership metadata
- view sync/queue health
- view audit event metadata
- inspect feature state
- initiate no destructive actions

Cannot:
- view receipt images
- change group accounting
- delete accounts/groups
- change feature flags

### SUPPORT_OPERATOR

Adds:
- revoke compromised sessions
- revoke invite
- force push-token cleanup
- resolve operational support states

Still cannot change ledger amounts.

### OPERATIONS_ADMIN

Adds:
- manage feature rollout
- maintenance jobs
- retention operations
- group/account administrative deletion workflows
- controlled ownership repair

### SECURITY_ADMIN

Adds:
- credential/session investigation
- emergency account lockdown
- admin access management
- break-glass review

### SUPERADMIN / BREAK_GLASS

Avoid for ordinary operation.

If needed, require:
- strong MFA
- reason
- short-lived elevation
- second confirmation
- mandatory audit entry

---

# 10. Admin authentication

Do not reuse normal consumer email OTP alone.

Minimum recommended:
- Google Workspace / organization OIDC
- allowlisted admin accounts
- MFA enforced by identity provider
- server-side admin role table
- short session
- re-authentication for destructive operations

Admin identity must be separate from group roles.

A user being a MoniSplit group owner gives **zero** admin privileges.

---

# 11. Admin audit trail

Every admin action must record:

```text
admin uid
role
timestamp
action
target type
target opaque ID
reason code
free-text reason (limited)
before metadata
after metadata
request/correlation ID
```

Never allow an admin to erase their own audit entry.

Do not log raw receipt contents or expense descriptions merely because an admin opened a case.

---

# 12. Admin home dashboard

The dashboard should answer:

> Is MoniSplit healthy right now?

Suggested cards:

```text
API health
Database health
Receipt storage health
Auth failures
Email delivery
Push delivery
Pending sync operations
Needs-attention operations
Background cleanup
Feature flags
Recent deployments
```

Trend windows:

```text
Last 1h
Last 24h
7d
```

Avoid vanity metrics before operational metrics.

---

# 13. Admin support search

Support should be able to search by:
- exact email
- UID
- group ID
- invite ID
- request ID
- expense ID
- operation ID

Do not offer fuzzy global searching of expense descriptions.

Results should reveal only what is necessary.

Example account view:

```text
Account
--------------------------------
Status               Active
Email                s***@example.com
Created              Oct 12
Last sign-in          Oct 17
Auth methods          Email, Google
Native sessions       2
Web sessions          1
Groups                4
Pending operations    0
Push devices          1
Deletion state        Active
```

Mask email in normal support screens after search.

---

# 14. Account maintenance view

Admin functions:
- list active auth methods
- list session/device count
- revoke all sessions
- revoke one session
- view account deletion eligibility
- inspect account deletion failures
- lock account temporarily
- unlock account
- view linked group IDs/roles
- view retention state

Do **not** provide:
> Reset password

because MoniSplit has no password.

Do not provide a normal "Sign in as user" button.

---

# 15. No normal impersonation

Avoid admin impersonation as a default feature.

Instead build a **support snapshot** that returns privacy-reduced diagnostics:

```text
Group A
role: editor
local revision: 41
server revision: 43
2 pending operations
last sync error: ROLE_FORBIDDEN
```

not:

```text
Restaurant $82.40
Hotel $900
Ravi owes Priya...
```

If future debugging truly requires content access, use a break-glass workflow with explicit authorization and auditable temporary access.

---

# 16. Group maintenance view

Support/admin should see:

```text
Group ID
name (masked by default where appropriate)
currency
created date
member count
owner count
expense count
receipt count
next sequence
last activity
approval policy
feature-shape versions
```

Actions:
- revoke broken invite
- inspect membership state
- inspect ownerlessness
- inspect stuck change request
- trigger integrity check
- schedule group deletion
- cancel scheduled deletion

Do not directly edit individual expense amounts from the admin console.

If accounting repair is ever needed, use a dedicated auditable repair operation.

---

# 17. Group integrity checker

Create an admin-only read operation:

> Run integrity check

Validate:

```text
sum of participant balances == 0
expense payer exists
all split participants exist
safe integer bounds
supported split shapes
receipt metadata references valid group/expense
change-feed sequences are consistent
no active participant has conflicting claims
owner rules are coherent
no orphaned access rows
no impossible recurring occurrence references
```

Result:

```text
PASS
```

or structured issues:

```text
INTEGRITY-023
group_id: ...
entity_id: ...
repairable: false
```

Do not automatically repair by default.

---

# 18. Feature management console

The repository already has:

```text
FEATURES_ON
FEATURES_OFF
client defaults
remote kill switch
```

Build a controlled UI over this concept.

Feature screen:

```text
Feature                     Client default   Server accepts   Kill switch
--------------------------------------------------------------------------------
Smart Share V2              ON               n/a              OFF
Multi transaction           ON               n/a              OFF
Advanced splits             OFF              ON               OFF
Multiple payers             OFF              ?                OFF
Recurring                   OFF              ON               OFF
Settlement requests         OFF              ON               OFF
```

Admin actions:
- kill feature globally
- enable server acceptance in staging
- view deployment state
- compare production/staging
- view minimum compatible app version

Do not make production Worker variables directly editable from the browser without deployment controls.

Safer:

```text
request feature change
   ↓
validate
   ↓
audited deployment/config change
```

Emergency `FEATURES_OFF` may have a controlled fast path.

---

# 19. Release dashboard

Admin should know which version is live.

Show:

```text
Production Worker version
Staging Worker version
Current main commit
Latest Android versionCode
Latest iOS build number
minimum supported version
feature flags compiled into each binary
last successful CI
last deployment
database migration level
```

This should replace reliance on a stale manual status document for operational truth.

---

# 20. Maintenance jobs

Expose safe jobs:

```text
Receipt cleanup
Expired auth cleanup
Expired invite cleanup
Expired rate-limit cleanup
Stale push-token cleanup
Request sweep
Orphan metadata scan
Integrity scan
```

Each job should have:
- Dry run
- Execute
- last run
- rows scanned
- rows changed
- failures
- duration
- audit record

Never make arbitrary SQL available from the browser.

---

# 21. Support case workflow

Add lightweight internal cases.

Example:

```text
Case #MS-1021
User reports: cannot join trip
Linked account: ...
Linked group: ...
Reason: invite
Status: open
Operator: ...
```

Suggested categories:
- sign-in
- account recovery
- invite
- sync
- receipt
- notification
- deletion
- membership
- settlement
- other

Case notes should not encourage copying private expense content.

---

# 22. Account deletion operations

## User-account deletion

Normally self-service.

Admin may:
- inspect why it is blocked
- see unsettled groups
- see ownerless-group blockers
- provide support instructions
- schedule deletion only under an approved support/privacy process

## Whole-group deletion

Design a proper flow:

```text
Find group
↓
Request deletion
↓
show exact consequences
↓
reason required
↓
cool-off window
↓
delete D1 group state + R2 receipts
↓
audit result
```

Potential states:

```text
REQUESTED
SCHEDULED
CANCELLED
RUNNING
DONE
FAILED
```

Never have a one-click irreversible `DELETE GROUP NOW` on the initial screen.

---

# 23. Admin data privacy rules

Default admin console must not display:
- raw OCR text
- receipt images
- full expense descriptions
- exported CSV contents
- invite bearer tokens
- refresh tokens
- device secrets
- authentication codes

Where human-readable names are operationally useful, use masking or explicitly gated disclosure.

---

# 24. Admin architecture

Recommended new structure:

```text
trekcents/
  admin/
    src/
      App.tsx
      auth/
      routes/
      components/
      api/
      audit/
      cases/
      health/
      features/
      accounts/
      groups/
      maintenance/

  worker/
    src/
      admin/
        auth.ts
        access.ts
        routes.ts
        audit.ts
        health.ts
        accounts.ts
        groups.ts
        features.ts
        maintenance.ts
```

Prefer a distinct route namespace:

```text
/admin-api/v1/*
```

Recommended hostname:

```text
admin.monisplit.com
```

with strict origin rules.

---

# 25. Admin database additions

Recommended tables:

```text
admin_identities
admin_roles
admin_sessions
admin_audit
support_cases
support_case_events
maintenance_runs
account_locks
deletion_jobs
```

Optional later:

```text
release_registry
feature_rollout_history
integrity_findings
```

Do not mix admin role into the normal group `access` membership table.

---

# 26. Admin destructive action pattern

Every destructive action should use:

```text
preview
   ↓
confirm
   ↓
re-auth if high risk
   ↓
execute with idempotency key
   ↓
show result
```

Example:

```text
Revoke all sessions

This will sign the user out on:
2 phones
1 browser session

Reason:
[ Suspected account compromise ]

Type REVOKE to continue

[ Revoke sessions ]
```

---

# 27. Observability without analytics surveillance

MoniSplit currently intentionally avoids user analytics/tracking.

Do not destroy that advantage.

Good operational metrics:

```text
requests/min
error rate
p50/p95 latency
auth code delivery failures
push failures
sync retry rate
receipt upload failures
cleanup failures
number of accounts
number of active groups
```

Avoid:
- merchant surveillance
- individual spending profiles
- cross-group spending analytics
- advertising-oriented behavioral data

---

# 28. User support diagnostics

Add a user-visible:

> **Copy support diagnostics**

in Settings.

Example:

```text
MoniSplit 1.0.0 (Android / build 4)
Account: 71f…e4
API: production
Database schema: 17
Groups on device: 4
Pending operations: 1
Last sync: 2026-10-17 3:41 PM
Last sync result: success
Push registered: yes
Feature configuration: hash abc123
Diagnostic ID: ...
```

Never include:
- expense amounts
- descriptions
- participant names
- email
- receipt content
- invite token

This should reduce the need for invasive admin access.

---

# 29. Recommended phased implementation

## Phase 0 — UX/admin architecture audit

Before coding:
- map current Home/group/web layouts
- map existing feature flags
- map all support operations currently done manually
- identify all D1 entities involved
- identify dangerous admin actions
- identify current deployment/secret mechanisms
- verify latest Expo 58 APIs
- verify CI is green

Deliver an implementation plan and stop.

## Phase 1 — Mobile UX 9+

Implement:
- action-oriented group cards
- action-oriented group header
- improved empty states
- simplified expense composer
- confidence-driven Share review
- improved feedback/motion
- onboarding copy

No accounting-schema changes.

## Phase 2 — Web workspace

Implement:
- desktop two-column group layout
- persistent search/filter area
- side-by-side receipt/expense detail
- advanced editor disclosure
- keyboard/focus improvements

## Phase 3 — Admin foundation

Implement:
- admin.monisplit.com
- admin auth
- roles
- audit
- read-only health dashboard
- account/group lookup

No destructive controls yet.

## Phase 4 — Support operations

Add:
- session revocation
- invite revocation
- support cases
- diagnostic lookup
- group integrity check
- push/sync troubleshooting

## Phase 5 — Feature/release operations

Add:
- feature overview
- kill-switch workflow
- release registry
- migration version
- deployment status
- staging/production comparison

## Phase 6 — Maintenance/deletion

Add:
- scheduled group deletion
- cleanup jobs
- dry-run maintenance
- account lock
- retention jobs

Require stronger confirmation and auditing.

---

# 30. Acceptance criteria — mobile 9+

Mobile target is met when:
- a high-confidence shared payment can be added in <= 2 taps after MoniSplit opens
- normal manual expense entry does not expose advanced split complexity
- Home explains the user's financial position without opening a group
- user can record a suggested settlement directly from the group summary
- no common action requires hunting through More
- every cloud failure explains local-save status
- maximum text scale remains usable
- TalkBack/VoiceOver primary flows pass
- Hindi/Telugu layouts do not clip
- low-end Android remains responsive

---

# 31. Acceptance criteria — web 9+

Web target is met when:
- 1,000-expense group can be searched/filtered smoothly
- summary remains visible while browsing expenses on desktop
- receipt can be inspected beside expense details
- basic expense entry does not expose advanced controls unnecessarily
- full functionality works at 320px width
- keyboard-only critical workflows pass
- Chromium/Firefox/WebKit E2E passes
- largest supported text does not create horizontal scrolling
- major dialogs correctly trap/restore focus

---

# 32. Acceptance criteria — admin console

Admin v1 is acceptable when:
- consumer credentials cannot access admin API
- admin account requires organization-controlled authentication
- every admin mutation is audited
- support role cannot perform destructive actions
- admin cannot impersonate a user
- raw receipt/OCR content is not normally exposed
- account/group lookup works by exact identifiers
- sessions can be safely revoked
- invites can be safely revoked
- integrity checks are read-only
- maintenance actions offer dry-run
- no arbitrary SQL console exists
- admin app is not linked or discoverable in consumer navigation
- staging and production admin access are isolated

---

# 33. What not to build

## Consumer product

Do not add:
- many-tab bottom navigation
- AI chat assistant on every screen
- automatic financial mutations
- bank credentials
- SMS inbox reading
- global notification reading
- social feed
- gamification
- advertising

## Admin

Do not add:
- unrestricted SQL editor
- default user impersonation
- raw receipt browser
- arbitrary ledger editing
- plaintext token viewer
- bulk financial exports
- silent production feature activation
- admin role stored in normal group membership

---

# 34. Expected outcome

| Area | Current | Target |
|---|---:|---:|
| Mobile UX | 8.7 | **9.4** |
| Web UX | 8.7 | **9.3** |
| Supportability | ~5 | **9.0** |
| Operational safety | ~7 | **9.1** |
| Release management | ~7 | **9.0** |
| Privacy posture | 9+ | **9+ preserved** |

The admin system should improve operational capability **without reducing the privacy score**.

---

# 35. Recommended hero experience

Everything should support this demonstration:

```text
User pays
↓
Share screenshot to MoniSplit
↓
MoniSplit opens

Royal Tea One
$31.44
Chicago Trip · Food
Paid by you · Split with everyone

[ Add expense ]
↓
Done

You now get back $18.27
```

That is the experience users should remember.

---

# 36. Claude implementation handoff prompt

> Review the latest `main` branch of `dpchavali1/trekcents` and use `MoniSplit_UX_9Plus_Admin_Master_Design.md` as the target design. Read `trekcents/AGENTS.md` first and inspect the current implementation before proposing changes. Do **Phase 0 only** first: produce a precise gap analysis mapping each UX/admin requirement to existing code, affected mobile/web/Worker/D1 files, security/privacy implications, migration needs, test coverage and recommended delivery order. Do not rebuild existing functionality. Preserve the exact-money accounting engine, SQLite/outbox architecture, role authorization, app lock, Share-to-MoniSplit local-processing boundaries, feature kill switch, account-isolation design and Expo CNG/native constraints. For admin functionality, design a separate `admin.monisplit.com` application and `/admin-api/v1` server surface with separate admin roles and immutable admin audit logs. Do not add user impersonation, arbitrary SQL, raw-token viewing, SMS/notification scraping, bank access or automatic financial mutations. Stop after the audit and wait for approval before writing code.

---

# 37. Final product principle

The 9+ version of MoniSplit should feel more capable while appearing simpler.

The user should experience:

> **less typing, fewer decisions, clearer balances and faster settling.**

The operator should experience:

> **clear health, safe diagnostics, controlled maintenance and complete auditability.**

Neither should require compromising the privacy-first architecture that makes MoniSplit distinctive.
