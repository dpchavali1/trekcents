# Data inventory

Every place MoniSplit stores data about a person: where, who owns it, who can read it, how long it lives, what
deletes it, and which test proves the deletion. `PRIVACY_POLICY.md` must match this file; when they disagree, one of
them is a bug (see "Gaps").

**Rule:** a change that adds, moves or copies stored personal data (a table, column, JSON snapshot, file, storage key,
cache or third party) updates this file in the same PR, including the deletion path and its test.

Built 11-08 from main 66340ec (docs/PROCESS_HARDENING_PLAN.md step 2). Paths: `worker/src/` unless prefixed; app
`src/`, web `web/src/`. DA = account deletion (`deleteAccount`, membership.ts ~910-985). GD = group deletion
(`deleteGroupRows`, groupData.ts; owner `deleteGroup` or admin-scheduled cron, groupDeletion.ts; rows a past deletion
left behind go via the admin orphan cleanup, `deleteOrphanStmts`, tested in admin.test.ts). FM = name replaced
with "Former member".

## Server (Cloudflare Worker)

Bindings: D1 `DB` (shared with the admin Worker), R2 `RECEIPTS` (`receipts/<groupId>/<receiptId>[.<attempt>].jpg`, no
object metadata). No KV, no Durable Objects; `EDGE_LIMIT` is an in-memory IP rate limiter, nothing persisted.
Daily crons: consumer 03:17 UTC (`cleanupReceipts`, `sweepRequests`, `cleanupExpiredAuth`, `executeDueGroupDeletions`);
admin 03:37 UTC (`purgeExpired`, metrics, audit checkpoint, `job_runs` > 90d).

### Account and sign-in

| Data | Readers | Retention | Deletion | Test |
|------|---------|-----------|----------|------|
| `devices` (uid, secret hash, last seen) | auth | account lifetime | DA | worker/test/delete-account-privacy.test.ts |
| `web_identities` (plain email, uid; provider `email` only since 10-18; the 7 pre-launch Google rows were deleted from prod 11-17, accounts kept) | own account; admin sees masked email | account lifetime | DA | delete-account-privacy |
| `web_sessions`, `native_sessions` (hashes, uid) | auth | web idle 7d / absolute 30d; native idle 90d; cron deletes 24h after expiry | DA, cron (cleanup.ts) | cleanup.test.ts, delete-account-privacy |
| `auth_flows` (uid, mock email) | auth | 10 min; cron +1h | DA, cron | auth-flow-limits, cleanup |
| `email_codes` (unsalted SHA-256 of email) | auth | 10 min; cron +24h | cron only (not DA) | cleanup |
| `link_codes`, `recovery_codes` (hash, uid) | auth | 5 min; cron +24h | DA, cron | delete-account-privacy, cleanup |
| `rate_limits` (keys hold raw IP, uid, email hash or admin ID hash for website traffic reports) | none | rows > 24h old deleted by the daily cron, so up to ~48h | cron only | cleanup.test.ts, admin.test.ts |
| `push_tokens` (token, uid, platform) | server | deleted 90d after last registration (the app registers on each start), by the daily cron (cleanup.ts) and on any registration; max 10 per uid | DA; unregister; release on switch; dead tokens on send; admin clear; cron | delete-account-privacy, identity-containment, cleanup.test.ts |
| `profiles.display_name` | own account | account lifetime | DA | delete-account-privacy |
| `notification_prefs` (uid, one on/off per push topic: expenses, joined, requests, payments, renamed; migration 0026) | own account; server (sendPush skips muted topics) | account lifetime; row kept only while a topic is off (all on again deletes it) | DA; updates require a live native or web identity at commit | notification-prefs.test.ts, production-readiness.test.ts, delete-account-privacy |
| `account_locks` (uid) | security admin | until unlock | not DA | admin.test.ts |

### Group data

| Data | Readers | Retention | Deletion | Test |
|------|---------|-----------|----------|------|
| `participants` (name, claimed/last-claimed uid) | members (READ+), guest link page | until GD | leave/remove keeps name, unlinks uid; DA sets FM in current and earlier groups; `last_claimed_by_uid` kept | delete-account-privacy, membership.test.ts |
| `access` (uid, role, invited/removed by) | members | until GD | departure revokes, row kept | membership.test.ts |
| `expenses.doc_json` (creator uid, free-text descriptions) | members, guest link page | until GD; tombstones kept | none by design (policy) | delete-account-privacy |
| `audit` (actor uid, before/after; `GROUP_DESCRIPTION_CHANGED` keeps the old and new description text) | members (history) | until GD | DA nulls names in `PARTICIPANT_RENAMED` only | delete-account-privacy |
| `change_requests.payload_json` (`names`, `review.names`, sender/receiver/successor names, participant name) | members | open requests expire (sweep); resolved kept until GD | DA redacts to FM with commit guard (#119) | review-2026-11-08, approval-review |
| `change_request_votes` (uid, vote) | members | until GD | DA deletes unanswered votes; cast votes keep uid | membership.test.ts |
| `settlement_requests` (requester, recipient uid) | the two parties | until GD | DA deletes; leave/remove sets open ones DISMISSED (`departure`, worker/src/membership.ts) | settlement-requests.test.ts |
| `invites`, `guest_links` (creator uid, token hash) | creator or owner | TTL ≤ 30d; expired rows stay until GD | departure (leave, remove, DA) revokes | delete-account-privacy, guest-links.test.ts |
| `operations.result_json` (replay copy; participant results include `displayName`, and payments or restores awaiting approval record the request ID) | same uid on replay | until GD | DA rewrites `displayName` to FM on docs whose `participantId` is theirs (`redactedOperations`); approval results store only a reference to the request | delete-account-privacy, production-readiness.test.ts |
| `receipts` rows + R2 photos | members (read/URL); upload by HMAC capability with live write access and account lock checks at commit | pending 7d, unreferenced 24h, deleted expense 30d (daily cron) | GD (rows then objects) + stray sweep; refused uploads discard their staged object; kept on DA by design | receipts, production-readiness, delete-group, admin tests |
| `groups` (uids; optional description, up to 3 lines / 200 characters, owner-set), `recurring`, `categories` (uids) | members; anyone holding a usable invite (not revoked, not expired, uses left, sender still allowed to invite) sees the group name, and when signed in also the description, in the invite preview | until GD | GD; revoking or expiring the invite ends preview access | delete-group.test.ts (asserts table list complete); group-description.test.ts (preview shows it) |

### Operator (admin Worker)

| Data | Readers | Retention | Deletion | Test |
|------|---------|-----------|----------|------|
| `support_cases`, `support_case_events` (uid, summary, notes) | admin roles | 365d after close | cron | admin.test.ts |
| `admin_audit` (target uid, reason) | security admin | 730d (delete trigger enforces) | cron | admin.test.ts |
| `admin_users`, `admin_sessions` (operator email, Google sub) | security admin | sessions to expiry | cron; manual disable | admin.test.ts |
| `admin_idempotency` (admin id, key, `request_hash` = SHA-256 of action + fields: target uid, invited operator email, reason text; result) | the worker only (key reuse check) | 24h (`expires_at`) | cron `purgeExpired` deletes expired rows | admin.test.ts ("an expired key record…", maintenance dry-run) |
| `group_deletions`, `metrics_daily` (counts), `job_runs` | admins | metrics forever; job_runs 90d | cron | admin.test.ts |
| `ADMIN_TRAFFIC_EXCLUDE_IPS` Worker secret (optional; up to 20 operator IP addresses left out of website traffic), per environment | the admin Worker only (Cloudflare does not show secret values); sent only to Cloudflare's GraphQL API as a `clientIP_notin` filter, never returned to the console or logged | until an operator removes it; owner reviews the list when their addresses change | manual: `wrangler secret delete ADMIN_TRAFFIC_EXCLUDE_IPS -c wrangler.admin.toml --env <staging\|"">`, verify with `wrangler secret list` (same flags); no D1 row, backup or cache holds it (reports cache only aggregates, in memory, 5 min) | not automatable (Cloudflare secret); admin-traffic.test.ts checks the addresses reach only the query, never the report, and an unset value sends none |

## Phone (app + iOS share extension)

Owner is the signed-in account recorded in `profile.account`. Account switch, reset and account deletion run the wipe
(`src/data/wipe.ts`) then `nativeSwitchDeps.cleanup` (`src/features/app/switchDeps.ts`); a failed erase after account
deletion holds the app behind `ErasePendingGate` until it succeeds.

| Data | Retention | Cleared by | Test |
|------|-----------|------------|------|
| SQLite group tables, outbox, receipts, capture drafts (`src/data/db.ts`) | until wipe | wipe (switch, reset, DA, delete all data) | tests/data/identitySwitch, switchCleanup; tests/ui/security, deleteAccountCleanup |
| `profile` table (account uid, switch journal, push binding, pending-deletion journal with the requesting account uid and the confirmed ownerless group IDs) | survives wipes on purpose | push binding released on switch (`releaseStalePushBinding`); pending deletion dropped when the server answers or the person keeps the account, and whenever it is read as a different account or no account (`pendingDeletion` in `src/data/wipe.ts`, at boot and in `DeletionPendingGate`) | tests/data/push.test.ts, tests/data/accountDeletion.test.ts, tests/ui/deleteAccountCleanup.test.tsx |
| SecureStore credential + staged slot (`src/data/cloud.ts`) | until sign-out/reset/switch | `credentials.forget` / `commitStaged` | identitySwitch |
| SecureStore guest link URLs `guestlinks.<uid>.<group>` | pruned against server list | switch/DA cleanup (fail closed); Settings sign-out/reset/remove data | tests/data/guestLinkStore, switchCleanup |
| AsyncStorage pay handles, expense drafts, item memory (no account key) | — | switch cleanup | switchCleanup, ui/payHandlesClear, ui/entryDraft |
| AsyncStorage share state (recent group, merchant map, imported ids; uid inside) | capped | `clearShareState` | tests/share/retention, merchantMemory |
| AsyncStorage sign-in gate uid, owner salt, theme, language, lock, tips, what's new, kill list, Home hide amounts (`monisplit.home.hideAmounts.v1`, a flag, no personal data), app lock delay (`trekcents.appLock.delay.v1`, a number, no personal data; cleared with the lock on sign-out and reset) | forever | never | none |
| AsyncStorage dev fault switch count (`dev.faultSwitch`, debug builds only; a number, no personal data) | until used up | counts down to 0 | data/faultSwitch |
| Capture Inbox rows + `Documents/captures` images | 30d (purged at launch); 100 items / 100 MB | wipe + `purgeOrphans(0)` | captureDrafts, captureAudit, switchCleanup |
| Receipt photos `Documents/receipts` | grace sweep | `sweepReceiptFiles(…, 0)` | tests/data/receipts, switchCleanup |
| Caches `share-inbox`, `share-import`, `ocr` | swept when the screen opens / at launch | switch/DA cleanup (`sweepOcrTemps`, `sweepShareCaches`) | switchCleanup |
| CSV exports `Cache/MoniSplit-*.csv` (full group report; Settings "Export all my data" writes `MoniSplit-ALL-PARTIAL-*.csv` with every group on the phone) | left to the OS between switches; the all-groups file keeps only the newest (older ones deleted before each export, `shareAllCsv`) | switch/DA cleanup (`clearCsvExports`, matches both names) | switchCleanup, ui/exportAll |
| Group report PDF `Cache/Print/*.pdf` (expo-print; names, balances, payments) | newest one only (older swept before each print); left to the OS between switches | switch/DA cleanup (`clearTripPdfs`) | switchCleanup |
| iOS App Group: share envelopes + images (24h), group snapshot (soft 24h, hard 30d), owner binding (14d) | expiry checked only when app or extension runs | `clearAll` via `clearShareState` | tests/share/shareInbox, retention; Swift: none |
| Push device token (raw FCM/APNs, not Expo) | — | unregister on stop; release on switch | tests/data/push.test.ts |

## Web

| Data | Cleared on sign-out / account change / DA | Test |
|------|-------------------------------------------|------|
| Cookie `__Host-trekcents_session` (HttpOnly, 30d) | logout; server row gone on DA | worker webauth.test.ts |
| IndexedDB `trekcents-receipts` (pending photos, uid-tagged) | `clearLocal`; kept on mere session expiry by design; request expiry +1d | web/test/receipt-vault, account-generation |
| localStorage pay handles `v2:<uid>`, item memory | `clearLocal` / `forget` | web/test/pins-payme |
| localStorage pinned groups `:<uid>` (group ids) | **never** | none |
| localStorage `monisplit.signedIn` = "1" (no account id; hides the pre-rendered signed-out Home) | `clearLocal` / `forget` | web/test/auth.test.tsx |
| localStorage language, theme, font, what's new, kill list | never (not personal) | — |
| Memory only: view-only report link URLs (bearer tokens) this tab made, keyed by uid + group (`groups/guestLinkReuse`) | reload; `clearHeldGuestLinks` on sign-out, session expiry and account change; a copy in flight when the account changes stops without making or holding a link | web/test/guest-link-reuse |
| Memory only: the last group list Home loaded (the same `GroupSummary` rows Home renders: group id, name, description, currency, role, member count, archived flag), keyed by uid (`groups/groupListMemory`), shown while Home refreshes | reload / tab close; `clearGroupList` in `clearLocal` (sign-out, session expiry, `forget` after account deletion) and on account change; a read started before a clear cannot put it back (epoch); a group the user leaves or deletes is dropped at once | web/test/home-groups-loading |
| sessionStorage invite token, filters, votes | invite token after use; rest tab lifetime only | none |

## Third parties

| Service | Gets | Where |
|---------|------|-------|
| Resend | email address + sign-in code | webauth/email.ts |
| Google OIDC | operator sign-in to the admin console only (end-user Google sign-in removed 10-18, 8353b8f) | webauth/googleOidc.ts, admin/auth.ts |
| Firebase Cloud Messaging / APNs | device token; generic text + encrypted ref (30d); rename pushes include group names | push.ts, apns.ts |
| Sentry | nothing unless a DSN is set; none in repo (Worker `SENTRY_DSN` secret not checkable from repo) | */observability/sentry.ts, worker/src/sentry.ts |
| Cloudflare | request handling; console logs allowlisted (log.ts), `invocation_logs = false` on consumer prod + staging; admin Worker config has no observability block (unverified) | wrangler.toml |

## Gaps (11-08)

Each needs a fix or a policy/design decision; record the outcome here.

| # | Gap | Policy says | Kind |
|---|-----|-------------|------|
| G1 | Fixed (branch `fix/g1-operations-redaction`): DA left names in `operations.result_json` (participant add/rename results); now redacted to FM in the same batch, test in delete-account-privacy | name replaced "in every group… including in the history of name changes" (PRIVACY_POLICY.md, Deleting your account) | was policy breach |
| G2 | Fixed (branch `fix/g2-push-token-prune`): the 90-day prune ran only when someone registered; now also in the daily cron, test in cleanup.test.ts; policy reworded to "not opened for 90 days … deleted within a day" (what `updated_at` measures) | tokens unused 90 days are deleted | was policy breach |
| G3 | Fixed by wording (owner chose wording over an hourly cron, 11-08; branch `docs/g3-retention-wording`): rate-limit rows (raw IP) live up to ~48h (24h cutoff + daily cron); auth rows and receipt grace have the same +1 day. Policy now says rate limits "within 2 days", sign-in codes/sessions "within 2 days after they expire", photos "removed within a day after" 30 days, replaced/unattached "within 2 days", unfinished uploads "within 8 days" | was "within about 24 hours" / "about a day" / "7 days" | was wording |
| G4 | Fixed (branch `fix/g4-phone-cleanup`): switch/DA cleanup (`nativeSwitchDeps.cleanup`) now erases guest link URLs (fail closed), and sweeps CSV exports and the `ocr` / `share-*` caches (best effort); test in tests/data/switchCleanup. Settings "remove data" (no switch) still does not sweep the caches | on deletion the app "erases its local data" | was policy breach |
| G5 | DA keeps `account_locks`, cast votes' uid, `operations` uid, `participants.last_claimed_by_uid`, revoked `access` rows; `email_codes` + email rate-limit keys expire on their own | Disclosed 11-17 (policy review): DA keeps membership records, cast answers and the lock record with only an internal id; hashed email in rate limits named under sign-in | was disclose |
| G6 | Expired `invites` / `guest_links` rows never purged before GD | — | hygiene |
| G7 | Fixed (branch `fix/policy-module`): leave/remove now sets the member's OPEN `settlement_requests` (sent by them, addressed to them, or naming their participant) to DISMISSED in the departure batch; rows are kept (informational, DA still deletes them); test in settlement-requests.test.ts | — | logic |
| G8 | iOS App Group 24h expiry enforced only when app/extension runs; another account's envelope waits for the TTL; no Swift tests | 24h handoff | check |
| G9 | Web: pinned group ids and sessionStorage survive sign-out/DA | — | hygiene |
| G10 | `devices`, `web_identities` (plain email), `profiles`, `notification_prefs` have no inactivity expiry | account lifetime | decide |

## AdminDock native sign-in bridge (disabled unless enabled by the owner)

| Store | Contents and access | Lifetime/deletion | Validation |
|---|---|---|---|
| `__Host-ms_admindock_browser` cookie on the admin host | HMAC-authenticated random OAuth state and expiry; Secure, HttpOnly, SameSite=Lax. No email, PKCE verifier, Google token or application session token. Browser and admin Worker only. | 10 minutes; cleared on a matched callback; tampered/expired values do not select the native flow. No D1 table or durable server copy. | `worker/test/admindock.test.ts`: matched callback clears Max-Age, wrong state/tampering/expiration rejected. |

The separate AdminDock Android app stores Cloudflare public-client OAuth credentials encrypted with an app-specific non-exportable Android Keystore AES-GCM key, outside MoniSplit consumer app data. It sends an exact-origin bearer header only to the admin host; no shared service token is distributed. The existing Access and admin authorization checks still run. Removing the MoniSplit portal clears its encrypted native OAuth credentials and schedules its WebView profile deletion. This introduces no new third-party processor; existing Google/Cloudflare authentication remains in use.
