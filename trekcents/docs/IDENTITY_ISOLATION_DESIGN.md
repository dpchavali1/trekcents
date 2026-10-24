# Identity and expense attribution design

Status: proposed architecture; no application behavior changed.
Date: 2026-10-15. Revision 4: revision 3 (enforceable invariants, failure states, rollout gates) plus recovery paths for lost accounts and ownerless groups, one-account-per-installation local model, email login enrollment, and phase 1 checklist.

## Phase 1 checklist

| # | Change | Where | Proving test |
| --- | --- | --- | --- |
| 1 | Block claims on occupied or previously bound participants | `worker/src/groups.ts` (`assertFree`) | Member leaves; another member claims their participant |
| 2 | Owner approval required for every generic claim; no viewer self-claims; owner self-binding only for unused placeholders | `worker/src/groups.ts`, `worker/migrations/` (claim approval default) | Generic invite recipient selects someone else’s placeholder |
| 3 | Owner assignment becomes a proposal the recipient accepts | `worker/src/groups.ts` | Owner targets the wrong account |
| 4 | Participant-bound invites pinned to a recipient; POST-only acceptance. **Exception (PER_PERSON_INVITES_DESIGN.md):** redeeming a person-bound invite now links the joiner at once with no owner approval; the guard is single use, a 24h default / 72h max lifetime, and owner revoke/unlink | `worker/src/invites.ts` | Participant-bound invite opened by a different account; email scanner fetch |
| 5 | Remove owner stand-in consent; return `UNLINKED_CONSENT_REQUIRED` | `worker/src/approvals.ts` | Approval for an unlinked participant |
| 6 | Stop automatic owner promotion; require handover or ownerless confirmation | `worker/src/membership.ts` | Sole owner deletes account |
| 7 | Server refuses recovery/link that would merge an identity with any memberships or history | `worker/src/webauth/{recovery,link,merge}.ts` | Recovery on a phone holding another person’s identity |
| 8 | Journaled wipe-then-switch on every identity change; render only when profile metadata matches | `src/data/{cloud,wipe}.ts`, `SettingsSheet.tsx` | Crash between server recovery commit and local wipe |
| 9 | Environment-keyed database name and secure-storage keys; environment claim in tokens | `src/data/native.ts`, `src/data/cloud.ts`, `worker/src/jwt.ts` | Staging and production builds on one device |
| 10 | Account-neutral push payloads; server-side unbind on reset | `worker/src/push.ts`, `src/data/push.ts` | Identity reset offline, then another account signs in |
| 11 | Receipts readable only with requester’s session | `worker/src/receipts.ts` | Receipt URL used by someone without group access |
| 12 | Endpoint-wide budgets on legacy short codes | `worker/src/webauth/{link,recovery}.ts` | Guesses across many accounts/IPs |
| 13 | Seed tooling and mock auth fail closed outside allowlisted nonproduction deployments | `scripts/seed-test-group.ts`, `worker/src/webauth/google.ts`, `worker/wrangler.toml` | Seed script or mock auth pointed at production |
| 14 | Expected-account precondition on all write paths | worker command handlers, `src/data/sync.ts` | Stale web tab submits after cookie switched accounts |
| 15 | Participant IDs and disambiguators in exports | `src/features/sharing/exportModel.ts` | Two people named Alex in one group |

## Phases 2–3 checklist (2026-10-16)

Goal set by the user: **the app and the web share one login, by email.** The account that signs in with an email code on the web is the same account that signs in with that code on a phone. Shared email sign-in therefore comes first (2.1–2.5).

Today the web has email-code and Google sign-in (`web_identities`, cookie `web_sessions`). The phone only has an anonymous device identity (`devices.uid` plus a device secret), and a bearer token works only for a uid that has a `devices` row. Sizes: S is under about 150 changed lines, M is 150–400, L is over 400.

### Phase 2: accounts and sessions

| # | Change | Where | Proving test | Size |
| --- | --- | --- | --- | --- |
| 2.1 | Native sessions: a `native_sessions` table with a rotating refresh secret (digest only), 90 days idle, reuse of a consumed refresh secret revokes the session. Access tokens carry `sid`; `authenticate` accepts a live session or a device row. Account deletion and recovery revoke the account's native sessions | `worker/migrations/0015_native_sessions.sql`, `worker/src/{auth,jwt,nativeSession}.ts`, `worker/src/membership.ts`, `worker/src/webauth/recovery.ts` | Replaying a rotated refresh secret signs that session out; a deleted account's session token is refused | M |
| 2.2 | Native email-code sign-in: `POST /v1/auth/email/{start,verify}` on the bare native surface, with the same codes, limits and identity lookup as the web. Verify returns a native session for the same account the web gets for that address | `worker/src/index.ts`, `worker/src/webauth/email.ts` | One address signs in on web and on a phone and gets the same uid; a group created on one is listed on the other | S |
| 2.3 | Add email sign-in to an existing account (enrollment): a signed-in account (phone bearer or web cookie) proves an inbox with a code bound to that account. If the address already signs in to a different account, nothing changes (`EMAIL_IN_USE`). One email method per account; changing it is a later, separate operation | `worker/src/webauth/enroll.ts`, `worker/src/commands.ts` | A phone's device-only account adds email, then that email signs in on the web as the phone's account; an address owned by another account is refused with both accounts unchanged | M |
| 2.4 | App: sign in with email (new phone, or after reset) and "Add email sign-in" in Settings. Credentials are stored as `{uid, sessionId, refreshToken}` beside the legacy `{uid, deviceSecret}`. Signing in to a different account than the one on the phone goes through the wipe-then-switch journal; if the phone's current account has groups and no sign-in method, warn first that it will be unreachable | `src/data/{cloud,session,emailAuth}.ts`, `src/features/settings/SettingsSheet.tsx`, new sign-in sheet | Sign in on a fresh install with an address used on the web: the web's groups appear; crash mid-switch shows no old data (reuses item 8's journal tests) | L |
| 2.5 | Web: "Also sign in with email" for Google accounts, and a Settings reminder while an account has one sign-in method; the web shows which methods are enrolled | `web/src/routes/*`, `web/src/auth/api.ts`, `GET /api/v1/auth/session` | Google account enrolls email, signs out, signs in with the code, same uid | S |
| 2.6 | Verified sign-in required for new cloud use: create group and join (invite or code) return `SIGN_IN_REQUIRED` when the account has no login method. Existing memberships keep working (`legacy_device_only`, no deadline). Server switch ships off and is turned on only after the app release with 2.4 is out | `worker/src/{groups,invites}.ts`, `worker/src/env.ts` flag, app/web prompts | Device-only account: create refused, existing group still writable; after enrolling email, create succeeds | M |
| 2.7 | Recovery without codes: a lost phone is recovered by signing in with the enrolled method on the new phone (2.4). The 8-digit recovery and web-link routes stay only for accounts without a method and are retired once 2.6 is on | `worker/src/webauth/{recovery,link}.ts`, `SettingsSheet.tsx` copy | Email sign-in on a second phone leaves the first phone signed in, with no membership change (I6) | S |
| 2.8 | Accounts table: `accounts(account_id = uid, state, created_at)` backfilled from the union of `devices`, `web_identities` and historical actors; state `legacy_device_only` or `active`. Credential writes keep it current | `worker/migrations/0016_accounts.sql`, `worker/src/webauth/identity.ts`, `worker/src/auth.ts` | Backfill counts match a manifest query; a new email sign-in creates exactly one account row under a race | M |
| 2.9 | Sessions list and revocation: Settings (app and web) lists this account's sessions with last use, and can sign one out | `worker/src/commands.ts`, `SettingsSheet.tsx`, `web/src/routes/Settings*` | Revoking the phone's session from the web makes the phone's next call `AUTH_REQUIRED` | M |
| 2.10 | Push registration generations bound to a native session; revoking the session stops sends; a late older registration cannot take the token back | `worker/migrations/`, `worker/src/push.ts`, `src/data/push.ts` | Old session registers after a newer one: newer keeps the token | M |
| 2.11 | Lost-account balance transfer: anyone proposes moving an old participant's net balance to a new participant; it applies once the new account and every counterparty with a nonzero balance (and the owner) approve | `worker/src/transfers.ts`, migration, app and web UI | Transfer pending until the last counterparty approves; history of the old participant is unchanged | L |

### Phase 3: binding and client cutover

| # | Change | Where | Proving test | Size |
| --- | --- | --- | --- | --- |
| 3.1 | One authoritative `participant_bindings` table (immutable revisions, partial unique indexes); `claimed_by_uid` becomes a projection updated in the same batch | migration, `worker/src/groups.ts`, `worker/src/access.ts` | Two concurrent acceptances: one binding, loser conflicts with no partial writes | L |
| 3.2 | Membership generations: re-granted access gets a new generation; queued writes and votes from the old one are refused (`IDENTITY_CHANGED`) | migration, `worker/src/{membership,command}.ts`, `src/data/sync.ts` | Remove then re-add a member; their pre-removal queued write is refused | M |
| 3.3 | Account-scoped idempotency: `(account, scope, operation_id)` with a request hash; authorize before replaying a stored result | `worker/src/command.ts` | Same operation id from another account cannot read the first result | M |
| 3.4 | Protocol version gate: affected writes from older clients get `UPGRADE_REQUIRED`; reads stay | `worker/src/index.ts`, `src/data/cloud.ts` | Old protocol header on a create: refused; reads succeed | S |
| 3.5 | Read responses carry account context; app and web discard mismatched responses before caching | `worker/src/index.ts`, `src/data/sync.ts`, `web/src/api/*` | Late response for account A arriving after a switch to B is dropped | M |
| 3.6 | Separate staging app identifiers (Android `applicationIdSuffix`; iOS bundle, Share Extension, App Group, Firebase config) | `app.config`, `plugins/`, `ios/` by hand, `scripts/build-*.sh` | Staging and production apps installed side by side, each signed in separately | M |
| 3.7 | Normalized expense party rows with composite foreign keys to their group | migration, `worker/src/expenses.ts` | Payer from another group refused by the database, not only by validation | L |
| 3.8 | Crash and race suite across switch, refresh rotation and binding | `worker/test/`, `tests/data/` | The phase 3 exit gate in "Migration and release order" | M |

## Decision

Give every account an immutable account ID. Treat login methods, devices, sessions, group memberships, and group participants as separate records. Bind them explicitly and enforce their relationships on the server and in storage.

Names are labels. A device is a way to access an account. A group participant is an accounting party within one group. None of these independently establishes who controls an account or who actually paid an expense.

Identity isolation must prevent unilateral participant claims and operations executing under the wrong account, group, or environment. The expense consent part of this document (phase 4) recommends preventing another person’s unconfirmed expenses from becoming confirmed obligations. Offer narrowly scoped delegation only when the affected account explicitly chooses it.

This establishes account control and consent, not legal identity or proof that a purchase happened. Compromised credentials and people approving incorrect information remain possible. The product must say “account confirmed” rather than implying government identity verification.

### Scope

This document covers two separable pieces of work:

- **Identity isolation:** accounts, credentials, devices, sessions, participant bindings, environment and account partitioning, and the immediate protections. This is what prevents identity mixups between users, groups, and devices. It must not wait on the consent work.
- **Expense consent:** proposals, per-allocation approval, and delegation (“Expense entry and confirmation”, release phase 4). This is a separate product decision with its own UX cost. Isolation must ship independently. Until consent ships, entries are recorded assertions, not proof that the named payer or beneficiaries agreed. No role may manufacture another account’s consent, including for an unlinked participant.

“Must” identifies a release requirement. “Recommended” identifies a product choice that may be changed explicitly. Missing evidence, policy, authorization context, or migration provenance must stop the sensitive operation; it must never trigger a guessed identity or fallback merge.

### Threat boundary and achievable guarantees

Cover mistaken selection, same-name users, malicious group members or owners, forwarded invitations, stolen bearer URLs, replay, concurrent requests, shared devices, stale tabs, offline work, process crashes, and misconfigured environments. Account isolation is enforced against a client that ignores all UI checks. Legitimate access to a group is access to its shared ledger; it does not expose other groups or private account credentials.

An already compromised operating system, stolen usable account credentials, colluding approvers, copied exports, or a person accepting a false expense cannot be made harmless by identity mapping. Do not promise “foolproof” or zero leakage. The testable guarantee is that no identity, access, or confirmed attribution changes without the required authenticated evidence and a durable audit record. Refusal and recoverable pending states are valid outcomes.

## Current implementation and changes required

| Current behavior | Proposed behavior |
| --- | --- |
| `devices.uid` also serves as the principal account identifier; each uid has one device secret, and recovery replaces it, signing out the previous phone | Separate `accounts`, device registrations, and sessions; preserve existing UIDs as account IDs during migration |
| Web linking and recovery invoke identity merge logic, which picks the winning row automatically (the phone or recovered account) and can promote the survivor to owner (`webauth/merge.ts`) | Adding a device or recovering access creates/revokes credentials for the same account; consolidation is a separate operation and never raises roles |
| Recovery runs as whatever identity the phone already stores and merges that identity’s memberships, claims, and votes into the recovered account; the local wipe runs only after the server commits (`src/data/cloud.ts` `recover()`, `SettingsSheet.tsx`) | Recovery uses an unauthenticated recovery context with no memberships; a journaled local profile switch handles crashes without any account merge |
| Participant self-claims are immediate when claim approval is off, which is the default; owners self-claim immediately even with approval on; viewers can self-claim | Existing-participant claims require recipient acceptance and independent owner authorization; viewers cannot initiate self-claims |
| `assertFree` treats a claim held by a revoked/missing access row as available; other lifecycle guards may also apply | A previously bound participant is never made generally claimable; same-account rejoin and disputed corrections have separate workflows |
| Owner assignment can immediately link another user to a participant | Owner assignment is a proposal; the recipient must accept |
| Participant-bound invites are single-use bearer tokens: whoever redeems first becomes that participant (`invites.ts`); seed scripts print such links valid for up to 720 hours | Participant-bound invites carry a recipient constraint and require that account’s authentication and acceptance |
| Ordinary expense creation allows an editor to choose another payer (repayments already require receiver confirmation) | Record the author separately; require the named payer’s confirmation and affected accounts’ consent before confirmation |
| The group owner consents on behalf of participants without a linked account (`approvals.ts`) | No manufactured account consent; identity-only releases preserve recorded status and block affected approval-dependent actions; phase 4 introduces provisional entries |
| Account deletion promotes the longest-standing editor (or anyone) to owner; an inactivity rule allows ownership takeover (`membership.ts`) | Ownership succession is explicit and audited; a role increase never grants consent authority over other participants |
| Groups, participants, expenses, and sync cursors share one local database not scoped by account; the outbox and local receipts already carry a uid | Every local database and associated file/cache namespace belongs to one environment and account |
| Staging and production builds use the same bundle ID/storage naming; access tokens carry no issuer, audience, or environment claim | Distinct app IDs, storage namespaces, signing keys, issuer/audience, provider clients, and backend resources for each environment |
| Push tokens are keyed by FCM token, last registrant wins; unregister on reset is fire-and-forget; 90-day stale cleanup runs during registration | Push bindings have session and registration generations; messages contain no private account/group content; revocation blocks future sends once known to the server |
| 8-digit link and recovery codes are rate limited per uid and per IP only; anonymous uids can be minted at 20/hour/IP | Retire short codes as standalone authorization; use identifiable challenges with purpose-bound proofs and layered rate limits |
| Signed receipt URLs recheck the capability issuer’s access, not the requester’s, for 5 minutes | Normal reads require the requesting session and live group access; any retained bearer transfer is a separately documented exception, never called account isolation |
| Share-to-app items addressed to another account are deleted | Items never transfer between accounts; deletion is acceptable, quarantine optional |
| Seed script guards listed production domains and allows an explicit production override; `workers_dev` is enabled; mock auth permits fabricated identities | Test tooling is restricted to explicitly configured nonproduction deployments; production cannot enable mock auth through a hostname/config mistake |
| Exports resolve participant IDs to display names | Include group and participant identifiers, binding provenance, and confirmation status; disambiguate names in the UI |

Relevant implementation: `worker/src/auth.ts`, `worker/src/jwt.ts`, `worker/src/webauth/{identity,link,recovery,merge,principal,google}.ts`, `worker/src/{groups,invites,membership,expenses,access,approvals,receipts,push}.ts`, `src/data/{db,cloud,syncCursor,push,shareInbox}.ts`, `src/features/app/AppData.tsx`, `src/features/sharing/exportModel.ts`, and `scripts/seed-test-group.ts`.

## Identity model and invariants

| Record | Identity and purpose |
| --- | --- |
| Account | `account_id`: immutable, opaque, never reused; state is `legacy_device_only` (migrated account with only a device credential), active, locked, or tombstoned |
| Login method | Unique provider namespace/validated `(issuer, subject)` or passkey credential within an environment; belongs to exactly one account |
| Device registration | `device_id`: one registration per (installation, environment, account profile), with independent revocation; never shared across accounts, even when one installation holds several isolated profiles |
| Session | `session_id`, `account_id`, optional `device_id`, expiry and revocation state; no shared device secret between phones |
| Membership | Unique `(group_id, account_id)` with role, status, revision, and optional active participant binding |
| Participant | `(group_id, participant_id)`: a stable accounting party; may initially be a placeholder without an account |
| Participant binding | Immutable binding ID, account, participant, approval evidence, revision, start/end times, and assurance state |
| Expense revision | Stable expense ID, group, author account, session/device provenance, payer and split participant IDs, binding versions, and approval evidence |
| Security policy | Account-level policy version and credential/session revocation epochs, independent of the presence of any particular credential |
| Authentication challenge | Random challenge ID, purpose, intended account/recipient, initiating session or device key, expiry, attempt count, and single-use state |

Required database constraints:

- At most one active account binding for a participant, and one active personal participant per account in a group.
- A binding references a membership and participant in the same group using composite foreign keys. Pending claims do not occupy the active binding slot.
- Every payer, split allocation, repayment party, receipt, category, and recurring template references its owning group. Normalize expense party references into relational rows so these constraints do not depend only on JSON validation.
- Each login method belongs to one account. Email text, names, avatars, and contact-book entries never join records automatically. The server never preselects a placeholder for a joining account by name or contact similarity; the UI may suggest one, but binding happens only through the explicit flow.
- A push endpoint has one active registration for an installation/environment and account profile. Its monotonically increasing registration generation prevents a late old request from overwriting a newer account’s binding. Token knowledge alone cannot replace another installation’s registration.
- Ended memberships and bindings remain in history; account deletion tombstones or pseudonymizes references under the retention policy rather than assigning their IDs to another person.
- Keep one authoritative binding table. Any compatibility `claimedByUid` or linked-participant field is a derived projection, updated transactionally, never a second writable source of truth.

An account can have memberships in many groups. That does not authorize cross-group reads, combine participants, or expose the account’s other groups to fellow members.

### Enforceable identity invariants

| ID | Invariant | Enforcement |
| --- | --- | --- |
| I1 | Authentication selects exactly one account and environment | Credential verifier; server-owned principal; no actor IDs accepted from request bodies |
| I2 | An accounting party belongs to one group | Composite foreign keys and group-scoped queries; validate every normalized allocation row |
| I3 | A new active binding has all required approvals and cannot overlap | Binding transaction, live membership checks, partial unique indexes; the creator’s own new participant has the explicit self-binding exception below |
| I4 | Switching or revoking access cannot relabel an operation | Expected account/context checks, membership generations, isolated outboxes, transaction fences |
| I5 | Past authorship and consent remain attributable to their original accounts | Append-only revisions/events; immutable binding references; corrections rather than reassignment |
| I6 | Adding a login/device or recovering access cannot merge memberships | Separate endpoints and transaction types; no call into consolidation logic |
| I7 | A replay cannot create a second effect or reveal another account’s cached result | Account-scoped idempotency plus authorization before result replay |
| I8 | Production never trusts test credentials, resources, or callbacks | Separate deployments and keys; explicit environment validation and deployment checks |
| I9 | Local data shown on a device always belongs to the currently authenticated account and environment | Profile metadata check before rendering; journaled wipe-then-switch (or isolated profiles); read-response context checks |

Use a new membership generation when revoked access is re-granted, even to the same account. Old invitations, queued writes, and votes do not regain validity. Denormalized compatibility fields and caches cannot authorize actions. If a security check cannot reach authoritative state, fail closed for the operation; retain local drafts for later retry.

SQLite/D1 constraints must be exercised in tests, including foreign-key enforcement. A conditional guard that updates zero rows is a failure, not success. All authorization fences and affected-row expectations must cause the entire batch to abort on mismatch; do not discover failure after subsequent writes have committed.

## Account creation and sign-in

### Decision: verified sign-in is mandatory for new cloud use

“Verification” means control of an account credential. Government ID or selfie verification is outside this design. Require a verified login method when a new user creates or joins a cloud group; local drafts can remain anonymous without creating a server account.

| Method | Role and limitation |
| --- | --- |
| Passkey | Preferred when available; validate the relying party, allowed origin/app association, challenge, signature, and required user verification. Some passkeys sync; others are device-bound. Never assume availability on a replacement phone. |
| Apple / Google | Baseline options; identify the account by validated issuer and subject in the configured provider scope. Email is optional profile/contact data and can be private relay data; it is not the account key. |
| Email one-time code | Baseline option only when explicitly enrolled and permitted by account policy. Anyone controlling that inbox can authenticate through this method; it is not a universal fallback for provider or passkey accounts. |
| SMS / password only | Not offered in this design. |

Support Apple alongside the iOS social-login flow and verify the current [App Review login-services requirements](https://developer.apple.com/app-store/review/guidelines/#login-services) before submission. Provider security depends on provider configuration; there is no unconditional ranking of every Google/Apple account above every other method.

Recommended enrollment so users can always get back in on a new phone or the web: an email-code sign-up enrolls that verified address as an email login method; an Apple/Google sign-up is offered “Also sign in with email” (verify the address, then enroll it) during onboarding, and settings show a reminder while an account has only one login method. Email login then works on any device for that account, subject to the protected-mode policy below.

On a new phone, **the same enrolled credential** resolves to the same account. Google sign-in followed by an email code with matching text does not necessarily do so. Unknown credentials lead to explicit account creation or an “add a sign-in method” flow after authenticating the existing account. Never silently create a second account as a fallback for a failed lookup. Use generic unauthenticated responses so this flow does not expose which addresses have accounts.

All clients share one account service and deliberately configured provider identities. Validate signature/algorithm, issuer, audience/authorized party where applicable, nonce, expiry, OAuth state, exact redirect URI, and PKCE for native/public clients. Bind an OAuth callback to its initiating browser/device, purpose, environment, and intended account for credential linking. A successful callback arriving after an account switch cannot attach a credential to the newly active account. App/web Apple grouping, provider app transfers, or changes in provider subject scope require an explicit tested migration; never bridge different subjects by email.

Credential registration and account creation are transactional: unique credential ownership wins races and is re-read before returning a session. Never issue a session for a losing/orphan account. Adding a method requires recent proof of the existing account and the new method. If the method belongs to another account, leave both unchanged and offer consolidation.

Email contact changes and email-login changes are separate operations. Verify the new destination and authenticate the existing account before activation; notify the old contact. Changing a profile email does not automatically enroll email-code sign-in or alter a provider subject. Cancel outstanding email challenges/invites tied to the old credential revision. Use a documented, versioned address normalization policy; never strip dots or `+` suffixes to infer that addresses belong to the same person.

### Explicit sign-in and recovery policy

Store `allowed_sign_in_methods`, `step_up_requirements`, `recovery_methods`, and `policy_version` independently of credential records. Record the authentication method and time on each session. Refreshing a token does not refresh its proof-of-authentication time.

- **Baseline:** explicitly enrolled Apple/Google or email sign-in is allowed. Sensitive changes require fresh proof of a method permitted by the policy.
- **Protected:** once the user completes protected-mode setup, new full sessions and sensitive changes require a passkey with user verification or a separately approved equivalent strong method. Email and ordinary provider sign-in can start a restricted recovery request, but cannot issue a full session or enroll a new strong credential.
- Offer protected mode with passkey enrollment. Activate it only after a second usable recovery path is enrolled and tested. Merely adding a passkey must not silently invalidate other devices or leave an account with an untested recovery path.
- Protected recovery requires a second enrolled strong credential, or a high-entropy, single-use recovery secret plus a separately enrolled verification channel. The two must be checked in the same purpose-bound recovery ceremony. If neither is available, fail closed; delay, a notification, a support judgment, or silence from the owner is not proof.
- Only fresh proof satisfying the existing policy can lower assurance, remove the last permitted method, or change recovery settings. Removing the last passkey must not downgrade policy automatically. Policy changes increment the account security epoch and invalidate insufficient sessions/challenges.

For credential changes, consolidation, and new-device approval, use a five-minute recent-authentication window as the initial policy. Bind the authorization to the exact operation; it cannot be reused for a different account or action. A local biometric unlock protects the local profile and does not independently prove account control to the server. An authenticator’s verified WebAuthn assertion is a different, server-verifiable proof.

Passkeys ship in phase 5 after validating native library support, app/domain associations, RP IDs, allowed origins, and recovery behavior for the actual Expo SDK and both platforms. This document does not select an unverified native module. The Apple/Google/email baseline ships in phase 2.

Existing device-only users authenticate their existing device credential to attach a new login method to the same account. A method already owned elsewhere requires the separate consolidation flow. Existing access is preserved unless a specific sensitive operation is gated; no broad merge exception is granted during migration.

A `legacy_device_only` account keeps full use of the groups it already belongs to, with no deadline. Creating a new cloud group or joining another one requires adding a verified login method first, using the same step as a new user. The app prompts these users to add a method, because losing the phone otherwise loses the account (see “Lost account with no recovery path”).

## Joining a group and claiming a participant

Preferred flow:

1. An owner selects the intended group participant and invites a specific existing account or contact destination. The invitation records the group, participant, role, inviter membership generation, expiry, and recipient constraint. Existing-account invitations pin `account_id`; matching email text is not a substitute.
2. The recipient signs in. The server checks the recipient constraint. For a contact-address invitation without a known account, require fresh, invitation-scoped proof of that destination, pin the claimant account, and obtain the owner’s approval of that specific account before binding. This contact proof does not enroll a login credential or grant access to an existing account. A private-relay address or a matching provider profile is not permission to bypass the check.
3. The acceptance screen shows the signed-in account, group, role, intended participant, existing recorded expenses, and current balance. It says explicitly when historical entries have not been confirmed by this account.
4. The recipient accepts. An invitation already pinned to an account plus that account’s acceptance supplies both approvals, provided the inviter still has authority. The binding is committed atomically with invitation consumption, membership updates, and the audit event. Only the minimum participant/balance preview authorized for this invitation is available before membership is active.
5. A generic group link can create an unbound membership only within the inviter’s permitted role. Selecting “This is me” submits a pending claim that an owner must approve. Viewers cannot initiate a new claim or approve others’ claims. Previously bound participants are unavailable through this flow. An existing bound viewer retains their own identity and ability to approve or dispute their own allocations; read-only ledger permissions do not allow someone else to consent for them.

A participant-bound invitation is not authorized by possession alone. Use at least 128 bits of random token entropy, store only its digest, limit validity to 7 days for invitations pinned to an account or verified contact destination (24 hours for generic links), and prevent URL tokens from entering logs, analytics, referrers, or third-party requests. Require a deliberate authenticated POST to accept; GET previews and email scanners must not consume invitations. Acceptance rechecks the inviter’s current authority, recipient proof, participant availability, membership generation, expiry, and policy. Changing the recipient or participant cancels the invitation and issues a new one.

Allow one live claim per account/group and a bounded number of pending claims per participant. Pending claims cannot reserve a participant forever. Expiry, rejection, or cancellation releases the request without creating a binding. Do not disclose other claimants’ login destinations to the joining user.

### Challenges, short codes, and retry limits

The current single-field eight-digit code lookup cannot enforce an attempt budget for the intended target: a wrong guess identifies no challenge. Replace it rather than adding a misleading “per-code” counter keyed by guessed values.

- Every proof uses an opaque challenge ID and a separate secret/proof, bound to its purpose, intended account/recipient, initiating context, environment, and expiry. A proof for sign-in cannot authorize recovery, linking, or changing an email.
- For typed OTPs, start with five attempts per challenge and a ten-minute expiry. Resend invalidates prior codes without resetting rolling limits for that account/destination and purpose. Store short secrets using a keyed hash; never log them. Consume proofs with an atomic one-time transition.
- Apply rolling limits across account/destination, initiating device/session, trusted ingress IP signals, and service-wide issuance/redemption. Unmatched challenge IDs consume endpoint budgets too. Challenge exhaustion blocks that challenge, not the whole account; permanent account lockout would let an attacker deny access.
- A pairing code may locate a pending device request but cannot authorize it. The approving account must supply a qualifying proof. A recovery secret must be high entropy; an eight-digit code is insufficient as a standalone account-recovery credential.
- Load tests must establish numerical issuance and aggregate redemption limits before release. No security claim may rely on anonymous-account or IP limits alone. Error responses do not reveal whether the recipient exists, which check failed, or whether a guessed code belongs to an account.

Two simultaneous acceptances cannot claim the same participant: database uniqueness and a conditional invitation update choose one winner; the loser gets a conflict without partial membership or ledger changes.

Owners administer access but cannot impersonate another account, silently bind it, approve on its behalf, or take over an occupied participant. The creator may bind their own newly created participant in the group-creation transaction, before any history exists. An owner may also mark one participant “This is me” while that participant has no expenses, repayments, approvals, or previous binding; the server checks this in the binding transaction. These are the explicit self-binding exceptions. Claiming any other pre-existing placeholder requires a different authorized owner’s approval and review of its history. A sole owner cannot manufacture independent approval by creating an invitation addressed to themselves; create a new personal participant or leave the old identity disputed until the required evidence is available.

Ownership succession is an explicit, audited role change. The preferred successor accepts a handover while the owner can authenticate. Deleting an account that is the last owner of a group requires either an accepted handover or an explicit confirmation that the group will become ownerless. If the last owner disappears/deletes their account without an accepted successor, retain the ledger and freeze owner-only mutations; do not promote the longest-standing member automatically. An ownerless group remains usable for viewing, export, and recording/confirming repayments, so members can settle up and leave. Any future takeover policy needs its own fixed electorate, quorum, notice, and dispute rules before release. Existing non-owner ledger actions continue only where already authorized. A role change never confers consent on behalf of other or unlinked participants.

An owner cannot weaken this baseline for everyone. Any delegation is granted by the affected account itself. A targeted invitation that is forwarded still requires the intended recipient’s authentication. Generic invitation possession never proves a participant identity.

## Correcting a mistaken identity

Before any accounting activity or approvals, both parties can cancel a binding proposal or an unused binding through an audited workflow. After activity, do not fix mistakes by swapping account IDs or renaming people.

Distinguish a never-bound placeholder from a departed person. Removing access does not free that person’s accounting identity. The same account may explicitly rejoin its previous participant after renewed membership authorization; a different person receives a new participant ID. Reviewing history alone cannot authorize takeover of a departed participant.

Use a correction request that shows the participant, old and proposed accounts, affected expenses, existing balances, and exactly what will change. Require acceptance from the incoming account, outgoing account, and group owner. Corrections to confirmed allocations require affected counterparties’ consent as well. If the outgoing account is inaccessible, recover that account first; an owner alone cannot declare a different person to be its controller.

A disputed or unrecoverable case remains visibly disputed. Owner/support actions can freeze new attribution or remove future access, but cannot silently reassign past obligations. Account recovery restores the same account; it does not replace an accounting party.

To avoid trapping unrelated group work, a new verified participant may be created for the intended incoming account while the original participant/history remains disputed. No balance moves automatically. A bound account can dispute its own identity without the mistaken holder’s permission; this flags affected attribution for review but cannot delete history or transfer access. A refused correction remains refused, rather than expiring into approval.

### Lost account with no recovery path

The most common real case: a device-only user loses their phone without a recovery method and signs up again as a new account. They are a different account, and the old account cannot accept a correction. Do not rebind the old participant. Instead:

1. The new account joins normally and gets a new participant.
2. Anyone in the group may propose a **balance transfer**: an adjustment entry moving the old participant’s net balance to the new participant. It is an accounting entry, not an identity change; the old participant’s binding and history stay unchanged.
3. The transfer takes effect only after the new account and every counterparty with a nonzero balance against the old participant approve it (plus the owner, where one exists). Until then the old participant is shown as “Account lost — balance pending transfer.”
4. The audit trail records the proposer, approvers, and amounts. The old participant is then marked inactive for new expenses.

Historical bindings remain immutable. A correction appends an adjustment and provenance. It never makes a new participant controller appear to have authored or approved old events. This is also needed for errors with a zero net balance: zero does not mean there was no history.

| Binding/request state | Allowed next state and evidence |
| --- | --- |
| Never-bound placeholder | Pending claim after authenticated request or authorized invitation |
| Pending claim | Active after both approvals and all transaction checks; otherwise rejected, cancelled, or expired |
| Active binding | Historical after explicit departure/correction; disputed status can coexist with the retained binding |
| Historical binding | Same-account rejoin through a new binding version; different-account replacement only through the correction workflow |
| Rejected/cancelled/expired request | Terminal; a new request gets a new ID and new evidence |

Store immutable binding/event revisions; closing a binding appends an end event and updates the active projection in the same transaction. Attribution uses the binding referenced by the accepted revision, never a lookup of whoever happens to hold the participant today or a client-supplied expense date.

## Expense entry and confirmation

This section is the recommended phase-4 product behavior. Identity-only releases keep existing recorded entries visible, preserve authorship, and must not describe them as approved by other accounts. Removing the existing owner-as-placeholder-consenter behavior may require rejecting those specific approval-dependent operations until provisional workflows are available; do not fabricate votes to maintain compatibility.

Keep three concepts separate: who entered the expense, who is said to have paid, and who shares the cost.

- Always derive the author from the authenticated session. Store the selected payer as a group participant reference, independently of the author.
- An account can attest its own payment. Recording another payer creates a proposal until that payer confirms. For multiple payers, each payer confirms their contribution.
- In the strict default, every account whose allocation changes must approve the exact revision before it becomes confirmed. Approval covers payer contributions as well as shares, even where net balance changes cancel out.
- Recipients confirm repayments. A sender’s claim alone never reduces confirmed debt. Corrections, deletion, restoration, date changes affecting eligibility, and recurring occurrences use the same rules.
- Drafts and proposals appear immediately with a clear status, but stay out of confirmed balances, settlement suggestions, and confirmed personal totals. Show provisional group accounting separately. Do not mark an expense partially confirmed or post a subset of its allocations.
- Placeholder participants can have provisional accounting, clearly labeled “account not linked.” An owner can manage that record but cannot provide the absent person’s consent. On joining, accepting the identity binding does not also accept past debt: historical expenses require a distinct review and approval step, with batch approval available.

Default flow example: Alice enters “Bob paid $90; Alice and Bob share equally.” Alice has approved her own $45 allocation by submitting. Bob must approve his $90 payment and $45 share. Until then, the entry is pending and changes neither confirmed balance.

To keep repeated entry practical, an account may explicitly authorize a particular account to submit on its behalf in one group, with a per-expense cap, aggregate cap over a stated period, currency, permitted actions, and expiry. Never infer this from friendship, owner status, or role. Repayments, identity changes, and account consolidation remain excluded. Prohibit transitive delegation. Consume aggregate allowance atomically so parallel or split expenses cannot exceed it. Recheck active delegation and both memberships at commit; revocation affects uncommitted proposals. Record delegated authorization in each event. Batch review is preferable to broad delegation.

Freeze participant eligibility and allocations in each proposed expense revision. New group members or changed join dates cannot silently redistribute confirmed historical expenses. Any recalculation becomes a new proposal.

Approval is bound to a server-computed hash of the expense revision, exact integer amounts/currency, allocations, membership and binding revisions, and required approvers. Any relevant change makes the proposal stale. Apply the whole ledger change, approvals, audit event, idempotency result, and feed updates in one transaction.

Version the canonical approval serialization. Include the environment, group, request ID/kind, expense revision, fixed allocations and payer contributions, currency/exchange-rate inputs, policy version, binding generations, and required account IDs. Never accept the hash as proof of authorization; it binds separately authenticated votes to the reviewed contents. A batch-approve action binds an explicit list of request IDs and hashes, not a query such as “approve everything pending.”

Proposal states are `PENDING -> CONFIRMED | REJECTED | CANCELLED | EXPIRED | STALE`. Terminal states cannot be reopened or reinterpreted as approval. At finalization, revalidate all evidence and apply one complete balanced revision. Rejection, timeout, a missing participant, or a departed approver does not reduce the quorum or replace them with the owner. Disputed confirmed entries keep their historical record; the UI marks the disputed amount and excludes it from undisputed settlement suggestions pending an approved correction. Recurring jobs create proposals under the same rules and cannot act as an owner or rely on an expired template creator’s authority.

Use separate fields for identity assurance (`LEGACY`, `ACCOUNT_LINKED`, `DISPUTED`), posting status (`DRAFT`, `RECORDED`, `CONFIRMED`, etc.), and sync status. Sync success never means identity verification or expense consent. Group and personal reports must use the same versioned inclusion rules, including treatment of legacy and disputed entries.

## Protection across groups

Every request resolves its account from authentication, checks live membership and permissions, and scopes object lookup by group and object ID. Knowledge of an ID or an owner role elsewhere grants no access. Apply this to exports, history, searches, photos, notifications, recurring jobs, and approval endpoints as well as expenses. Reject ambiguous mixed credentials. Never let a body, header, object key, or URL replace the authenticated principal.

Normal receipt/photo reads require the requester’s own session and current group access. Do not retain an unauthenticated signed-URL fallback for ordinary app rendering; use an authenticated fetch or same-origin session route. Explicit export/share creates a user-controlled copy outside this guarantee. If a separately approved transfer feature must use a bearer URL, cap it at five minutes, one object and method, prevent caching/logging/referrer leakage, and document that another holder may access it until expiry. Such a URL is an exception, not evidence of isolation.

Uploads need the same protection: bind the upload to account, group, expense, digest, size, method, and a unique attempt ID. Put bytes into an attempt-scoped quarantine object and recheck live authority when publishing receipt metadata. Object storage and SQL cannot share a transaction: a rejected/revoked upload may leave a private orphan for cleanup, but never a visible receipt in another group. Background workers carry explicit scoped authority and revalidate it; they must not infer the user from the currently active UI profile.

Within the write transaction, recheck the session/account revocation state, membership revision, participant bindings, proposal status, and ledger version. A revocation or identity change racing the request must make the write fail or retry authorization.

Define the ordering precisely: a mutation that commits before revocation is a valid old-session operation and remains attributed to that account; a mutation ordered after revocation must fail. Canceling a request locally cannot undo a committed server effect. Use strongly consistent authoritative checks and conditional writes for these fences, rather than an eventually consistent authorization cache. Reads already delivered before revocation cannot be recalled.

### Mutation envelope and idempotency

All mutation endpoints, including joins, approvals, profile changes, imports, and upload publication, validate an envelope containing `operation_id`, `expected_account_id`, `environment_id`, protocol version, and relevant expected group/membership/binding/entity revisions. Expected values are preconditions, never authority. The server derives account/session/device and allowed actions independently. A new group has no existing membership revision; that exception must be explicit in its command schema.

Idempotency keys are unique within `(environment, account, group-or-account-scope, operation_id)`, with a canonical semantic request hash. Authenticate and authorize before looking up or returning an earlier result. A different payload under the same key is a conflict. A retry after revoked access cannot retrieve protected cached results. Reauthentication of the same account does not change semantic operation identity; changing the target account or group does.

| Failure | Client behavior |
| --- | --- |
| `ACCOUNT_CHANGED` / environment mismatch | Stop; preserve the original profile’s draft; no automatic identity rewrite or retry |
| `IDENTITY_CHANGED` / stale membership generation | Refetch in the correct profile and require review |
| Expired session | Reauthenticate the same account, then revalidate the command |
| Revoked access | Stop and seal local data per retention policy; never replay via another membership |
| Timeout / unknown commit result | Query/retry the same operation under the same authorized account; never mint a new operation merely because the response was lost |
| Revision/approval conflict | Show a conflict or stale proposal; no last-writer-wins change to identity or consent |

Personal cross-group summaries use explicit binding evidence and confirmed allocations attributable to the authenticated account, including its historical binding periods, and only data the account is currently authorized to retrieve. Exclude unbound names, other people’s rows, provisional entries, and disputed legacy attribution. A historical binding alone cannot bypass revoked group access. Group owners get no access to another member’s personal cross-group summary.

Never net balances between groups automatically. Any future cross-group settlement feature needs a separate consent flow and independent authorization in each group.

Imports, OCR, bank messages, and share extensions create drafts. They cannot establish an account binding, identify a payer from a matching name, or bypass approval. Import mappings require explicit confirmation; ambiguous source names or duplicate CSV columns must be resolved or rejected before posting.

## Protection across devices

Each new device signs in to the existing account and gets its own session and revocable refresh credential. Use short-lived access tokens, rotated refresh credentials with replay detection, and server-side revocation. Validate issuer, audience, environment, account, session, expiry, and credential generation; never accept a staging credential in production. Mobile credentials stay in secure storage; browser sessions use secure HttpOnly cookies and mutation guards. Device-bound key proof can strengthen native refresh protection where platform support permits; it does not replace membership checks.

Initial bounds: access tokens expire in five minutes. Web sessions expire after seven days idle or thirty days absolute, whichever occurs first. Native sessions use rotating refresh credentials in secure storage and expire after ninety days idle, with no fixed absolute limit, so mobile users are not signed out monthly; revocation, policy-epoch changes, and replay detection still end them immediately. Server revocation is checked on each protected request and fenced again on writes, so the access-token TTL is not a revocation delay. Use a strict algorithm/key allowlist and bounded clock skew. Store refresh-token digests, family relationships, and consumption state. Rotate atomically and serialize refreshes per client session. A consumed token reused outside the accepted protocol revokes its family and requires reauthentication; do not add a general old-token grace period to hide concurrency bugs. A lost refresh response may require sign-in again; it must not rebind accounts.

Browser cookies are host-only, Secure, HttpOnly, and have an explicit SameSite policy; state-changing requests require CSRF protection and an exact permitted Origin. Regenerate sessions after authentication and recovery. Provider redirects and native callback handlers accept only configured destinations. These OAuth/refresh requirements follow [RFC 9700](https://www.rfc-editor.org/rfc/rfc9700.html); the time limits above are proposed app policy.

An optional QR pairing flow authorizes a pending device session, not an account merge. Bind a high-entropy, single-use, expiring challenge to the initiating device key and intended account. Both screens show the account and a matching verification phrase; a currently authenticated device approves after recent authentication. A typed short code can locate the request but cannot alone authorize it. Completion is atomic and invalidates replay.

Pairing expires after five minutes. The initiating device must prove possession of its key when collecting the approved credential; knowing the QR/code cannot collect it from another device. Show “Add this device to account …” with the requested access, rather than a generic approval prompt. Bind approval to the exact pending device key; cancellation or account switching invalidates the challenge. If that device cannot establish protected key possession, use ordinary sign-in rather than weakening pairing.

Show a device/session list with last activity and individual revocation. Treat friendly device names as labels, not authenticated hardware identity. Detect reinstall/restore with an installation marker excluded from portable backups and a device-key binding; absent/mismatched markers require sign-in and a new registration even if secure storage retained old material. Restoring a backup must not clone an active refresh identity. Synced account passkeys can legitimately sign in on a new installation; they do not make it the old device.

Recovery begins in an unauthenticated, purpose-specific context with no group access. It creates neither an anonymous cloud account nor a temporary membership. Ignore any prior account as a recovery destination: the verified recovery proof selects the target account. The server only issues/revokes that account’s credentials; it never transfers memberships, claims, votes, or push tokens from another account. If replacing a locally active profile, use the crash-safe switch below.

Normal device addition leaves existing devices signed in. Lost-device recovery follows the explicit policy above; consuming a recovery secret revokes existing session families, invalidates pending credential/link challenges, and issues a new session for the same account. Alert pre-existing account channels without sending secrets. Device-specific revocation remains available after ordinary sign-in. A notification is evidence of neither receipt nor approval. Without sufficient proof, refuse recovery rather than moving memberships based on a claimed name or email.

## Account switching, offline work, and browser tabs

**Initial rule: one account per installation.** Today every identity change runs `wipeAllData` (`src/features/settings/SettingsSheet.tsx`). Keep that model for phases 1–3 and make it safe: every identity change is a journaled wipe-then-switch (steps below), and private data is never rendered until the stored profile metadata matches the authenticated account and environment (I9). Multiple simultaneous account profiles on one installation are an optional later feature; when built, they use the partitioning below.

For multiple profiles, use a separate local SQLite database and receipt directory for each `(environment_id, account_id)`. Partition browser stores, service-worker caches, query keys, cursors, drafts, duplicate detection, item/merchant memory, and share inbox state by the same boundary. Group keys add `group_id`; identifiers from staging must never resolve against production. Staging and production builds use different app identifiers, secure-storage access groups, app-group containers, API endpoints, and provider configurations, as well as environment-keyed storage. Partitioning remains necessary even with different app IDs. Because `ios/` is hand-maintained with a Share Extension and App Group, a separate staging identifier also needs its own extension bundle ID, App Group, signing, Firebase config, associated-domain files, and a build-script variant. Until that ships, environment-keyed database names and secure-storage keys are the required interim step. App links, receipt downloads, and notification handlers must validate their environment.

Namespace separation prevents application mixups; it is not encryption or authentication. Encrypt sensitive native profile storage with a per-profile key protected by platform secure storage, exclude refresh secrets and plaintext private files from transferable backups, and clear temporary previews/clipboard exports where the app controls them. On a shared device, switching to a signed-out profile requires that account’s authentication. Reusing the same OS biometric does not establish that two human users are different account holders. Document any offline-unlock choice and its limits. In browsers, avoid persisting sensitive shared-device data by default; same-origin isolation does not protect against a compromised script or browser profile.

Account switching is an explicit state machine:

1. Persist a switch intent with operation ID, old/new profile references, and stage; block new actions and increment a local session generation. Do not store secrets in the journal.
2. Stop sync, uploads, subscriptions, scheduled callbacks, and notification handlers. Drain or cancel in-flight work; retain the original account on any request that already committed.
3. Close the old account’s stores and detach its views. Keep its pending outbox sealed in that profile or delete it only at the user’s request.
4. Authenticate the destination account, prepare its empty/existing isolated stores, and verify their account/environment metadata. Write the new credential to a separate secure-store slot, then commit the active-profile pointer and journal stage. Resume only after all three agree.

SQLite, secure storage, the filesystem, and a remote server cannot participate in one atomic transaction. On restart, reconcile the journal, credential slot, and database metadata before rendering any private content. Resume a proven completed switch, return to the intact original profile when appropriate, or show a signed-out recovery screen. Mismatch never means “use the current database.” Deletion/cleanup happens after the switch commits. A crash or cleanup failure may retain an inaccessible old profile; it must not expose it to the new account. Recovery completion uses the same mechanism, with a key-bound completion/status operation or fresh sign-in if the response was lost.

Every asynchronous callback captures account, environment, session generation, and group context and must match them before changing UI or storage. A share item arriving without an account choice remains quarantined; switching accounts never silently transfers it. An item addressed to a different account may be discarded instead. App extensions and background uploads obey the same fences even when the main app is not running. Fetching authorization context must not start background work before the profile is fully established.

Every queued write stores the expected account, environment, group, membership/binding revisions, and operation ID. The server compares expected account to the authenticated principal as a precondition; it never uses that field as authentication. A mismatch returns `ACCOUNT_CHANGED` and is never retried under the new account. Old binding revisions return `IDENTITY_CHANGED` and require review. Reauthentication to the same account may safely resume appropriate pending writes.

This also protects a stale browser tab: if the shared cookie changes from Alice to Bob, Alice’s old form must fail even if Bob also belongs to the group. Broadcast account/session changes between tabs, but enforce the precondition server-side because broadcasts can be missed. Read responses and cache hydration carry account context so late Alice responses cannot render in Bob’s UI. Protected API responses should not enter shared HTTP caches.

Guard reads as well as writes with the expected account context where the client has one. The response identifies its account/context generation; mismatches discard data before cache insertion. Serialize browser authentication transitions across tabs where supported and bind login/logout completion to a server-side browser authentication-context generation. A stale login cannot create a usable session after logout. Cookie responses already in flight cannot always be recalled: a late cookie change may force reauthentication, but must never revive a revoked session or authorize displaying a mismatched profile. Re-bootstrap the actual server session before showing private content. Broadcast is an optimization, never the authority for these decisions.

### Push and notification privacy

An offline sign-out is invisible to the server until it reconnects; already queued APNs/FCM deliveries may arrive after server revocation. Therefore “old notifications never reach the device” is not achievable. Require that such messages reveal no old account’s private content and cannot open it.

- The OS-visible payload is always account-neutral (for example, “Open MoniSplit to check for updates”), with no names, amounts, group titles, receipt URLs, or account/group IDs. Prefer silent wakeups where supported; do not depend on client filtering before the OS displays a notification.
- An opaque event reference and registration generation are routing hints, not authorization. The app fetches details only for the active authenticated account after live access checks. Unknown or stale events are discarded without switching accounts.
- **Deliberate exception (group rename only):** when an owner renames a group, every other live member gets a push whose body names the old and new group title (`"<old>" is now "<new>"`, kind `renamed`, with the usual sealed `ref`). This was an explicit product decision. It is bounded to the group title, to accounts that are live members of that group at send time, and to tokens currently bound to those accounts; the residual risk is that a phone reset offline may still display a title meant for its previous account. No other push kind may carry names, amounts or titles.
- Bind registrations to installation proof, environment, account, session, and monotonically increasing registration generation. Prove control of the push endpoint using a challenge delivered to it before accepting a new installation binding; token text alone is insufficient. Check generation when sending and when registering/unregistering so an old delayed callback cannot steal a token back or delete the new registration. Revoke server-side when the server observes logout/session revocation; retry offline cleanup when connectivity returns.
- Use short delivery TTLs and clear app-controlled delivered notifications on sign-out. Some generic queued notifications may still arrive; this is accepted delivery behavior, not private-data leakage.

Server revocation prevents future server access but cannot erase information already seen or copied on an offline device. Local profile locking and storage protection reduce exposure without claiming remote deletion guarantees.

## Consolidating duplicate accounts

Signing in, adding a credential, adding a device, recovery, and consolidating accounts are five distinct operations. Only the last considers combining access.

Consolidation requires fresh proof of control of both accounts, a preview of all groups/roles/claims/pending operations, and explicit confirmation. If both accounts represent different participants in any group, block automatic consolidation, even if their balances are zero. Resolve those group identities through the correction workflow first. Never select the phone’s participant or higher role automatically.

Do not increase group roles or revive revoked access as a consolidation side effect. Preserve historical author IDs and use an audited account-successor mapping for valid consolidated-account views. Invalidate pending approvals that relied on distinct accounts, retire old sessions, and issue new sessions for the surviving account. Offline writes from the retired account require review; they are never silently relabeled. A support operator cannot override proof of both accounts by matching names.

| Group situation | Consolidation rule |
| --- | --- |
| Only one account has access | Transfer exactly that account’s existing role and binding with audit evidence; never upgrade the role |
| Both accounts have compatible unbound memberships and the same role | Reconcile only after preview; record both source memberships and invalidate their old generations |
| Roles differ, either access is revoked, or ownership would be lost | Block until an ordinary, separately authorized membership/ownership workflow resolves the conflict |
| Distinct current or historical participant identities would be conflated | Block; require the correction workflow, regardless of net balance |

Freeze security-sensitive operations on both accounts while consolidating and fence every affected membership. Large multi-group consolidations cannot assume an unlimited transaction: use a durable operation journal, staged successor mappings, and one final activation point; readers and writers must never see a partially consolidated account. If this cannot be implemented within the database’s tested limits, impose a supported size limit and refuse larger consolidations. After activation, old credentials/sessions cannot follow the successor mapping to authenticate; credential reassignment and new sessions require the explicit consolidation result. The mapping serves history and migration, not an authorization shortcut.

Consolidation must not weaken either account’s security policy. If policies/recovery credentials are incompatible, resolve them while proving both accounts first. Keep source account tombstones to prevent reuse. Deletion and later registration with the same email/provider must not resurrect old memberships or ledger history; any allowed new account receives a new account ID and fresh invitations.

## Reports and user-visible identity

Use a group-scoped participant reference in the UI, for example `Alex · P7K4`, plus `You`, `Account confirmed`, `Pending claim`, or `Account not linked`. The suffix is a non-secret disambiguator, collision-checked within the group. It is never an authentication factor. Full names and avatars alone are insufficient. Show full account details to the account holder; do not expose email addresses or global correlatable account IDs to every group member.

Before save, keep the account, group, payer, and split visible together. Navigating to a different group does not retarget an already open form. Any explicit move creates a new draft requiring participant mapping and review.

Exports include schema version, immutable group/expense/participant IDs, payer and split IDs alongside names, binding references, expense revision, confirmation/dispute status, and coverage/as-of information. Historical events retain name snapshots; current labels can be shown separately. Renaming a participant does not rewrite attribution. Default group exports use group-scoped actor references; personal/admin-authorized exports may include account IDs where permitted. No credentials or private login destinations belong in reports.

Build each export from one consistent authorized ledger snapshot and record its revision/watermark. Recheck authorization at download for generated artifacts; partial sync, pending local entries, and mixed confirmation states are explicit. An import/export join uses immutable IDs plus environment/group context, never display names. Aggregate different currencies separately unless the user selects a dated conversion policy; do not turn a currency mismatch into apparent identity misattribution. A downloaded copy cannot be remotely revoked.

## Operational tooling

Production builds must not include a reachable mock-auth route or a switch that enables one. Enforce this using deployment identity and independently provisioned resources/keys, not a blacklist of known hostnames or `APP_ORIGIN`, which can be misconfigured. Missing/unknown environment configuration fails closed. CI verifies the production artifact cannot issue test sessions under any Host header, alternate `workers.dev` URL, or mock-auth variable. Configure canonical ingress hosts explicitly and disable unused alternate origins where practical.

Seed tooling accepts only explicitly allowlisted local/staging deployments, verifies their environment through the configured trusted endpoint, refuses redirects, and has no production override. A self-reported “staging” JSON response alone is insufficient. Keep provider clients, signing keys, databases, buckets, push credentials, cookie origins, and app-association files separate. Unknown destinations fail closed. Test invitation links are short-lived and never contain production account credentials.

Support/debug access uses named, least-privilege roles and audited actions; no “log in as user” or “mark identity verified” bypass. Alerts detect forbidden account merges, duplicate active bindings, stale-session writes, and unexpected test-auth enablement. Logs contain correlation IDs and appropriately restricted account references, not OTPs, recovery secrets, full invitation URLs, receipts, or tokens. Audit events are append-only through application APIs with controlled retention; tamper evidence/backups strengthen detection but are not proof against an administrator controlling all storage.

## Migration and release order

| Phase | Deliverables | Exit gate |
| --- | --- | --- |
| 1. Containment | Prevent occupied/departed-participant takeover; owner claim approval plus recipient acceptance; recipient-pinned invitations; no viewer self-claims or owner stand-in votes; account preconditions on old write paths; journaled wipe-then-switch on every identity change with no rendering until profile metadata matches (I9); environment-keyed local storage; generic push payloads; authenticated receipt access; report IDs; production/test separation | Regression tests prove old endpoints cannot bypass these restrictions, and no identity change on a device can show the previous account’s data. Block affected operations with an actionable error where the new workflow is not yet available. |
| 2. Accounts and sessions | Backfill account IDs; distinct devices/sessions/credentials; mandatory verified methods for new cloud users and for any new create/join by legacy device-only accounts; email login enrollment prompts; lost-account balance transfer; environment-separated credentials; safe recovery without merge; challenge service and push registration generations | Existing users can secure the same account and sign in on another device without moving memberships. Recovery and linking no longer call merge logic. |
| 3. Binding and client cutover | Versioned bindings and relational constraints; protocol guards across web/native/extensions; separate staging app identifiers; isolated per-account databases only if multiple profiles per installation are built | Crash/race tests pass; membership removal/rejoin cannot revive old queues; ambiguous migrated data remains sealed. |
| 4. Consent, separately approved product release | Frozen allocations, proposal/confirmed views, placeholder history review, corrections, bounded delegation | Shared ledger/report inclusion rules pass across mobile and web; old clients cannot post around consent. |
| 5. Stronger credentials and optional consolidation | Passkeys and explicit protected policy; dedicated conflict-aware consolidation | Recovery cannot downgrade policy; consolidation cannot conflate participants, elevate roles, or expose intermediate state. |

Phases are dependency boundaries, not permission to postpone all safety fixes. Phase 1 must immediately refuse legacy recovery/link attempts that would absorb an existing account. While a legacy recovery route remains, the server must verify its throwaway caller has no memberships, bindings, linked credentials, or retained group/accounting history, and prohibit any merge; a client-side “fresh identity” check is insufficient. If that cannot be enforced, gate that route until phase 2 and keep ordinary existing-device access working. Replace short codes as standalone authorization with the challenge design; until then, apply endpoint-wide budgets and restrict the legacy route rather than claiming a per-target lockout exists.

Full session-bound push revocation depends on phase 2; account-neutral payloads do not. Removal of placeholder stand-in approval in phase 1 means affected approval-dependent commands return `UNLINKED_CONSENT_REQUIRED`, not fake votes. Ordinary recorded expenses retain their original status until phase 4. New reported guarantees must correspond to the phase actually deployed.

### Backfill and cutover rules

1. Inventory accounts/credentials, duplicate active claims, access/participant disagreement, revoked memberships, ownership, device secrets, and local pending queues. Record counts and per-group/per-participant totals in a migration manifest. Resolve conflicts explicitly; do not choose a winner by name, last-seen time, or row order.
2. Create account records for the union of existing principals, including web-only identities and historical/deleted actors. Preserve valid UIDs. Historical missing actors become non-authenticating tombstones; do not accidentally reactivate them. Upgrade existing device credentials to one legacy device registration per account and preserve known revocation state.
3. Backfill binding provenance as `LEGACY`; do not fabricate dual approval or historical binding dates that were never recorded. Preserve existing participant IDs, amounts, expense authors, and role relationships. Dual-write compatibility projections transactionally and compare them before switching the authoritative read path. Reject conflicting rows before enabling uniqueness constraints.
4. Migrate each local database using stored account/environment provenance, a backup, and a checkpoint. Rows with clear original ownership retain it, including pending outbox entries. Shared rows without enough provenance are quarantined; never assign the entire old database to the account that signs in next. Do not silently discard unsynced work to achieve isolation.
5. Introduce a one-time legacy credential exchange restricted to the original environment and authenticated legacy account. An old token lacking issuer/environment claims is never accepted as a new-format token. If its origin cannot be established, require account recovery rather than guessing. Revoke old credentials after a bounded, explicitly dated rollout window and verified replacement access.
6. Gate commands by server-side protocol/capability version before enabling each new policy. Older clients can retain safe read access but receive `UPGRADE_REQUIRED` for affected writes. Read-only older clients must not display provisional data as confirmed; filter unsupported states or require an upgrade. Stop obsolete cron/recurring workers as well as old interactive endpoints.
7. Before cutover, compare ledger totals, access, ownership, credential ownership, active bindings, and queued operation attribution. Validate crash recovery and a restore rehearsal. Activate authoritative state only after checks pass. Rollback may pause writes or restore a compatible build; it must not re-enable implicit merges, erase consent, or revive revoked credentials.

Keep legacy recorded, provisional, disputed, and confirmed totals distinct. Existing users may later attest an explicit set of historical revisions; counterparties approve where the consent policy requires it. Legacy rows without trustworthy binding evidence cannot become “my verified expenses” merely because the current account claims the participant.

A database restore can resurrect previously revoked sessions/codes. Disaster recovery must invalidate all restored authentication challenges and session families, rotate the global authentication epoch/keys as appropriate, and require sign-in again before reopening traffic. Reconcile in-progress migrations, consolidations, and external uploads from their journals. A backup restore cannot silently roll security state backward.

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
| Anonymous user taps a group invite | Must complete a permitted account sign-in before joining; no anonymous cloud account created |
| User gets a new phone and uses the same enrolled, permitted credential | Same `account_id`, same groups and bindings; no merge |
| User uses a new login method with matching email text | No implicit account lookup/merge by email; explicit method-linking or account-creation flow |
| User changes a contact email | Same `account_id` and history; old address notified; no automatic change to login methods |
| Protected account; attacker has only an email/provider proof | No full session, new strong credential, or policy downgrade; restricted recovery only |
| Consolidation accounts hold different group participants at zero balance | Consolidation blocked pending explicit identity correction |
| Cross-group receipt/export/history/notification/recurring request | Denied regardless of ID knowledge or role in another group |
| Approval replay after revision, binding, delegation, or policy change | Stale/rejected; no ledger mutation |
| Interrupted migration or identity switch | Recovery selects only the original account’s data or quarantines ambiguity |
| Account recovery on a phone holding another person’s identity | Previous identity’s memberships, claims, and local data are not merged into or shown under the recovered account |
| Crash between server recovery commit and local wipe | Restart shows neither account’s data under the other |
| Participant-bound invite opened by a different account | Redemption refused; participant stays unbound |
| Member leaves; another member claims their participant | Claim blocked; history review does not permit takeover; new person uses a new participant |
| Owner disappears/deletes account without an accepted successor | Owner-only actions freeze; no automatic promotion or stand-in consent |
| Staging and production builds on one device | No shared database, identity, cursor, or token; a staging token is rejected by production |
| Identity reset offline, then another account signs in | Queued pushes may arrive but disclose no private content; fetching old details is denied |
| Guesses span many accounts/IPs and challenge resends | Per-challenge and rolling target/endpoint limits apply; resend cannot reset the target budget; no short-code-only recovery |
| Normal receipt URL used by someone without group access | Denied even if the capability issuer still has access; explicit exported copies are outside this guarantee |
| Seed script or mock auth pointed at production (including `workers.dev`) | Refuses to run |
| Two first sign-ins concurrently create the same credential | One credential owner/account; no session for the losing account |
| OAuth credential-link callback arrives after account switch | No credential attached to the newly active account |
| Apple supplies no fresh email/name, or uses a private relay address | Existing provider subject resolves correctly; no email-based identity inference |
| Invitation link fetched by an email scanner | No consumption, membership, or binding mutation |
| Sole owner sends themselves an invitation to an old placeholder | No self-approval shortcut; the independent-approval rule still applies |
| Inviter loses owner authority before invite acceptance | Acceptance fails or needs a newly authorized invitation |
| Revoked account rejoins the same group | New membership generation; old outbox writes/votes remain invalid |
| Request guard matches zero rows inside a batch | Whole mutation aborts; no later statement commits |
| Account B reuses account A’s operation ID | No A result returned; independent account scope or denied request |
| Lost response after a valid mutation | Same authorized operation returns its single effect; no duplicate expense |
| Lost refresh response or two concurrent refreshes | No identity change; stale-token reuse handled under the explicit family policy, possibly requiring sign-in |
| Old push registration/unregister arrives after account switch | Generation check rejects it; current registration remains intact |
| Old browser login/logout response arrives late | Revoked/stale sessions remain unusable; re-bootstrap or sign-in, never mismatched profile display |
| Revocation occurs during receipt upload | No publication; any orphan bytes remain private and are cleaned up |
| Parallel delegated expenses exceed the aggregate allowance | At most the authorized amount commits; excess proposals remain unconfirmed |
| A batch-approval list changes after review | Hash/list mismatch; new items are not approved |
| Remove last passkey from protected account | Policy does not weaken; operation blocked without permitted replacement/recovery setup |
| Consolidation crashes between staged group changes | No partial access becomes active; journal resumes or aborts before final activation |
| Deleted account registers again with the same login destination | Old identity/memberships are not resurrected |
| Unknown environment, forged Host, or production with mock variable | Fail closed; no test session or test data created |
| Restore a database backup containing formerly valid sessions | Restored sessions/challenges cannot authenticate; recovery runbook forces reauthentication |
| Device-only user loses phone and signs up again | New participant; balance transfer from old participant only after new account and counterparties approve; old history unchanged |
| Sole owner deletes account | Must hand over or confirm ownerless; ownerless group still allows viewing, export, and repayments |
| Owner marks an unused placeholder as themselves | Allowed only while it has no history or previous binding; otherwise normal claim rules |
| Legacy device-only account tries to create or join a group | Must add a verified login method first; existing groups unaffected |
| Google sign-up adds email login, then signs in by email on a new phone | Same `account_id`; no merge |
| Any identity change on a device, including crash mid-switch | Previous account’s data never rendered; journal resumes, restores, or shows sign-in |

Run these as worker authorization/transaction tests, mobile storage/sync tests, browser multi-tab tests, and end-to-end tests with two accounts, overlapping/non-overlapping groups, and three devices. Add property-based sequences of joins, switches, revocations, recoveries, and retries; assert identity and ledger invariants after every step. Production monitoring should count authorization mismatches and binding conflicts without logging tokens, invite codes, receipt contents, or private sign-in destinations.

Test reads and writes with a malicious client that omits or forges every expected-identity field. Inject crashes before and after every journal/secure-store/DB transition, reverse response delivery order, simulate offline sign-out, and race revocation against the transaction commit. Assert both the API response and the database/cache/file contents: “the request returned an error” alone does not establish that no effect committed. Track I1–I8 coverage as a release artifact. Phase-4 tests are required before claiming expense consent; earlier releases must still pass identity isolation tests.

## External design references

The account/group binding, consent policy, and migration decisions above are proposed specifically for this app. Supporting security principles:

- [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html): deny by default and validate authorization for every requested resource.
- [OWASP Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html): session lifecycle, revocation, and reauthentication around sensitive events.
- [W3C Web Authentication](https://www.w3.org/TR/webauthn-3/): credentials map to relying-party accounts through account-specific user handles.
- [OWASP Passkey Security](https://cheatsheetseries.owasp.org/cheatsheets/Passkey_Security_Cheat_Sheet.html): credential lifecycle, user verification, and recovery limitations. Protected mode and its exact recovery requirements above are app-specific policy.
- [RFC 9700, OAuth 2.0 Security Best Current Practice](https://www.rfc-editor.org/rfc/rfc9700.html): OAuth flow protection and refresh-token replay handling.
- [Apple: Authenticating users with Sign in with Apple](https://developer.apple.com/documentation/signinwithapple/authenticating-users-with-sign-in-with-apple): provider identifiers and user information availability.
- [Apple: Bringing new apps and users into your team](https://developer.apple.com/documentation/signinwithapple/bringing-new-apps-and-users-into-your-team): explicit subject migration for app transfers.
- [Apple App Review, login services](https://developer.apple.com/app-store/review/guidelines/#login-services): verify the current equivalent-login requirements at submission.
