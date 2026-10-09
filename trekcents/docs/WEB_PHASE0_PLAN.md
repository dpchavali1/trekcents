# TrekCents Web V1 — Phase 0 audit and plan

Spec: `../TrekCents_Web_V1.1_Claude_Master_Spec.md` (repo root, untracked). Audit of HEAD `60d749e` on
`feat/expense-history`, 2026-10-09. **No product code changed in Phase 0.** Items marked **OWNER** need
approval before the phase that depends on them starts.

## 1. Source branch

- Spec §0 names `fix/review-findings`. That is superseded: `feat/expense-history` contains it (0 behind,
  3 ahead) and is 8 commits ahead of `main`. It is fully pushed.
- **OWNER (D1):** merge `feat/expense-history` → `main` first, then branch web work from `main`
  (`web/w1-shared`, `web/w2-shell`, … stacked like the V2 tickets).

## 2. What exists today (facts the plan relies on)

| Area | Current state | Web impact |
|---|---|---|
| Domain | `src/domain/*` (16 files) is pure TS. It has no RN, expo or Node imports and uses relative imports only. The Worker already imports it via `worker/tsconfig.json` `include: ../src/domain`. | Vite can import it the same way. No move is needed. |
| Other pure modules | `src/i18n/core.ts`, `src/i18n/money.ts`, `resources.json`, `src/theme/tokens.ts`, `src/features/format.ts` | Reusable. `i18n/index.ts` (AsyncStorage) is not. |
| CSV | `src/features/sharing/exportModel.ts` is pure logic but type-imports `data/repo` and `data/groups`, which reach the expo-sqlite shapes | Needs a type-only decoupling (Phase 1). |
| Auth | Only `devices(uid, secret_hash)`. HS256 JWT with a 1 h TTL. `authenticate()` is called in 4 places in `worker/src/index.ts`. Handlers take a bare positional `uid`. | A router-level principal resolver is needed. |
| Browser plumbing | No CORS, cookies or CSRF. Security headers exist only on `joinPage.ts`. `CLOUDFLARE_PLAN.md:143` says not to enable CORS. | Same-origin is consistent with the existing plan. |
| Participant link | `v2LinkSelf` (`groups.ts:169`) is server-enforced and idempotent. It gives `PARTICIPANT_CLAIMED` if the participant is claimed by another live member, and writes an `ACCESS_LINKED` audit row. | Covers spec §12.10, except owner resolution of a mistaken claim. |
| Feed | `/v1/groups/:id/changes`: since / limit ≤ 200 / hasMore / nextSeq. Each page is deduped per entity. The group doc is sent only at `since=0`, and access is not in the feed. | Hydration loops until `hasMore=false`. Revocation comes from `/v1/me/groups` or a 403. There is no group-update command today, so a group doc never changes after creation. |
| Conflicts | Every mutation carries an `operationId` (ledger with request-hash replay). Update and restore need `expectedRevision`, and a conflict returns `CONFLICT` with `details.server`. Delete ignores a stale revision. | Reuse unchanged. |
| Invites | 128-bit token stored as a hash. Expiry, max uses, revocation and per-uid/IP rate limits are in place, and every failure is `INVITE_INVALID`. Preview needs auth. `GET /join/:token` is a static page that redirects to `trekcents://` only. Links are built as `${apiBaseUrl()}/join/…` (workers.dev host). | Matches spec §11/§26, except that the canonical URL and the web fallback are missing. |
| Receipts | HMAC capability: upload valid 10 min, read 5 min. ≤ 5 MB, `image/jpeg`, FF D8 FF magic, SHA-256 checked, create-only R2 put. Mobile resizes to 2000 px, re-encodes at JPEG quality 0.7 → 0.35 and hashes. | The browser needs a canvas + WebCrypto equivalent. Capability URLs are built from `url.origin` + `/v1`. |
| Errors / logging | `{error:{status,message,details:{code,…}}}` with 18 codes in `commandErrors.ts`. Logging is generic `console.error` with no allowlist. | Map codes to plain language. Add an allowlist (Phase 8). |
| Env | Production `trekcents-api` is on workers.dev with no custom domain. The staging D1 id is `REPLACE_WITH_STAGING_D1_ID` (not provisioned). | **OWNER** gates (§9). |
| Theme | Mobile tokens (`src/theme/tokens.ts`) already have light + dark and a `CONTRAST_PAIRS` check. | Use them as the canonical set (§7). |

## 3. Reuse map

- **Reused unchanged:** the whole of `src/domain/*` (money, currencies, allocate, settle, categories,
  quickpicks, dates, history, the command parsers, commandErrors, receipts constants and magic check).
  Also `i18n/core.ts`, `i18n/money.ts`, `resources.json`, `theme/tokens.ts` and `features/format.ts`. Worker
  business handlers, D1 schema, feed, invites, receipts and the idempotency/conflict model are kept as they are.
- **Small shared extractions (Phase 1, test-covered, no behaviour change):**
  - move the record/row types used by `exportModel.ts` into `src/domain`, so CSV export has no `data/*` imports;
  - add `src/domain/apiContract.ts` with the request/response/feed types for `/v1/me`, `/v1/me/groups`,
    `/changes` and each `v2*` call (today these are implicit in `src/data/cloud.ts` and the handlers).
    Both the mobile `cloud.ts` and the web client use these types.
  - add an architecture test: `src/domain`, `i18n/core`, `i18n/money`, `theme/tokens` and `features/format`
    must not import react-native, expo or `data/*`.
- **Web-only (`web/`, sibling of `worker/`):** Vite + React 19 + React Router, its own tsconfig including
  the shared paths, the typed API client, cookie session handling, BroadcastChannel, canvas receipt
  prep, browser download/clipboard/share, responsive CSS and a11y.
- **Monorepo move (spec §4): not now.** The `../src/domain` import pattern already works for the Worker.
  Moving the mobile app into `apps/mobile` would touch Expo/EAS/android config for no benefit to the web
  work. Revisit after Web V1. **OWNER (D2)** to confirm.

## 4. Backend changes required

All changes are additive. `/v1/auth/register` and `/v1/auth/refresh` and the bearer flow stay as they are.

1. **Principal resolution.** `resolvePrincipal(req, env) → {uid, authKind:'native-device'|'web-session'}`
   is called once in the router and replaces the four `authenticate()` calls. Handlers keep receiving
   `principal.uid`, so no business handler changes signature and there is no `if web` inside handlers.
   Rules:
   - a bearer header goes down the native path;
   - a session cookie goes down the web path and also requires CSRF on POST/PUT/DELETE;
   - a request carrying both is rejected.
   Native regression is the existing worker auth tests plus the mobile two-device e2e, unchanged.
2. **Same-origin mount.**
   - Requests to `/api/v1/*` strip `/api` and dispatch to the same route table.
   - Receipt capability URLs and invite links are built from a computed public base (origin + `/api`
     prefix when the request came in through it) instead of the raw `url.origin`.
   - The receipt upload/read routes stay capability-only and ignore cookies.
3. **New D1 migration `0003_web_auth.sql`:**
   - `web_identities(identity_id, provider, provider_subject, uid, normalized_email, email_verified,
     created_at, last_login_at, disabled_at)` with UNIQUE(provider, provider_subject). `provider` is
     `google` or `email`. For email the subject is the normalized verified email; that is the only
     provider where email is the key, and only after the code is verified.
   - `web_sessions(session_id_hash PK, uid, csrf_hash, created_at, last_seen_at, expires_at,
     absolute_expires_at, revoked_at)`.
   - `auth_flows(flow_id_hash PK, kind, state, nonce, pkce_verifier, return_to, invite_token_enc,
     expires_at)` holds OAuth and email login state for 10 minutes and is deleted on use.
   - `email_codes(email_hash, code_hash, attempts, expires_at, used_at)`.
   - The uid namespace is shared with `devices.uid`. A first web sign-in mints a new uid. Nothing ever
     merges uids by email or name.
4. **Google OIDC:**
   - `GET /api/v1/auth/google/start?returnTo=` creates an `auth_flows` row, sets the
     `__Host-trekcents_flow` cookie (Lax, 10 min) and 302s to Google with state, nonce and S256 PKCE.
   - `GET /api/v1/auth/google/callback` checks the flow cookie, state and PKCE, then exchanges the code
     server-side.
   - It verifies the ID token against Google's JWKS (iss, aud, exp, nonce, sub, email_verified),
     upserts the identity, issues a session, and redirects to an allowlisted internal route.
   - Google tokens are discarded after the exchange.
   - Using the server redirect flow keeps Google's JS out of the page, so the CSP stays `'self'`.
5. **Email one-time code (not a magic link).** A 6-digit code works across devices and puts no token in a URL.
   - `POST /api/v1/auth/email/start`: always returns the same response. Rate limited per email and per IP.
   - `POST /api/v1/auth/email/verify`: code valid 10 min, 5 attempts, single use.
   - Delivery goes through an `EmailSender` adapter. **OWNER (D3):** provider (Cloudflare Email
     Sending, Resend or Postmark).
6. **Session and CSRF.**
   - Session cookie: `__Host-trekcents_session`, Secure, HttpOnly, Path=/, no Domain, SameSite=Lax. Lax
     is needed because the Google callback is a cross-site top-level redirect.
   - Lifetime: 7 days idle, 30 days absolute. The id is rotated on sign-in, and logout revokes it on
     the server.
   - CSRF: `GET /api/v1/auth/session` returns `{uid, email, csrfToken}`, and the token's hash is stored
     on the session. The client sends `X-TrekCents-CSRF` on every mutation. The server also checks that
     `Origin` equals the app origin and rejects non-JSON bodies.
   - `POST /api/v1/auth/logout`.
7. **Security headers and limits.** A header middleware for app responses (CSP per spec §26.2, HSTS,
   nosniff, `Referrer-Policy: no-referrer`, Permissions-Policy, COOP same-origin,
   `frame-ancestors 'none'`). `private, no-store` on all `/api` JSON. A 256 KB JSON body cap.
8. **Invites, canonical URL.**
   - `https://app.<domain>/join/<token>` is served by the web SPA.
   - The legacy Worker `/join` page on the API host keeps working for links already shared. It changes
     to show **Open in browser** (link to the app domain) and **Open in TrekCents app**, both user
     initiated. That removes the auto `location.replace` and any chance of a redirect loop.
   - The mobile `InviteSheet` and `joinInput` build links on the app domain. This is a small mobile
     change and needs tests, so **OWNER (D4)**.
   - The invite token survives sign-in in an encrypted field in `auth_flows`, never in the Google
     redirect.
9. **Participant linking, owner fix.** Add `v2ResolveParticipantClaim` (OWNER role, audited) so an owner
   can clear a mistaken claim. Everything else uses the existing `v2LinkSelf`. This can wait until after
   the beta.
10. **Account deletion** (before public release, not beta): revoke sessions and disable identities;
    revoke access where the account is not the sole owner; block when it is the sole owner of a live
    group until ownership is transferred.
11. **Logging allowlist**: fixed event names and codes only. Audit the existing `console.error` sites.
    This is Phase 8 but will be enforced by a test.

## 5. Spec items deliberately kept as current behaviour (flagged, not changed)

- **Delete ignores a stale revision** (`expenses.ts:165`). The spec's "Delete obeys conflict/tombstone
  rules" is satisfied as the backend defines it: a delete is a tombstone, edit-after-delete returns
  `EXPENSE_DELETED`, and restore needs a revision. I recommend keeping this rather than changing the
  engine. **OWNER (D5).**
- **A viewer may call `v2LinkSelf`.** It only links the viewer's own row, so this is fine.
- **The feed has no group/access entities.** The web app polls `/v1/me/groups` (Home every 30 s, and once
  per group-page poll cycle on focus). A 403 on `/changes` is treated as revoked: clear that group's
  cache and show "Your access to this group was removed."

## 6. Client architecture

- **Data:**
  - TanStack Query only for `/me` and `/me/groups`.
  - Each group gets a small store keyed by `uid:groupId` holding cursor, entities map and completeness
    (`COMPLETE`, `REFRESHING`, `PARTIAL`, `OFFLINE_STALE`).
  - Hydration loops `since=0` in pages of 200 until `hasMore=false`, then marks the group COMPLETE.
    Seq is applied monotonically and a bad cursor triggers a rehydrate.
  - Totals, settlement and categories are computed in memory with the shared domain. Only the expense
    list is virtualized; 1,000 expenses is about 5 requests on first load.
- **Polling:** 5 s on a visible group page, 30 s on Home, immediately on focus/online/after a mutation,
  paused while hidden, with jittered backoff. One timer per visible page.
- **Mutations:**
  - Only "Saved" after the server acknowledges.
  - The `operationId` is generated once per form submit and reused on retry, which also stops a double
    click from creating two expenses.
  - `CONFLICT` opens the Latest/Yours dialog.
- **Storage:** localStorage holds only theme, language and UI prefs. No group cache in IndexedDB for V1;
  memory only, which removes most of the §20 risk. A sessionStorage draft is used only across a
  re-authentication, kept ≤ 30 min, and holds no receipt.
- **Logout:** revoke the session, clear query and stores, BroadcastChannel `{type:'logout'}`, then
  `location.replace('/sign-in')`. On `pageshow` with `persisted`, revalidate the session before showing
  the page.
- **Receipts:** `createImageBitmap`, then a canvas with long edge 2000 px, then `toBlob('image/jpeg')`
  at quality 0.7/0.5/0.35 to stay ≤ 5 MB. Canvas re-encoding strips EXIF. The hash is
  `crypto.subtle.digest('SHA-256')`. The existing Worker contract is unchanged.
- **CSV:** the shared `exportModel`. "Full export" is enabled only when the group is COMPLETE; otherwise
  the app refreshes first. This fixes the mobile limitation where exports are always PARTIAL.

## 7. Design tokens

- The mobile palette is the canonical brand. The spec's proposed palette matches it on bg and surface;
  its accent, positive and negative are different shades.
- The web app imports `src/theme/tokens.ts` and emits CSS variables from it, so there is no second
  palette. The existing `CONTRAST_PAIRS` test covers AA for both themes.
- The teal palette on the legacy join page is retired.

## 8. Hosting

- **Recommendation (OWNER D6):** a single Worker with **Workers Static Assets** serving the Vite build on
  `app.<domain>`, with `/api/v1/*` handled in the same Worker.
- That gives true same-origin with no proxy hop, one deploy, and one place for headers. `api.<domain>`
  (and the current workers.dev host) keep serving native clients.
- The spec suggests Cloudflare Pages. Pages would need a Function proxy, so it is a second deploy for
  the same result.
- Static assets: hashed files are immutable; `index.html` is `no-cache`.

## 9. Owner gates

| # | Decision / action | Needed by |
|---|---|---|
| D1 | Merge `feat/expense-history` → `main` | Phase 1 |
| D2 | No monorepo move for V1 | Phase 1 |
| D3 | Email provider + sending domain | Phase 3 |
| D4 | Canonical invite domain; mobile link-builder change | Phase 4 |
| D5 | Keep current delete semantics | Phase 6 |
| D6 | Single Worker + static assets (vs Pages) | Phase 2 |
| G1 | Own the domain (`trekcents.com`?) and add `app.`, `api.`, `staging.` and `api-staging.` to Cloudflare | Phase 2 deploy |
| G2 | Provision staging D1 and R2, and staging secrets (JWT, RECEIPT, SESSION) | Phase 3 staging |
| G3 | Google Cloud OAuth clients (staging + production) with exact redirect URIs | Phase 3 |
| G4 | Hindi/Telugu native-speaker review | Public launch |

## 10. Phases

Each phase ends with tests and a "verified / not verified" note in `docs/PROGRESS.md`.

| Phase | Scope | Exit tests |
|---|---|---|
| W1 Shared boundaries | CSV type decoupling, `apiContract.ts`, purity architecture test | All jest/node/worker tests unchanged and green |
| W2 Web shell | `web/` Vite app, router, tokens → CSS vars, i18n (en/hi/te, `<html lang>`), error boundary, offline banner, the static-assets Worker config, local dev with `wrangler dev` | Vitest + Testing Library, build, axe smoke, 320 px no-scroll |
| W3 Web auth | Principal resolver, `/api` mount, migration 0003, Google OIDC, email OTP + adapter (console sender in dev), cookies, CSRF, logout and multi-tab, headers, body cap | Worker: tampered state/nonce/PKCE, CSRF, Origin, open redirect, enumeration, both-credentials request rejected, **native register/refresh/bearer regression**. Playwright: sign-in → reload → logout → Back |
| W4 Home + invites | Group list (per-currency, archived collapsed), create group, `/join/:token` (generic landing → auth → preview → explicit Join → `history.replace`), legacy join page change, mobile link change, "Which person are you?" via `v2LinkSelf` | Invite acceptance tests from spec §37; token absent from referrer, title and logs |
| W5 Group read | Hydration/completeness store, polling, dashboard (total, your position, settle, paid/share/balance, categories), virtualized list + filters | 1,000-expense fixture; COMPLETE only at `hasMore=false`; unlinked account sees no balance |
| W6 Mutations | Add/edit/delete/restore, FX, split, late joiner, conflict dialog, idempotent submit | Shared fixtures match mobile exactly (JPY/KWD, remainders); conflict UX; double click |
| W7 Receipts + export | Canvas/WebCrypto receipt pipeline, receipt states, CSV, copy/share | Size/MIME rejections, expiry, unauthorized read, CSV formula/Unicode |
| W8 Hardening | a11y (WCAG 2.2 AA), logging allowlist, CSP verification, browser matrix, two-browser Playwright scenario (spec §38), CI workflow | Full spec §37 release-blocking list |
| W9 PWA | Optional | — |

CI (W2 onward, GitHub Actions): `npm ci` (root, worker, web), typecheck ×3, lint, jest + node, worker
vitest, web vitest, web build, Playwright smoke on Chromium. The WebKit/Firefox matrix is added in W8.

## 11. Not verified in Phase 0

- No code was run. Test counts are taken from `PROGRESS.md` and a grep, not from a run.
- Whether Workers Static Assets and the `__Host-` cookie behave correctly on workers.dev has not been
  checked. A custom domain is assumed (G1).
