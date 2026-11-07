# Native refresh loop -> "Too many attempts" (found 2026-11-06)

## Symptom
Opening a group's Activity sheet (`v2GetHistory`) shows "Too many attempts. Wait a little and try again."
(`src/data/session.ts:99`, code RATE_LIMITED). Prod D1 `rate_limits` key `refresh:<home IP>` was at 658 in a
~43 min window (limit 120/hour, `worker/src/auth.ts:23`, `worker/src/nativeSession.ts:35`), rising ~1 per 4-5 s.
Every device behind that IP shares the limit, so one stuck client locks out all of them.

**Culprit identified:** MoniSplit left running in the iPhone 18 Pro **simulator** on the dev Mac (Release build,
prod API). Terminating it (`xcrun simctl terminate`) froze the counter at 772. The three real phones were not it.

## Cause (code-confirmed)
- `src/data/cloud.ts:161-174` `authed()`: on any `unauthenticated` error it calls `go(true)`, a forced refresh. A 401
  from the refresh itself is caught the same way. A permanently refused refresh (revoked native session via reuse
  detection `nativeSession.ts:52-56`, idle/max age, retired device row) costs 2 refresh calls per request, forever,
  with `session` left null and no backoff or signed-out state.
- Once over the limit, each later request still makes 1 refresh call (session null), keeping the window saturated.
- Cadence: native poller `DEFAULT_TIMING.focusedMs = 5_000` (`src/data/poller.ts:14`), re-armed with no backoff
  after errors (`poller.ts:44-48,133-136`); plus 15 s sync (`AppData.tsx:35,210,257`) and 60 s pollers.
- Web app is excluded: cookie sessions, never calls a refresh endpoint (`web/src/auth/api.ts:26`).
- The limiter counts attempts over the limit too (`worker/src/ratelimit.ts`), so it never drains while looping.

## Fix (implemented 2026-11-06, PR "Stop the native refresh loop"; not deployed)
- Client (`src/data/cloud.ts`): `authed()` forces a refresh only after the endpoint's own 401. A refused refresh sets
  `deniedGen` and drops the cached token, so later calls throw AUTH_REQUIRED with no network until `commitStaged`,
  `forget` or `register`. A RATE_LIMITED refresh fails fast for 60 s, doubling to 15 min, as `unavailable` +
  `SERVICE_BUSY` (new client-only code, neutral copy; hi/te wording needs a native-speaker check).
- Poller: a pass with a reported (non-QUIET) error doubles the next delay, capped at 5 min; a clean pass resets it.
- Worker: refresh limited per credential (`refresh-cred:device:<uid>` / `refresh-cred:session:<id>`, 120/h) with a
  3000/h per-IP ceiling (`refresh:<ip>`); `rateLimit` stops counting at limit + 1 (all limiters).
  The IP check runs first; the credential bucket is charged only after its secret verifies (device uids are visible to
  group members, so wrong-secret guesses must not lock a device out), and for sessions before rotating.
- Not done: a dedicated "sign in again" UI state. The client fails fast with AUTH_REQUIRED, which shows the existing
  AUTH_REQUIRED copy; where a signed-out banner should live is an owner decision.

## Original plan
1. `authed()`: don't retry when the error came from `ensureSession` (only retry an endpoint 401).
2. `createClient`: on refresh 401 set `refreshDenied` and fail fast (AUTH_REQUIRED, no network) until identity
   changes (`commitStaged`/`forget` bump `generation`); show a sign-in-again state. On RATE_LIMITED set
   `retryAfter = now + 60 s+` and fail fast until then.
3. Optional: poller backs off on consecutive non-QUIET errors.
4. Server (owner agreed this matters more than a user warning, 2026-11-07): key the refresh limiter by session /
   device (not IP only); keep a much higher per-IP ceiling for abuse only. Mobile carriers (CGNAT, e.g. Jio/Airtel)
   put many unrelated users on one IP, so `refresh:${ip}` at 120/hour can lock out strangers. Don't count over-limit
   attempts.
5. Client copy: a refresh RATE_LIMITED should not say "Too many attempts" (sounds like the user did something);
   show a neutral "Can't reach MoniSplit right now, retrying" and retry with backoff. No "your network" warning.
Status 2026-11-07: loop resolved (simulator), Activity works, PR #88 deployed to prod.

## To identify the device (read-only)
Close web tabs / force-quit apps one at a time and re-sample:
`cd worker && pnpm exec wrangler d1 execute trekcents --remote --json --command "SELECT count, (strftime('%s','now')*1000-window_start)/1000 AS secs FROM rate_limits WHERE key LIKE 'refresh:<IP>%'"`
Also check `native_sessions` (revoked_at, last_used_at, idle_expires_at) for the uid and logs for `native-refresh-reuse`.

## Unrelated: iOS push PR #88 (done)
Merged (fbf6c7e). CI on main (run 42312265836, attempt 2 after a hung webkit `install-deps`) **passed 2026-11-07**.
Deployed to production (confirmed by owner 2026-11-06).
