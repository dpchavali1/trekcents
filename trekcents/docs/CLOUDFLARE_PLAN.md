# Cloudflare migration plan (Workers + D1 + R2)

Goal: replace the Firebase backend (functions/src, firestore.rules, storage.rules) with Cloudflare Workers, D1 (SQLite) and R2 on the free tier, because the owner cannot enable Google Blaze billing. The client keeps its local SQLite + outbox design (src/data/outbox.ts, sync.ts). Only the transport and the read path change.

Status of this document: plan only. Cloudflare limits quoted below are from memory and unverified (see section 5).

## 1. Inventory of what exists today

### 1.1 Callables (functions/src/index.ts:31-56)

All are `onCall`; the handler gets `(db, ctx{auth.uid, ip, now}, data)`. Every request body is parsed by a pure parser in src/domain (`parseCreateGroup`, `parseCreateExpense`, ...) that throws `ValidationError`, mapped to `INVALID_ARGUMENT` (command.ts:15-24). Errors are `HttpsError(status, msg, details={code, server?, date?})` (access.ts:9-17); the client reads `e.details.code` and `e.details.server` (expenseTransport.ts:85-114, session.ts:31). Successful mutations return `{revision, doc}` with Timestamps flattened to epoch millis (`wire`, command.ts:30).

Common rules:
- Role sets: READ owner/editor/viewer, WRITE owner/editor, OWNER owner (access.ts:20-22). No access doc and "no such group" both give `ACCESS_DENIED`; `revokedAt` set gives `ACCESS_REVOKED`; wrong role gives `ROLE_FORBIDDEN`. Group id must match `^[A-Za-z0-9_-]{1,64}$`.
- Idempotency (command.ts:62-97): ledger row `operations/{operationId}` per group, keyed with `uid`, `type`, sha256 of the canonicalized request. Same id + same uid/type/hash replays the stored `result`; anything else gives `OPERATION_REUSED`. Written in the same transaction as the change. Not used by createInvite, revokeInvite, redeem*, receipts.
- Revision: every doc has `revision`, `updatedAt`, `updatedByUid`. Updates carry `expectedRevision`; mismatch gives `CONFLICT` plus `server:{revision,doc}`.
- Audit: an `audit` doc per change (type, actorUid, at, subjectId, before/after).
- Rate limits (command.ts:111-118): createGroup 20/day/uid, createInvite 30/day/uid, join 10/h/uid and 30/h/ip, receiptUpload 120/h/uid. Fixed window, counted even on failure. Error `RATE_LIMITED`.

| Callable | Request | Response | Role | Rules and errors |
|---|---|---|---|---|
| v2CreateGroup (groups.ts:25) | operationId, groupId, name, description?, groupCurrencyCode, accountingTimeZone, accountingStartDate, participants[{participantId,displayName}], creatorParticipantId? | `{revision:1, doc:GroupDoc}` | any signed-in uid | rate limit; taken groupId gives ACCESS_DENIED; creates group, participants (PROSPECTIVE, active, creator gets claimedByUid), owner access doc, audit |
| v2AddParticipant (:85) | operationId, groupId, participantId, displayName, joiningPolicy, effectiveFromDate? | `{revision:1, doc:ParticipantDoc}` | WRITE | dup id gives INVALID_ARGUMENT; LIMIT_REACHED at `LIMITS.participants`; join date before trip start gives INVALID_ARGUMENT (`nextEffectiveFrom`) |
| v2UpdateParticipant (:137) | operationId, groupId, participantId, expectedRevision, displayName?, joiningPolicy?, effectiveFromDate? | `{revision, doc}` | WRITE | CONFLICT; PAYER_BEFORE_JOIN (+`date`) if moving the join date later strands a live expense this person paid (query expenses by payer and date < eff) |
| v2RevokeAccess (:220) | operationId, groupId, targetUid | `{revision, doc:AccessDoc}` | OWNER | not a member gives INVALID_ARGUMENT; owners cannot be removed (ROLE_FORBIDDEN); already revoked is a no-op success |
| v2CreateInvite (invites.ts:26) | groupId, role, maxUses, ttlHours | `{inviteId, token, role, expiresAt}` | WRITE | rate limit; `INVITE_LIMITS` by role (ROLE_FORBIDDEN if exceeded); token = 16 random bytes base64url, only sha256 stored; no idempotency |
| v2RevokeInvite (:63) | groupId, inviteId | `{inviteId}` | WRITE (editors only their own) | unknown gives INVALID_ARGUMENT; idempotent |
| v2RedeemInvite (:112) | token | `{groupId, role, alreadyMember}` | any uid | rate limits (uid and ip); every failure is INVITE_INVALID (not found, revoked, expired, uses>=maxUses, issuer revoked); already active member returns early; previously revoked user readmitted only by an owner invite newer than revokedAt, else ACCESS_REVOKED; increments `uses`, writes access (revision+1), audit |
| v2RedeemLegacyCode (:162) | code | JoinResult | any uid | looks up legacyMap/{code}; always grants editor; revoked prev gives ACCESS_REVOKED |
| v2CreateExpense (expenses.ts:70) | operationId, groupId, expense{EXPENSE_FIELDS} | `{revision:1, doc}` | WRITE | existing expenseId gives CONFLICT+server; `checkExpenseInGroup` (domain) gives PAYER_BEFORE_JOIN or INVALID_ARGUMENT; custom category must exist and not be archived; receiptId, if a receipt row exists, must belong to this expense |
| v2UpdateExpense (:107) | + expectedRevision | `{revision, doc}` | WRITE | unknown gives INVALID_ARGUMENT; deleted gives EXPENSE_DELETED+server; stale gives CONFLICT+server; same checks as create |
| v2DeleteExpense (:153) | operationId, groupId, expenseId, expectedRevision | `{revision, doc}` | WRITE | tombstone (`deletedAt`), revision+1; stale revision does NOT block (delete wins); already deleted returns current |
| v2CreateCategory (categories.ts:13) | operationId, groupId, categoryId, label | `{revision:1, doc}` | WRITE | existing id gives CONFLICT; CATEGORY_DUPLICATE (against built-ins too); LIMIT_REACHED at `MAX_CUSTOM_CATEGORIES` |
| v2UpdateCategory (:33) | + expectedRevision, label? or archive | `{revision, doc}` | WRITE | built-in gives INVALID_ARGUMENT; CONFLICT; CATEGORY_ARCHIVED; archive reassigns every expense in it to `other` (categorySource USER, revision+1, clientOperationId=op) and audits each |
| v2SetCategoryOverride (:66) | operationId, groupId, overrideId, phrase, categoryId\|null, clear?, expectedRevision | `{revision, doc}` | WRITE | `overrideId` must equal sha256(normalize(phrase)); expectedRevision 0 means create; CONFLICT; target category archived gives CATEGORY_ARCHIVED |
| v2IssueReceiptUpload (receipts.ts:105) | groupId, expenseId, receiptId, sha256, byteSize | `{status:'READY',revision}` or `{status:'UPLOAD',revision,target:{url,method,headers,expiresAt}}` | WRITE | rate limit; expense must exist and name this receiptId (RECEIPT_UNAVAILABLE), not be deleted (EXPENSE_DELETED); same bytes + PENDING reissues a URL; READY returns READY; different bytes gives INVALID_ARGUMENT; FAILED retried (old object deleted) |
| v2GetReceiptUrl (:224) | groupId, receiptId | `{url, headers, expiresAt}` | READ | status must be READY else RECEIPT_UNAVAILABLE |
| v2OnReceiptFinalized (:177) | storage trigger | n/a | system | checks size == byteSize <= 5 MB, contentType image/jpeg, JPEG magic bytes, sha256; sets READY or FAILED (SIZE/TYPE/HASH) and deletes bad bytes; at-least-once safe |
| v2CleanupReceipts (:243) | daily 03:30 IST | n/a | system | purge unreferenced receipts after grace, purge after deleted-expense retention, expire stale PENDING, delete stray objects |

### 1.2 What the client reads through Firestore listeners (src/data/listeners.ts)

Root `v2groups/{groupId}` (rules firestore.rules:73-94; members read, nobody writes):
- the group doc (GroupDoc);
- subcollections `participants`, `categories`, `categoryOverrides`, `expenses`, `receipts` (each doc has revision/updatedAt; expenses use `deletedAt` tombstones; receipts can be "removed", which maps to `receiptRemoved`);
- `access/{uid}`; the client reads its own via a collection-group query `access where uid == me`, and this stays readable after revocation so the app can tell "revoked" from "offline" (AT-025). `ListenerSink.membership(groupId, role, revoked)` and `activeGroupIds()` drive which groups get followed.
Not client-readable: invites, operations, audit, rateLimits, legacyMap. `ratePreferences` is allowed by rules but no listener uses it. The V1 `groups/{code}` rules and `users/{uid}` are legacy and are not carried over.
Sink handlers (the `upsertServer*` targets) already guard on revision, so applying a document twice or out of order is safe.

## 2. Target design

### 2.1 Layout

Repo: `worker/` (own package.json, wrangler.toml, vitest). Imports shared logic directly with relative paths such as `../src/domain/groupCommands` (same as functions does at functions/src/groups.ts:5-16); keep domain files free of Node and Firebase imports. Known edits needed: `sha256` and `randomBytes` move to WebCrypto (`crypto.subtle.digest`, `crypto.getRandomValues`), so replace `node:crypto` in the ported code. `Timestamp` disappears: store epoch millis everywhere (the wire form is already millis).

One Worker, small router (Hono or hand-rolled). All mutation routes are `POST /v1/call/:name` taking the same body as today, with `:name` in the existing `v2CreateGroup` form. This keeps the client contract identical and lets the first Worker be a mechanical port. Queries are `GET`. The response is `200 {data}` or `4xx {error:{code, message, details}}` where `details` is `{code, server?, date?}`, matching `CommandErrorDetails`.

### 2.2 D1 schema (millis timestamps, JSON for nested fields)

```
devices(uid PK, created_at, last_seen_at, secret_hash)
groups(group_id PK, name, description, currency_code, currency_exponent, tz, start_date,
       created_at, created_by, revision, updated_at, updated_by, next_seq INTEGER NOT NULL DEFAULT 1)
participants(group_id, participant_id, display_name, effective_from, joining_policy, is_active,
       claimed_by_uid, added_at, added_by, revision, updated_at, updated_by, PK(group_id, participant_id))
access(group_id, uid, role, linked_participant_id, joined_at, invited_by, revoked_at,
       revision, updated_at, updated_by, PK(group_id, uid));  INDEX access(uid)
expenses(group_id, expense_id, payer_participant_id, expense_date, category_id, receipt_id, deleted_at,
       doc_json, revision, created_at, created_by, updated_at, updated_by, client_operation_id,
       PK(group_id, expense_id));  INDEX (group_id, payer_participant_id, expense_date), (group_id, category_id)
categories(group_id, category_id, label, label_norm, archived_at, ..., revision) ; category_overrides(group_id, override_id, ...)
receipts(group_id, receipt_id, expense_id, r2_key, status, byte_size, sha256, failure_code, revision, ...)
invites(invite_id PK, group_id, token_hash UNIQUE, role, created_by, created_at, expires_at, max_uses, uses, revoked_at)
legacy_map(code PK, group_id, revoked_at)
operations(group_id, operation_id, uid, type, request_hash, result_revision, result_json, completed_at, PK(group_id, operation_id))
audit(id, group_id, seq, type, actor_uid, at, subject_id, before_json, after_json)
rate_limits(key PK, window_start, count)
changes(group_id, seq, entity_type, entity_id, revision, PK(group_id, seq))
```
Rows keep the full domain doc as `doc_json` where the client needs the exact `ExpenseDoc` shape; promoted columns exist only for queries and constraints. Reads return `doc_json` merged with the revision stamp, so the client's `asDoc<T>` handlers need no changes.

### 2.3 Atomicity, revisions, idempotency

D1 has no interactive transactions; `env.DB.batch([...])` is atomic. Pattern for every mutation:
1. Auth + role check (plain reads).
2. Look up `operations(group_id, operation_id)`: same uid/type/hash replays `result_json`; mismatch gives OPERATION_REUSED.
3. Run the domain validation against reads (group, participants, category, receipt).
4. One `batch`: `UPDATE ... SET revision=revision+1 ... WHERE pk=? AND revision=?` (optimistic lock, use `meta.changes` or a guard row to detect 0 rows), `INSERT operations` (PK collision aborts the whole batch, so a racing duplicate loses cleanly; on failure re-read the ledger and replay), `INSERT audit`, `INSERT changes` with `seq` taken from `UPDATE groups SET next_seq=next_seq+1 RETURNING next_seq` (or a trigger).
5. Return `{revision, doc}`.
Races that Firestore serialized for free (payer-date vs. join-date change; category archive vs. expense create; participant count limit) need either a guard `UPDATE groups SET revision=revision WHERE group_id=? AND revision=<read value>` as the first statement in the batch to make the batch fail if the group changed, or, as the later upgrade, serialize each group through a Durable Object (SQLite-backed DOs exist on the free plan; verify). Recommendation: use a per-group version token (`groups.next_seq` itself) read at step 3 and asserted in step 4; one retry on failure. That gives group-level serializability without a DO.

### 2.4 Device auth

- `POST /v1/auth/register` (no auth): server mints `uid` (uuid) and a random 256-bit `deviceSecret`, stores `devices(uid, secret_hash)`, returns `{uid, deviceSecret, accessToken, expiresAt}`. Rate limit by IP.
- `POST /v1/auth/refresh` `{uid, deviceSecret}`: verifies the hash, returns a new access JWT.
- JWT: HS256 via WebCrypto, signed with Worker secret `JWT_SECRET`, claims `sub=uid, iat, exp` (1 hour). `kid` header to allow rotation (accept two secrets during rotation).
- The Firebase anonymous uid maps one-to-one onto `uid`: `ctx.auth.uid` becomes the verified `sub`. Existing Firebase groups are not migrated (the V2 data is test data per git history; confirm with the owner). Client stores `{uid, deviceSecret}` in expo-secure-store (AsyncStorage acceptable for now, matching Firebase's persistence), and keeps the "wait for persisted uid before minting a new one" rule (session.ts:10-13). Losing the secret means losing the identity, same as an anonymous Firebase user today.

### 2.5 Authorization

A single `requireAccess(env, uid, groupId, allowed)` mirroring access.ts:31-54 with the same error codes and the same "not found equals not a member" behavior. Every route calls it before touching group rows. Group membership is read from `access` inside the same batch guard for writes. No client-supplied uid is ever trusted; `actorUid` and `createdByUid` come from the JWT.

### 2.6 Receipts through R2

Free tier cannot sign GCS URLs, and Workers can't hand out unauthenticated R2 URLs safely, so use Worker-proxied capabilities (simplest, no S3 credentials):
- `v2IssueReceiptUpload` keeps its logic (D1 row PENDING, rate limit, same decision table) and returns `target:{url:'<API>/v1/receipts/upload/<token>', method:'PUT', headers:{Content-Type:'image/jpeg'}, expiresAt}`. `token` is a short-lived HMAC (10 min) over `{groupId, receiptId, uid, sha256, byteSize, exp}`; the client's existing `UploadFile` keeps working, including the 412-means-already-exists handling (receipts.ts:19-21): the Worker returns 412 if `R2.head(key)` exists.
- The upload route enforces `Content-Length == byteSize <= 5 MB`, streams to R2 with `onlyIf`/create-only semantics, then verifies in-request: JPEG magic bytes and sha256 (read back or tee through `DigestStream`), sets READY/FAILED in D1 in the same request, deletes bad bytes. This replaces the storage trigger, so there is no PENDING-forever window except for aborted uploads.
- `v2GetReceiptUrl` returns `{url:'<API>/v1/receipts/read/<token>', headers:{}, expiresAt}` where the token is an HMAC (5 min); the read route checks the token and streams from R2. (Alternative: return a URL with the bearer JWT; token-in-URL avoids needing headers on `Image`.) Superseded 2026-10-15 by identity isolation item 11: `v2GetReceiptUrl` returns `{url:'<API>/v1/groups/:groupId/receipts/:receiptId', headers:{}}` and that route needs the requester's own bearer or web session plus live access; the app's `Image` sends its bearer header.
- Cleanup: a Cron Trigger (`[triggers] crons`) runs `cleanupReceipts` ported to D1 + `R2.list({prefix:'receipts/'})`, using the same `RECEIPT_RETENTION` constants.

### 2.7 Replacing realtime listeners

Per-group change feed: `GET /v1/groups/:id/changes?since=<seq>&limit=200` (READ role). Every mutation writes a `changes` row with a strictly increasing per-group `seq`. Response `{items:[{seq, entityType, doc}], nextSeq, hasMore}` where `doc` is the current full row for that entity (join `changes` to the entity table, dedupe by entity so only the latest revision is sent). `since=0` returns everything (snapshot), paged. Entities: group, participant, category, categoryOverride, expense, receipt (+ `receiptRemoved` as `{entityType:'receipt', removed:true, id}`).
Plus `GET /v1/me/groups` returning the caller's own access rows (including revoked) so the client can emit `membership(groupId, role, revoked)` and `activeGroupIds()`. A revoked member's feed call returns ACCESS_REVOKED, which the poller turns into the same `sink.error`/membership state it handles today.
The server stores `nextSeq` per group on the client (new `sync_cursor(group_id, seq)` table or key-value row). Poll every ~5s while the app is foregrounded and the screen is a group, ~30s on Home, immediately after the outbox acks a write, and on AppState `active`. Stop in background. Later upgrade: one Durable Object per group holding hibernating WebSockets that push `{seq}` pings (clients then fetch `changes`), and keep the poller as fallback.

## 3. Client changes

- New `src/data/cloud.ts` (replace the Firebase body; keep exports `getCloud`, `cloudSessionDeps`, `cloudCall`, `selectedEnv`): reads `EXPO_PUBLIC_API_URL` (dev default `http://127.0.0.1:8787`; Android emulator `10.0.2.2`; release with no URL returns null, preserving the NOT_CONFIGURED safety at cloud.ts:4-5).
- `cloudCall(): Call` keeps `(name, data) => Promise<unknown>`: POST `/v1/call/<name>` with the bearer token, refresh once on 401, return `data`. On a non-2xx it throws an object shaped like today's errors (`{code, details:{code, server, date}}`), so `failureOf`, `toCommandErrorCode` and the `isNetworkError` set (add `'network-error'`, `'timeout'` with an AbortController timeout) work unchanged. This means groupActions.ts and expenseTransport.ts need only the NETWORK_CODES edit in session.ts:18-24.
- `cloudSessionDeps()` returns `currentUid` (from stored `{uid,deviceSecret}`) and `signInAnonymously` (register).
- `src/data/listeners.ts`: replace `startListeners(fs, uid, sink)` with `startPoller(api, uid, sink, cursorStore)` returning the same `Listeners {stop, refresh}`; calls the existing `ListenerSink` methods in the same order, queued serially (keep `apply` queue). AppData.tsx:134 changes its first argument and nothing else. The `plain()` helper becomes unnecessary (the server already sends millis).
- Receipts: no client logic change except `UploadFile` target semantics are the same; verify `createReceiptTransport` upload with a PUT to the Worker URL works through the native upload helper in ./receiptFiles. Receipt verdict arrives via the poller (the 2-minute wait at receipts.ts:17 can shorten since upload now returns the verdict; optional).
- Dependencies: remove `firebase`, `src/firebaseConfig`, and `getCloud().firestore` usage last (C7); V1 `src/firebase.js` path is separate and out of scope until cutover.

## 4. Tickets

Owner steps are marked OWNER. Tests use vitest with `@cloudflare/vitest-pool-workers` (Miniflare, local D1 and R2 with migrations applied); where noted, a contract test runs against `wrangler dev`.

- C1 Scaffold + auth. `worker/` package, wrangler.toml, `migrations/0001_init.sql` (all tables), router, error mapper, register/refresh, JWT middleware, `requireAccess`. Tests: register returns uid+token; bad/expired token gives AUTH_REQUIRED; refresh with wrong secret fails; unknown route 404. OWNER: `wrangler login`, `wrangler d1 create`, `wrangler secret put JWT_SECRET`.
- C2 Groups, participants, invites, access. createGroup, add/updateParticipant, revokeAccess, create/revoke/redeem invite, redeemLegacyCode, rate limits, ledger helper, audit. Port the existing emulator tests in functions (test names TC-GRP-001..003, AT-006/007/008/025/043) to run against the Worker handlers. Tests: replay returns identical result; same opId with different body gives OPERATION_REUSED; viewer cannot write; revoked user readmitted only by newer owner invite; guessed token gives INVITE_INVALID; 11th join in an hour gives RATE_LIMITED.
- C3 Expenses + outbox ack. create/update/deleteExpense with `checkExpenseInGroup`, category/receipt checks, optimistic lock. Tests: two concurrent updates with the same expectedRevision, exactly one wins and the other gets CONFLICT with `server`; delete beats stale edit; update-after-delete gives EXPENSE_DELETED; racing duplicate create returns the same result; `createOutboxSend` fed the Worker responses reaches `kind:'ok'` (jest with a fake `Call` that calls the handler).
- C4 Categories. create/update (archive reassigns expenses with per-expense audit + change rows)/override. Tests: CATEGORY_DUPLICATE vs built-ins; archive moves expenses to `other` with revision+1; stale pending expense edit then conflicts; override overrideId hash check.
- C5 Changes feed + client poller. `changes` writes in every mutation (verify the seq is gap-free per group), `GET /groups/:id/changes`, `GET /me/groups`, client `startPoller` and cursor store. Tests: since paging and dedupe; revoked member gets ACCESS_REVOKED on feed but still sees own row in `/me/groups`; poller test with fake timers feeding a fake sink gives identical calls to the listener test fixtures; idle and backgrounded pollers make no requests.
- C6 Receipts via R2. issue/upload/read routes, HMAC tokens, verify-on-upload, cron cleanup. Tests: wrong sha256 gives FAILED and bytes deleted; oversize rejected before streaming; second PUT gives 412; viewer can read, non-member cannot; expired token rejected; cleanup purges per RECEIPT_RETENTION (Miniflare scheduled event). OWNER: create the R2 bucket (may need a payment method on file even on the free plan; confirm).
- C7 Client cutover + APK. New cloud.ts, poller wired in AppData.tsx, session NETWORK_CODES, env docs, remove firebase deps and rules/functions from the build, run `npx tsc --noEmit`, lint, jest; rebuild the APK with `EXPO_PUBLIC_API_URL` pointing at the deployed Worker. Tests: full two-device scenario against `wrangler dev` (create group on A, redeem on B, add expense on A offline then sync, B sees it via poll, revoke B, B's next write gives permission-denied).
- C8 Deploy. OWNER: `wrangler deploy`, `wrangler d1 migrations apply --remote`, set secrets, optionally a custom domain, set EXPO_PUBLIC_API_URL for EAS. Smoke test script hitting register, createGroup, changes.

## 5. Security notes, risks, items to verify

Security
- `JWT_SECRET` and the receipt HMAC key are Worker secrets, never committed or placed in wrangler.toml vars; support rotation with a `kid`. Store only hashes of `deviceSecret` and invite tokens. Compare secrets in constant time.
- All authorization is server-side per route (section 2.5); the client is untrusted, including `uid` fields and role claims. Keep the "same answer for missing and forbidden" behavior to prevent group-id enumeration.
- Rate limiting: D1 `rate_limits` mirrors today's rules (fixed window). D1 writes per call are costly on the free tier, so also consider Workers Rate Limiting or a per-IP cap on `/auth/register`, and cap devices per IP per day. Counters must still count failures.
- Native app, so no CORS configuration is needed; do not enable permissive CORS. Return generic errors (INVITE_INVALID style) for secret lookups.
- Log no tokens, receipt URLs or invite tokens. Validate every body with the existing domain parsers and reject unknown fields as they do now.

Risks
- No interactive transactions: group-level races must be handled with guarded batches (section 2.3). Test them deliberately in C3.
- Eventual-feeling polling replaces push: latency of seconds, and extra requests drain free-tier quota. Mitigate with foreground-only polling and `If-None-Match`/empty responses that are cheap.
- Anonymous identity: losing the device secret loses group access (as before); there is no account recovery.
- Existing Firebase data is not migrated; confirm that only test data exists.
- Domain code reuse may pull Node-only APIs into the Worker bundle; bundle size and `nodejs_compat` flag need checking in C1.
- Vendor limits could change; the plan must stay within them with margin.

Verify against current Cloudflare docs before committing (all unverified here): Workers free requests/day and CPU ms per request; D1 free rows read/written per day, database size cap, max batch size, and whether Time Travel/backups are included; R2 free storage and operation quotas and whether a payment method is required to enable R2; subrequest and body-size limits (5 MB receipt uploads vs. the request body cap on the free plan); whether SQLite-backed Durable Objects and WebSockets hibernation are available on the free plan; Cron Trigger count limits; whether `DigestStream` and `nodejs_compat` are available as assumed.
