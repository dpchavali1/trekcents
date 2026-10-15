# Identity and expense attribution design

Status: proposed architecture; no application behavior changed.
Date: 2026-10-15. Revised 2026-10-15 after a code review of current behavior.

## Decision

Give every account an immutable account ID. Treat login methods, devices, sessions, group memberships, and group participants as separate records. Bind them explicitly and enforce their relationships on the server and in storage.

Names are labels. A device is a way to access an account. A group participant is an accounting party within one group. None of these independently establishes who controls an account or who actually paid an expense.

The default policy should prevent unilateral identity claims and prevent another person’s unconfirmed expenses from becoming confirmed obligations. Offer narrowly scoped delegation only when the affected account explicitly chooses it.

This establishes account control and consent, not legal identity or proof that a purchase happened. Compromised credentials and people approving incorrect information remain possible. The product must say “account confirmed” rather than implying government identity verification.

### Scope

This document covers two separable pieces of work:

- **Identity isolation:** accounts, credentials, devices, sessions, participant bindings, environment and account partitioning, and the immediate protections. This is what prevents identity mixups between users, groups, and devices. It must not wait on the consent work.
- **Expense consent:** proposals, per-allocation approval, and delegation (“Expense entry and confirmation”, release phase 4). This is a separate product decision with its own UX cost. Isolation does not depend on it, except that no role may consent on behalf of an account that has not been linked to a participant.

## Current implementation and changes required

| Current behavior | Proposed behavior |
| --- | --- |
| Current behavior | Proposed behavior |
| --- | --- |
| `devices.uid` also serves as the principal account identifier; each uid has one device secret, and recovery replaces it, signing out the previous phone | Separate `accounts`, device registrations, and sessions; preserve existing UIDs as account IDs during migration |
| Web linking and recovery invoke identity merge logic, which picks the winning row automatically (the phone or recovered account) and can promote the survivor to owner (`webauth/merge.ts`) | Adding a device or recovering access creates/revokes credentials for the same account; consolidation is a separate operation and never raises roles |
| Recovery runs as whatever identity the phone already stores and merges that identity’s memberships, claims, and votes into the recovered account; the local wipe runs only after the server commits (`src/data/cloud.ts` `recover()`, `SettingsSheet.tsx`) | Recovery always starts from a fresh, empty identity; the local wipe and identity swap are a single recoverable step |
| Participant self-claims are immediate when claim approval is off, which is the default; owners self-claim immediately even with approval on; viewers can self-claim | A participant claim requires recipient acceptance and independent authorization by an owner or already approved targeted invitation; viewers cannot claim |
| A participant whose bound account left or was removed can be claimed by any member, including its history (`groups.ts` `assertFree`) | An ended binding blocks new claims until the history-review step for that participant is complete |
| Owner assignment can immediately link another user to a participant | Owner assignment is a proposal; the recipient must accept |
| Participant-bound invites are single-use bearer tokens: whoever redeems first becomes that participant (`invites.ts`); seed scripts print such links valid for up to 720 hours | Participant-bound invites carry a recipient constraint and require that account’s authentication and acceptance |
| Ordinary expense creation allows an editor to choose another payer (repayments already require receiver confirmation) | Record the author separately; require the named payer’s confirmation and affected accounts’ consent before confirmation |
| The group owner consents on behalf of participants without a linked account (`approvals.ts`) | Nobody consents for an unlinked participant; their entries stay provisional until the account joins and reviews them |
| Account deletion promotes the longest-standing editor (or anyone) to owner; an inactivity rule allows ownership takeover (`membership.ts`) | Ownership succession is explicit and audited; a role increase never grants consent authority over other participants |
| Groups, participants, expenses, and sync cursors share one local database not scoped by account; the outbox and local receipts already carry a uid | Every local database and associated file/cache namespace belongs to one environment and account |
| Staging and production builds share bundle ID `com.trekcents.app`, database `trekcents-v2.db`, and the stored identity key; access tokens carry no issuer, audience, or environment claim | Separate app IDs per environment or storage keyed by `environment_id`; tokens carry and are validated against an environment claim |
| Push tokens are keyed by FCM token, last registrant wins; unregister on reset is fire-and-forget, so a failed call leaves the old account’s notifications on the device for up to 90 days | The server unbinds the token when an identity is reset or a session ends; tokens are bound to a session |
| 8-digit link and recovery codes are rate limited per uid and per IP only; anonymous uids can be minted at 20/hour/IP | Each live code has a global attempt budget and lockout; a short code alone never authorizes linking |
| Signed receipt URLs recheck the issuer’s access, not the requester’s, for 5 minutes | Receipts are served to the requester’s authorized session, or via signed URLs with a documented maximum TTL accepted as residual risk |
| Share-to-app items addressed to another account are deleted | Items never transfer between accounts; deletion is acceptable, quarantine optional |
| Seed script production guard matches only `monisplit.com` (prod also serves `workers.dev`); `WEB_AUTH_MODE=mock` allows sign-in as any email | Seed tooling and mock auth refuse to run against any production origin or worker |
| Exports resolve participant IDs to display names | Include group and participant identifiers, binding provenance, and confirmation status; disambiguate names in the UI |

Relevant implementation: `worker/src/auth.ts`, `worker/src/jwt.ts`, `worker/src/webauth/{identity,link,recovery,merge,principal,google}.ts`, `worker/src/{groups,invites,membership,expenses,access,approvals,receipts,push}.ts`, `src/data/{db,cloud,syncCursor,push,shareInbox}.ts`, `src/features/app/AppData.tsx`, `src/features/sharing/exportModel.ts`, and `scripts/seed-test-group.ts`.

## Identity model and invariants

| Record | Identity and purpose |
| --- | --- |
| Account | `account_id`: immutable, opaque, never reused; state is provisional, active, locked, or tombstoned |
| Login method | Unique `(issuer, subject)` or passkey credential; belongs to exactly one account |
| Device registration | `device_id`: one registration per (installation, environment, account profile), with independent revocation; never shared across accounts, even when one installation holds several isolated profiles |
| Session | `session_id`, `account_id`, optional `device_id`, expiry and revocation state; no shared device secret between phones |
| Membership | Unique `(group_id, account_id)` with role, status, revision, and optional active participant binding |
| Participant | `(group_id, participant_id)`: a stable accounting party; may initially be a placeholder without an account |
| Participant binding | Immutable binding ID, account, participant, approval evidence, revision, start/end times, and assurance state |
| Expense revision | Stable expense ID, group, author account, session/device provenance, payer and split participant IDs, binding versions, and approval evidence |

Required database constraints:

- At most one active account binding for a participant, and one active personal participant per account in a group.
- A binding references a membership and participant in the same group using composite foreign keys. Pending claims do not occupy the active binding slot.
- Every payer, split allocation, repayment party, receipt, category, and recurring template references its owning group. Normalize expense party references into relational rows so these constraints do not depend only on JSON validation.
- Each login method belongs to one account. Email text, names, avatars, and contact-book entries never join records automatically. The server never preselects a placeholder for a joining account by name or contact similarity; the UI may suggest one, but binding happens only through the explicit flow.
- A push token is bound to at most one session at a time. Registering it for one account atomically removes it from any other.
- Ended memberships and bindings remain in history; account deletion tombstones or pseudonymizes references under the retention policy rather than assigning their IDs to another person.
- Keep one authoritative binding table. Any compatibility `claimedByUid` or linked-participant field is a derived projection, updated transactionally, never a second writable source of truth.

An account can have memberships in many groups. That does not authorize cross-group reads, combine participants, or expose the account’s other groups to fellow members.

## Account creation and sign-in

### Decision: verified sign-in is mandatory for cloud use

“Verification” here means proving control of the same account, not real-world identity. The app does not do government ID or selfie checks; that adds cost, privacy, and legal burden without preventing identity mixups.

Every account that creates or joins a shared cloud group, on mobile or web, must have at least one verified login method:

- **Sign in with Google**, or **Sign in with Apple** on iOS (check App Store guideline 4.8 before review whenever Google sign-in is offered there).
- **Email one-time code** to a verified address.

Local drafts can remain anonymous; the sign-in step is required at the point of creating or joining a cloud group, as one short step in the invite flow. Anonymous device-only identities no longer create cloud accounts. This removes the need to merge an anonymous device identity into a real account later, which is the root of the current automatic-merge, recovery-code, and link-code risks.

A login method is how an account signs in, not what it is. Groups, memberships, and bindings reference the immutable `account_id`, never an email address or provider subject. Changing the account’s email keeps all history; two accounts with matching email text are never combined automatically.

Credential strength, strongest first:

| Method | Role in this app |
| --- | --- |
| Passkey (WebAuthn) | Preferred credential once available: phishing-resistant, domain-bound, synced through iCloud Keychain / Google Password Manager so it survives a phone change |
| Sign in with Apple / Google | Mandatory-baseline option; provider supplies a verified email and stable subject |
| Email one-time code | Mandatory-baseline option and fallback; inbox control equals account control |
| SMS code | Not used as a primary method (SIM swap, number reassignment) |
| Password only | Not offered |

After sign-up, offer to create a passkey; once one exists it becomes the default sign-in on both app and web. Multiple passkeys can belong to the same account. A synced passkey is an account credential, not a unique device identifier. A new phone signs in with a synced passkey or Apple/Google, with an email code as fallback, and lands in the same account with no merge.

Recovery is never weaker than the strongest credential the account has: if a passkey exists, an email code alone triggers additional checks and a notice to existing sign-in channels rather than a silent takeover. Email changes require recent authentication and notify the old address.

Passkeys on Expo need a native module plus `apple-app-site-association` and `assetlinks.json` on the app domain; they ship in phase 5. The email/Google/Apple baseline ships in phase 2.

Existing device-only users retain access during migration and are prompted to add a verified login method to their existing `account_id`; their current access is not silently removed. Recovery-code and link-code merge flows are retired only after that migration window.

Google subject and email-code sign-in remain separate login methods until a signed-in account explicitly adds the other method and proves control. Matching email addresses never trigger consolidation. A credential already attached to another account leads to the separate consolidation flow.

For adding credentials, changing recovery settings, consolidation, and new-device approval, require recent authentication to the relevant account. A local biometric unlock only unlocks the local profile; it does not substitute for proving account control to the server.

## Joining a group and claiming a participant

Preferred flow:

1. An owner selects the intended group participant and invites a specific existing account or verified sign-in destination. The invitation records the group, participant, role, inviter, expiry, and recipient constraint.
2. The recipient signs in. The server checks the recipient constraint. Public invite previews disclose minimal information before this check.
3. The acceptance screen shows the signed-in account, group, role, intended participant, existing recorded expenses, and current balance. It says explicitly when historical entries have not been confirmed by this account.
4. The recipient accepts. The owner’s targeted invitation plus recipient acceptance supplies both sides of approval. The binding is committed atomically with invitation consumption and membership updates.
5. A generic group link can create an unbound membership. Selecting “This is me” submits a pending claim that an owner must approve. Viewers cannot claim or approve claims. Already bound people cannot be taken over through this path, and neither can participants whose binding ended until their history has been reviewed.

A participant-bound invitation is never a bearer token: it names its recipient, and the wrong account cannot redeem it. Invite redemption, link codes, and recovery codes each have a global attempt budget per code in addition to per-account and per-IP limits.

Two simultaneous acceptances cannot claim the same participant: database uniqueness and a conditional invitation update choose one winner; the loser gets a conflict without partial membership or ledger changes.

Owners administer access but cannot impersonate another account, silently bind it, approve on its behalf, or take over an occupied participant. The creator may bind their own newly created participant; binding a pre-existing placeholder requires the normal review of its history.

Ownership succession (after account deletion or inactivity) is an explicit, audited role change. It confers administration only, never consent on behalf of other or unlinked participants, so a role change cannot silently create approval authority.

An owner cannot weaken this baseline for everyone. Any delegation is granted by the affected account itself. A targeted invitation that is forwarded still requires the intended recipient’s authentication. Generic invitation possession never proves a participant identity.

## Correcting a mistaken identity

Before any accounting activity or approvals, both parties can cancel a binding proposal or an unused binding through an audited workflow. After activity, do not fix mistakes by swapping account IDs or renaming people.

Use a correction request that shows the participant, old and proposed accounts, affected expenses, existing balances, and exactly what will change. Require acceptance from the incoming account, outgoing account, and group owner. Corrections to confirmed allocations require affected counterparties’ consent as well. If the outgoing account is inaccessible, recover that account first; an owner alone cannot declare a different person to be its controller.

A disputed or unrecoverable case remains visibly disputed. Owner/support actions can freeze new attribution or remove future access, but cannot silently reassign past obligations. Account recovery restores the same account; it does not replace an accounting party.

Historical bindings remain immutable. A correction appends an adjustment and provenance. It never makes a new participant controller appear to have authored or approved old events. This is also needed for errors with a zero net balance: zero does not mean there was no history.

## Expense entry and confirmation

Keep three concepts separate: who entered the expense, who is said to have paid, and who shares the cost.

- Always derive the author from the authenticated session. Store the selected payer as a group participant reference, independently of the author.
- An account can attest its own payment. Recording another payer creates a proposal until that payer confirms. For multiple payers, each payer confirms their contribution.
- In the strict default, every account whose allocation changes must approve the exact revision before it becomes confirmed. Approval covers payer contributions as well as shares, even where net balance changes cancel out.
- Recipients confirm repayments. A sender’s claim alone never reduces confirmed debt. Corrections, deletion, restoration, date changes affecting eligibility, and recurring occurrences use the same rules.
- Drafts and proposals appear immediately with a clear status, but stay out of confirmed balances, settlement suggestions, and confirmed personal totals. Show provisional group accounting separately. Do not mark an expense partially confirmed or post a subset of its allocations.
- Placeholder participants can have provisional accounting, clearly labeled “account not linked.” An owner can manage that record but cannot provide the absent person’s consent. On joining, accepting the identity binding does not also accept past debt: historical expenses require a distinct review and approval step, with batch approval available.

Default flow example: Alice enters “Bob paid $90; Alice and Bob share equally.” Alice has approved her own $45 allocation by submitting. Bob must approve his $90 payment and $45 share. Until then, the entry is pending and changes neither confirmed balance.

To keep repeated entry practical, an account may explicitly authorize a particular account to submit on its behalf in one group, with an amount cap, currency, permitted actions, and expiry. Never infer this from friendship, owner status, or role. Repayments, identity changes, and account consolidation remain excluded. Recheck active delegation at commit; revocation affects uncommitted proposals. Record delegated authorization in each event. Batch review is preferable to broad delegation.

Freeze participant eligibility and allocations in each proposed expense revision. New group members or changed join dates cannot silently redistribute confirmed historical expenses. Any recalculation becomes a new proposal.

Approval is bound to a server-computed hash of the expense revision, exact integer amounts/currency, allocations, membership and binding revisions, and required approvers. Any relevant change makes the proposal stale. Apply the whole ledger change, approvals, audit event, idempotency result, and feed updates in one transaction.

## Protection across groups

Every request resolves its account from authentication, checks live membership and permissions, and scopes object lookup by group and object ID. Knowledge of an ID or an owner role elsewhere grants no access. Receipts and photos are fetched with the requester’s own authorization; where signed URLs are used for transfer, they are scoped to one object, expire within a documented maximum (currently 5 minutes), and that window is recorded as accepted residual risk. Apply this to exports, history, searches, photos, notifications, recurring jobs, and approval endpoints as well as expenses.

Within the write transaction, recheck the session/account revocation state, membership revision, participant bindings, proposal status, and ledger version. A revocation or identity change racing the request must make the write fail or retry authorization.

Personal cross-group summaries use explicit binding evidence and confirmed allocations attributable to the authenticated account, including its historical binding periods, and only data the account is currently authorized to retrieve. Exclude unbound names, other people’s rows, provisional entries, and disputed legacy attribution. A historical binding alone cannot bypass revoked group access. Group owners get no access to another member’s personal cross-group summary.

Never net balances between groups automatically. Any future cross-group settlement feature needs a separate consent flow and independent authorization in each group.

Imports, OCR, bank messages, and share extensions create drafts. They cannot establish an account binding, identify a payer from a matching name, or bypass approval. Import mappings require explicit confirmation; ambiguous source names or duplicate CSV columns must be resolved or rejected before posting.

## Protection across devices

Each new device signs in to the existing account and gets its own session and revocable refresh credential. Use short-lived access tokens, rotated refresh credentials with replay detection, and server-side revocation. Validate issuer, audience, environment, account, session, expiry, and credential generation; never accept a staging credential in production. Mobile credentials stay in secure storage; browser sessions use secure HttpOnly cookies and mutation guards. Device-bound key proof can strengthen native refresh protection where platform support permits; it does not replace membership checks.

An optional QR pairing flow authorizes a pending device session, not an account merge. Bind a high-entropy, single-use, expiring challenge to the initiating device key and intended account. Both screens show the account and a matching verification phrase; a currently authenticated device approves after recent authentication. A typed short code can locate the request but cannot alone authorize it. Completion is atomic and invalidates replay.

Show a device/session list with last activity and individual revocation. Treat friendly device names as labels, not authenticated hardware identity. Reinstalling creates a new registration; restoring an app backup must not clone an active refresh identity.

Recovery always begins from a fresh, empty local identity. It never runs as, or merges, whatever identity the phone currently holds, so recovering on a shared or second-hand phone cannot absorb the previous person’s memberships. Replacing the stored identity and wiping or sealing the old profile’s local data is one recoverable step: an interruption resumes into the original profile or quarantines its data, never into the new account.

Normal device addition leaves existing devices signed in. Lost-device recovery uses an existing strong credential or a previously issued recovery credential, then allows explicit revocation of the lost device. High-risk recovery revokes affected sessions and alerts existing account channels. Recovery cannot be weaker than the account’s configured assurance: email alone must not bypass a passkey-required recovery policy. Without sufficient proof, refuse recovery rather than move memberships based on a claimed name or email.

## Account switching, offline work, and browser tabs

Use a separate local SQLite database and receipt directory for each `(environment_id, account_id)`. Partition browser stores, service-worker caches, query keys, cursors, drafts, duplicate detection, item/merchant memory, and share inbox state by the same boundary. Group keys add `group_id`; identifiers from staging must never resolve against production. Staging and production builds use different app identifiers (or, at minimum, environment-keyed database names and secure-storage keys), and access tokens carry an environment claim that the worker validates.

Account switching is an explicit state machine:

1. Block new actions and increment a local session generation.
2. Stop sync, uploads, subscriptions, scheduled callbacks, and notification handlers. Drain or cancel in-flight work; retain the original account on any request that already committed.
3. Close the old account’s stores and detach its views. Keep its pending outbox sealed in that profile or delete it only at the user’s request.
4. Authenticate the destination account, open only its stores, then resume work.

Every asynchronous callback captures account, environment, session generation, and group context and must match them before changing UI or storage. A share item arriving without an account choice remains quarantined; switching accounts never silently transfers it. An item addressed to a different account may be discarded instead. A notification carries no authority: open only after current-account and group authorization, with generic lock-screen content by default. Account-specific push registrations are unregistered or rebound explicitly on switch, and the server also unbinds the token when the identity is reset or the session revoked, so a failed or offline client-side unregister cannot leave another account’s notifications on the device.

Every queued write stores the expected account, environment, group, membership/binding revisions, and operation ID. The server compares expected account to the authenticated principal as a precondition; it never uses that field as authentication. A mismatch returns `ACCOUNT_CHANGED` and is never retried under the new account. Old binding revisions return `IDENTITY_CHANGED` and require review. Reauthentication to the same account may safely resume appropriate pending writes.

This also protects a stale browser tab: if the shared cookie changes from Alice to Bob, Alice’s old form must fail even if Bob also belongs to the group. Broadcast account/session changes between tabs, but enforce the precondition server-side because broadcasts can be missed. Read responses and cache hydration carry account context so late Alice responses cannot render in Bob’s UI. Protected API responses should not enter shared HTTP caches.

Server revocation prevents future server access but cannot erase information already seen or copied on an offline device. Local profile locking and storage protection reduce exposure without claiming remote deletion guarantees.

## Consolidating duplicate accounts

Signing in, adding a credential, adding a device, recovery, and consolidating accounts are five distinct operations. Only the last considers combining access.

Consolidation requires fresh proof of control of both accounts, a preview of all groups/roles/claims/pending operations, and explicit confirmation. If both accounts represent different participants in any group, block automatic consolidation, even if their balances are zero. Resolve those group identities through the correction workflow first. Never select the phone’s participant or higher role automatically.

Do not increase group roles or revive revoked access as a consolidation side effect. Preserve historical author IDs and use an audited account-successor mapping for valid consolidated-account views. Invalidate pending approvals that relied on distinct accounts, retire old sessions, and issue new sessions for the surviving account. Offline writes from the retired account require review; they are never silently relabeled. A support operator cannot override proof of both accounts by matching names.

## Reports and user-visible identity

Use a group-scoped participant reference in the UI, for example `Alex · P7K4`, plus `You`, `Account confirmed`, `Pending claim`, or `Account not linked`. The suffix is a non-secret disambiguator, collision-checked within the group. It is never an authentication factor. Full names and avatars alone are insufficient. Show full account details to the account holder; do not expose email addresses or global correlatable account IDs to every group member.

Before save, keep the account, group, payer, and split visible together. Navigating to a different group does not retarget an already open form. Any explicit move creates a new draft requiring participant mapping and review.

Exports include schema version, immutable group/expense/participant IDs, payer and split IDs alongside names, binding references, expense revision, confirmation/dispute status, and coverage/as-of information. Historical events retain name snapshots; current labels can be shown separately. Renaming a participant does not rewrite attribution. Default group exports use group-scoped actor references; personal/admin-authorized exports may include account IDs where permitted. No credentials or private login destinations belong in reports.

## Operational tooling

Seed scripts, mock authentication, and any future admin or debug paths cannot create accounts, bindings, or sessions in production. Each refuses to run when the target is any production origin, including the `workers.dev` hostname, rather than matching a single domain. `WEB_AUTH_MODE=mock` is rejected at startup when `APP_ORIGIN` is a production origin. Test invite links printed by tooling are staging-only and short-lived.

## Migration and release order

1. **Immediate protections:**
   - Recovery always starts from a fresh identity; make the local wipe and identity swap one recoverable step.
   - Add a recipient constraint to participant-bound invites.
   - Block claims on participants with an ended binding until their history is reviewed.
   - Separate staging and production local state (app ID or environment-keyed storage) and add an environment claim to tokens.
   - Unbind push tokens server-side on identity reset or session revocation.
   - Make owner claim approval the mandatory baseline for new generic claims; stop viewer self-claims and immediate owner self-claims of existing placeholders; require recipient acceptance for owner assignment.
   - Stop owner consent on behalf of unlinked participants; make ownership succession confer no consent authority.
   - Add global per-code attempt budgets for link, recovery, and invite codes.
   - Partition or clear local group data, cursors, and caches by account on sign-out and switch; reject stale-account writes.
   - Harden seed tooling and mock auth against production.
   - Add report disambiguators and IDs. Disable automatic account consolidation from link/recovery flows once replacement paths are available.

   These steps reduce risk but do not deliver the complete architecture.
2. **Email-required accounts and account/device separation:** introduce account, credential, session, and device records. Backfill accounts from existing UIDs and attach existing device registrations and web methods without merging by email/name. Require a verified login method (Google, Apple, or email code) to create or join cloud groups; prompt existing device-only users to add one. Provide safe device addition and recovery before retiring the recovery-code and link-code merge flows.
3. **Bindings and local isolation:** convert current claims to versioned legacy bindings, add uniqueness/FK constraints, and migrate storage into account/environment profiles. Ambiguous local rows or credentials go into quarantine rather than being assigned to whichever account is currently active.
4. **Explicit attribution and consent** (separate product decision; see Scope): ship proposal/confirmed ledger views, exact-allocation approval, placeholder review, corrections, and cross-group personal summaries on web and mobile together.
5. **Consolidation and assurance:** add the dedicated consolidation workflow, passkeys as the preferred credential on app and web, and recovery policies that match the account’s strongest credential. Expand only after adversarial tests pass.

Inventory conflicting bindings and compare group totals, per-participant allocations, ownership, and memberships before and after each backfill. Existing entries remain `LEGACY_RECORDED`, with unchanged amounts and attribution snapshots; they are not automatically relabeled as confirmed consent. Show legacy, provisional, and confirmed totals distinctly. Existing users may batch attest history, with counterparties approving where needed. Do not manufacture evidence that old claims were verified.

During rollout, version the protocol and advertise required identity/consent capabilities. Older clients may retain appropriate read access but cannot use old write endpoints to bypass the new policy. Server flags may pause writes; rollback cannot remove new constraints, restore implicit merges, or erase accepted consent. Back up and rehearse migration on staging first.

## Release acceptance tests

| Scenario | Required result |
| --- | --- |
| Two people named Alex in one group | Separate bindings, balances, form choices, and export references |
| Same name and participant ID reused in different groups | No cross-group reference, summary attribution, or lookup leakage |
| Generic invite recipient selects someone else’s placeholder | Pending claim; no identity or historical-debt acceptance before required approvals |
| Owner targets the wrong account | Recipient can reject; no immediate binding |
| Forwarded targeted invite | Wrong account cannot redeem or see protected group data |
| Two devices accept one participant invitation simultaneously | One binding/consumption succeeds; no partial effects |
| Editor records another person as payer | Proposal until payer and affected accounts approve exact allocations |
| Placeholder has old expenses when account joins | Identity acceptance and historical-expense acceptance remain separate |
| New member changes automatic split eligibility | Confirmed past allocations unchanged; recalculation requires a new proposal |
| Account switch while form, refresh, poll, upload, or share task is running | No old response, file, draft, or write appears under the new account |
| Stale web tab submits after cookie switched accounts | Server returns account mismatch, including when both accounts belong to the group |
| Offline outbox resumes with another account or changed binding | No send under new identity; explicit review or original-account sign-in required |
| Session/membership/claim revoked between authorization and commit | Mutation aborts; no expense, receipt, audit, or feed partial commit |
| Device lost or refresh credential replayed | Affected credential revoked; other devices remain isolated; recovery preserves account ID |
| Different accounts have matching provider email text | No implicit merge; proof of each account required |
| Anonymous user taps a group invite | Must complete Google, Apple, or email-code sign-in before joining; no anonymous cloud account created |
| User gets a new phone and signs in with the same email, Google, Apple, or synced passkey | Same `account_id`, same groups and bindings; no merge |
| User changes their account email | Same `account_id` and history; old address notified |
| Account with a passkey; attacker has only an email code | No silent takeover; additional checks and notice to existing channels |
| Consolidation accounts hold different group participants at zero balance | Consolidation blocked pending explicit identity correction |
| Cross-group receipt/export/history/notification/recurring request | Denied regardless of ID knowledge or role in another group |
| Approval replay after revision, binding, delegation, or policy change | Stale/rejected; no ledger mutation |
| Interrupted migration or identity switch | Recovery selects only the original account’s data or quarantines ambiguity |
| Account recovery on a phone holding another person’s identity | Previous identity’s memberships, claims, and local data are not merged into or shown under the recovered account |
| Crash between server recovery commit and local wipe | Restart shows neither account’s data under the other |
| Participant-bound invite opened by a different account | Redemption refused; participant stays unbound |
| Member leaves; another member claims their participant | Claim blocked until history review completes |
| Owner deletes account or inactivity takeover occurs | New owner gains administration only; no consent for others or unlinked participants |
| Staging and production builds on one device | No shared database, identity, cursor, or token; a staging token is rejected by production |
| Identity reset while offline, then another account signs in | Old account’s notifications stop reaching the device |
| Link/recovery code guessed across many fresh anonymous uids | Global per-code budget locks the code before success is plausible |
| Receipt URL used by someone without group access | Denied, or limited to the documented signed-URL window |
| Seed script or mock auth pointed at production (including `workers.dev`) | Refuses to run |

Run these as worker authorization/transaction tests, mobile storage/sync tests, browser multi-tab tests, and end-to-end tests with two accounts, overlapping/non-overlapping groups, and three devices. Add property-based sequences of joins, switches, revocations, recoveries, and retries; assert identity and ledger invariants after every step. Production monitoring should count authorization mismatches and binding conflicts without logging tokens, invite codes, receipt contents, or private sign-in destinations.

## External design references

The account/group binding, consent policy, and migration decisions above are proposed specifically for this app. Supporting security principles:

- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html): deny by default and validate authorization for every requested resource.
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html): session lifecycle, revocation, and reauthentication around sensitive events.
- [W3C Web Authentication](https://www.w3.org/TR/webauthn-3/): credentials map to relying-party accounts through account-specific user handles.
