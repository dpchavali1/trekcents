# TrekCents Web V1
## Product, UX, Security & Engineering Master Specification
### Claude Coding Handoff

**Version:** 1.1  
**Date:** 2026-10-09  
**Product:** TrekCents  
**Target:** Responsive web application / PWA-ready web client  
**Repository:** existing TrekCents GitHub repository  
**Primary principle:** **Reuse the TrekCents domain model and Cloudflare Worker backend. Build a dedicated web client; do not port the mobile UI unchanged and do not break the native client's existing authentication/API contract.**

---

# 0. Instructions to Claude

This document is the implementation contract for TrekCents Web.

Before changing code:

1. Inspect the current TrekCents repository and identify the current source-of-truth branch.
2. At the time this specification was prepared, the latest reviewed work was on `fix/review-findings`, ahead of `main`. If branches have changed, compare them and report the difference before coding.
3. Read the existing architecture documents, shared domain code, Worker API, tests, and mobile data model.
4. Produce a short Phase 0 implementation plan showing:
   - what can be reused unchanged,
   - what should become shared packages,
   - what is web-only,
   - what backend changes are required,
   - any conflicts with this specification.
5. **Do not rewrite the accounting engine, settlement engine, category rules, currency logic, invite model, or backend merely to make the web client easier.**
6. **Do not modify the mobile app behavior unless a shared-code extraction requires it and the change is covered by tests.**
7. Do not deploy production infrastructure or change production data without owner approval.
8. Do not weaken authorization, invite security, receipt security, or data validation.
9. Every implementation phase must end with tests and a written statement of what was and was not verified.
10. If this spec conflicts with newer committed architecture, stop and report the conflict rather than silently choosing one.


## 0.1 Current-code baseline that Claude must preserve

At the time of this review, the latest inspected repository branch is `fix/review-findings`.

The current Worker already contains:

- device registration and refresh through `/v1/auth/register` and `/v1/auth/refresh`,
- short-lived bearer JWT authentication for the native app,
- `/v1/call/:name` command dispatch,
- `/v1/me` and `/v1/me/groups`,
- per-group `/v1/groups/:id/changes` polling,
- role enforcement through the shared access layer,
- invite creation/preview/redeem commands,
- D1 persistence,
- private R2 receipt upload/read capability routes,
- receipt validation and cleanup.

Therefore Web V1 is an **extension of the current Worker**, not a replacement for it.

Claude must preserve the native contract unless an approved versioned migration says otherwise.

The target authentication model is:

```text
Native app
  device identity
      ↓
Authorization: Bearer <short-lived JWT>
      ↓
             ┌──────────────────────┐
             │ Canonical principal  │─── uid
             └──────────────────────┘
      ↑
Web browser
  recoverable login
      ↓
HttpOnly web session cookie
```

Both authentication methods resolve to the same TrekCents `uid`/principal abstraction before group authorization is evaluated.

Do not scatter “native vs web” authorization logic through expense/group handlers.

## 0.2 Locked architectural decisions

Unless Phase 0 proves one is impossible, treat these as locked:

- Mobile remains Expo/React Native and keeps its local-first SQLite/outbox design.
- Web is a dedicated React/TypeScript browser client.
- Shared financial/domain rules remain the single source of truth.
- Cloudflare Worker remains the backend.
- D1 remains structured storage.
- R2 remains private receipt storage.
- Web V1 is online-first.
- Web V1 uses recoverable authentication.
- Browser sessions use HttpOnly cookies.
- Native bearer-token authentication continues to work.
- Browser API calls should be same-origin from the app domain wherever practical.
- No third-party advertising or behavioral tracking is required for Web V1.
- No production deployment occurs from Phase 0.


---

# 1. Product vision

TrekCents Web is a simple, modern browser client for the same TrekCents groups used by the mobile application.

It is **not** a separate accounting product and **not** a desktop admin console.

Its purpose is to remove installation friction and make group expenses easy to use from phones, tablets, laptops, and desktops.

A person should be able to:

- receive a TrekCents invite link,
- open it in a browser,
- sign in securely,
- join the group,
- immediately understand total spending and who owes whom,
- add or edit expenses,
- attach receipts,
- export/share summaries,
- continue later from another browser or the mobile app.

TrekCents remains a **record keeper only**. It does not hold, move, lend, or transfer money.

---

# 2. Core product principles

## 2.1 Simple before powerful

A first-time user must understand the product within 30 seconds.

The primary flow is:

**Open group → Add expense → See updated totals → Settle up**

Advanced controls remain available but visually secondary.

## 2.2 Same financial truth everywhere

Mobile and web must calculate the same:

- converted group amounts,
- participant shares,
- balances,
- categories,
- late-joiner eligibility,
- explicit splits,
- settlements,
- rounding.

There must never be a “web calculation” and a separate “mobile calculation.”

The shared TrekCents domain package is the source of truth.

## 2.3 Server authorization is authoritative

The browser is untrusted.

All permissions and financial mutations must be validated by the backend even if the UI already validated them.

## 2.4 Responsive, not two separate websites

Use one responsive web application.

The information architecture stays the same across devices while layout adapts.

## 2.5 Online-first web V1

The native app may remain local-first.

The first web release should be simpler:

- reading requires a usable connection except for cached UI,
- mutations require server acknowledgement before being called saved,
- forms may preserve unsaved drafts locally,
- full offline outbox/synchronization is a later enhancement.

Do not pretend a web mutation is saved if the server has not accepted it.

## 2.6 No hidden complexity

The UI should say:

- “Saved”
- “Couldn’t save”
- “You’re offline”
- “Someone changed this expense first”

Do not expose internal terms such as revision, optimistic concurrency, D1, R2, operation ID, outbox, JWT, or cache invalidation.

---

# 3. Recommended architecture

## 3.1 High-level architecture

```text
                    ┌──────────────────────────┐
                    │    TrekCents Domain      │
                    │ money / split / settle   │
                    │ categories / validation  │
                    └────────────┬─────────────┘
                                 │
               ┌─────────────────┴─────────────────┐
               │                                   │
      ┌────────▼─────────┐               ┌─────────▼────────┐
      │ TrekCents Mobile │               │ TrekCents Web     │
      │ Expo / RN        │               │ React / Vite      │
      │ SQLite / native  │               │ Browser APIs      │
      └────────┬─────────┘               └─────────┬────────┘
               │                                   │
               └────────────────┬──────────────────┘
                                │ HTTPS API
                     ┌──────────▼──────────┐
                     │ Cloudflare Worker   │
                     │ auth / commands     │
                     │ groups / changes    │
                     └──────────┬──────────┘
                                │
                   ┌────────────┴────────────┐
                   │                         │
             ┌─────▼─────┐             ┌────▼─────┐
             │ D1        │             │ R2       │
             │ records   │             │ receipts │
             └───────────┘             └──────────┘
```

## 3.2 Recommended web technology

Use:

- React 19
- TypeScript
- Vite
- React Router
- CSS variables + plain CSS modules or a small internal design system
- shared TrekCents domain package
- a small typed API client
- Playwright for browser E2E
- Testing Library for components
- accessibility testing with axe or equivalent
- optional TanStack Query if it materially simplifies server cache handling

Avoid introducing a heavyweight UI framework unless there is a strong reason.

## 3.3 Hosting and browser API topology

Preferred deployment:

- static web client on Cloudflare Pages or equivalent CDN hosting,
- existing TrekCents Worker as the API,
- D1 for structured data,
- R2 for receipts.

Preferred public domains:

- `https://app.trekcents.com`
- `https://api.trekcents.com` for native/mobile clients and direct API operations.

For the browser, prefer routing API calls through the **same web origin**, for example:

```text
https://app.trekcents.com/api/v1/...
                         ↓
                  TrekCents Worker
```

This is preferable to making the browser depend on cross-origin credentialed CORS because it simplifies:

- HttpOnly host-only cookies,
- CSRF protection,
- CSP,
- OAuth callback validation,
- privacy,
- debugging.

The Worker may expose the same implementation under the native `api.trekcents.com` hostname. Do not duplicate business handlers.

If same-origin proxying is technically impractical, Phase 0 must document the cross-origin cookie/CORS/CSRF design before implementation.

Staging must be separate:

- `staging.trekcents.com`
- `api-staging.trekcents.com`
- separate D1
- separate R2
- separate OAuth credentials
- separate session/receipt secrets.

Preview/test builds must never point to production by default.

---

# 4. Monorepo design

Target structure:

```text
trekcents/
  apps/
    mobile/
    web/

  packages/
    domain/
    api-client/
    i18n/
    shared-types/

  worker/

  docs/
```

Migration to this exact layout is optional if it creates excessive churn.

The important boundary is:

### Shared
- money
- currency metadata
- rate parsing/conversion
- participant eligibility
- allocation
- settlement
- categories
- command schemas
- validation
- i18n message keys where appropriate
- API request/response types

### Mobile only
- Expo Router native shell
- expo-sqlite
- expo-file-system
- expo-image-picker
- expo-local-authentication
- expo-notifications
- native share UI
- mobile offline outbox

### Web only
- browser router shell
- web authentication UI
- browser session handling
- browser receipt picker/upload
- desktop responsive layout
- browser downloads
- browser clipboard/share fallbacks
- web accessibility
- service worker/PWA if enabled later

Do not litter shared code with repeated `Platform.OS === 'web'` branches.

---

# 5. Primary information architecture

TrekCents Web has two primary user surfaces:

1. **Home**
2. **Group**

Supporting actions use sheets, dialogs, or lightweight routes.

There is no complex sidebar navigation.

Recommended routes:

```text
/                       Home / groups
/sign-in                Authentication
/join/:token            Invite landing
/g/:groupId             Group
/settings               Optional dedicated settings URL
/privacy                Privacy policy
/help                   Minimal help
```

Settings may display as a modal on wide screens and a full page on narrow screens.

---

# 6. Visual design system

## 6.1 Design character

TrekCents should feel calm, trustworthy, warm, lightweight, contemporary, and simple.

Use generous whitespace and strong typography rather than decorative graphics.

## 6.2 Color system

The web client must first compare these proposed tokens with the current TrekCents mobile design tokens. Preserve recognizable TrekCents branding across clients. If the mobile palette differs, Phase 0 should propose one canonical token set and explain any accessibility-driven web adjustment rather than creating a second brand.

Proposed web baseline:

```css
--bg: #FAF6EF;
--surface: #FFFFFF;
--surface-subtle: #F4EEE5;
--text: #231F1B;
--text-muted: #6E665E;
--border: #DED5CA;

--accent: #C65D1E;
--accent-hover: #A94D17;
--accent-soft: #F7E4D7;

--positive: #217A52;
--positive-soft: #E5F4EC;

--negative: #B54236;
--negative-soft: #F9E7E4;

--warning: #9A6500;
--warning-soft: #FFF2D6;

--focus: #245FCC;
```

Dark mode must be purpose-designed, not automatically inverted.

All normal and interactive text must meet WCAG AA contrast.

## 6.3 Typography

Use system fonts for performance and privacy.

Recommended sizes:

- body: 17px
- small supporting text: 14–15px
- inputs: 18px
- section heading: 22–24px
- page heading: 30–36px
- total amount: 38–52px depending on viewport

Minimum interaction target: 44 × 44 CSS pixels.

## 6.4 Shape and motion

- cards: 16px radius
- inputs: 12px radius
- pills/chips: 999px radius
- use borders more than shadows
- 120–180 ms small transitions
- 180–240 ms modal/sheet transitions
- respect `prefers-reduced-motion`

---

# 7. Responsive layout

Use content-based breakpoints approximately:

- small: `< 640px`
- medium: `640–959px`
- wide: `>= 960px`

Test at least 320, 375, 430, 768, 1024, 1280, and 1440 CSS px.

## Home — mobile

```text
TrekCents                       ⚙

[ New group ]
[ Join with code ]

Your groups

┌──────────────────────────────┐
│ Goa Trip                     │
│ 5 people · INR               │
│ ₹24,890                      │
│ You owe ₹1,250               │
└──────────────────────────────┘
```

## Home — desktop

Centered container, max width about 1080px.

Use a responsive 2-column card grid only when cards remain comfortably readable.

Do not create a permanent desktop navigation rail.

---

# 8. Group page design

## 8.1 Mobile web

```text
‹ Groups

Goa Trip
5 people · INR                       Share

₹24,890 spent
You owe ₹1,250

[ + Add expense ]

Settle up
A pays B ₹...
C pays D ₹...

Where the money went
...

Expenses
Search / Filter
...
```

Add Expense opens a bottom sheet or full-screen sheet.

## 8.2 Desktop

```text
┌─────────────────────────────────────────────────────────────┐
│ ‹ Groups      Goa Trip                    Share   •••       │
│               5 people · INR                              │
├───────────────────────┬─────────────────────────────────────┤
│ ADD EXPENSE           │ ₹24,890 spent                       │
│ Amount                │ You owe ₹1,250                       │
│ Description           │                                     │
│ Paid by               │ SETTLE UP                           │
│ Category              │ A → B ₹...                          │
│ Split                 │ C → D ₹...                          │
│ Date                  │                                     │
│ Receipt               │ WHERE THE MONEY WENT                │
│ [ Add expense ]       │ ...                                 │
│ sticky within column  │ EXPENSES / filters / list           │
└───────────────────────┴─────────────────────────────────────┘
```

Recommended:

- left form: 340–400px
- right content: remaining width
- max width: 1240–1320px
- gap: 28–36px

At medium widths collapse to one column.

---

# 9. Home requirements

Each group card shows:

- group name
- participant count
- group currency
- total spent
- current user's balance if linked to a participant
- archived state if shown
- meaningful freshness state only when needed

Never combine totals across different currencies.

Actions:

- open
- archive/unarchive
- remove from this browser
- invite/share if authorized.

Archived groups remain collapsed by default.

---

# 10. Create group

Create Group is a sheet/dialog.

Fields:

1. Group name
2. Group currency
3. Participants
4. Optional description
5. Accounting start date
6. Optional “I am one of these people” mapping

Currency picker must:

- search code/name/symbol
- pin INR, USD, EUR, GBP, AED, SGD
- show all supported currencies after that
- store ISO code, never the symbol as identifier.

Create requires internet in Web V1.

Errors are inline and focus moves to first invalid field.

---

# 11. Invite and join

Primary invite URL:

```text
https://app.trekcents.com/join/<token>
```

The invite token must never appear in analytics or application logs.

For a valid invite show a minimal preview, then require an explicit **Join group** action.

If authentication is required:

1. preserve invite context,
2. authenticate,
3. return to join confirmation,
4. join only on explicit user action.

Invalid, expired, revoked, used-up, or guessed invites must all use the same generic message:

> This invite is no longer available. Ask someone in the group for a new link.

## 11.1 Invite-token privacy

Invite tokens are bearer secrets until redemption.

Mandatory behavior:

- `Referrer-Policy: no-referrer` on invite pages.
- no third-party analytics, ads, chat widgets, fonts, or pixels on a URL that still contains an invite token.
- do not place the token in logs, error reports, page titles, Open Graph metadata, or analytics events.
- after successful redemption, replace browser history with a clean group URL so the token is no longer visible in the address bar.
- after a failed/expired invite is handled, navigate to a token-free error route or replace the URL where practical.
- do not persist redeemed invite tokens in localStorage or IndexedDB.
- generic social/link previews must not reveal the private group name before authorized preview.

## 11.2 Preview timing

The current Worker preview command sits behind authenticated command dispatch. Web V1 should therefore use this safe default:

1. show a generic TrekCents invite landing page,
2. authenticate if needed,
3. request authorized invite preview,
4. show group name/currency/role preview,
5. require explicit **Join group**,
6. redeem.

Do not introduce a public endpoint that leaks group names merely to make the landing page prettier unless separately security-reviewed.

---

# 12. Authentication

## 12.1 Web uses recoverable identity

Web V1 supports:

### Primary
**Continue with Google**

### Secondary
**Email one-time code or magic link**

No password database in Web V1.

Apple sign-in is optional later.

## 12.2 Do not replace native authentication

The existing native Worker contract uses device registration, a device secret and short-lived bearer JWTs.

Web authentication must coexist with it.

Introduce a canonical server concept such as:

```ts
type Principal = {
  uid: string;
  authKind: 'native-device' | 'web-session';
};
```

Then command/feed/access handlers operate on `Principal.uid`.

Do not fork expense/group business logic by client type.

## 12.3 Web identity mapping

Preserve the existing TrekCents `uid` used in group `access`.

Suggested tables/concepts:

```text
web_identities
  identity_id
  provider
  provider_subject
  uid
  normalized_email
  email_verified
  created_at
  last_login_at
  disabled_at

web_sessions
  session_id_hash
  uid
  created_at
  last_seen_at
  expires_at
  absolute_expires_at
  revoked_at
  user_agent_hash?   optional
```

Requirements:

- `(provider, provider_subject)` unique.
- one identity maps to exactly one TrekCents uid.
- email alone is never the durable provider identity key.
- verified provider claims are required before account creation/linking.
- do not trust email supplied by browser JavaScript.

Adapt names to the existing D1 conventions rather than creating incompatible parallel models.

## 12.4 Google authentication

Use OpenID Connect Authorization Code flow with PKCE and server-side token exchange/verification.

Mandatory:

- `state`
- `nonce`
- PKCE
- exact redirect allowlist
- issuer validation
- audience/client-ID validation
- expiry validation
- verified subject (`sub`) as provider key
- verified email flag where email is used.

Provider access/refresh tokens must not be exposed to application JavaScript or stored in localStorage.

TrekCents should retain only the minimum provider data necessary after sign-in.

## 12.5 Email fallback

Prefer a short-lived one-time code or single-use magic link.

Requirements:

- code/token expires quickly,
- one successful use invalidates it,
- resend is rate limited,
- verification attempts are rate limited,
- response does not reveal whether an email already has a TrekCents identity,
- email contents do not include private group data,
- pending invite context is restored after successful authentication.

Email delivery must be behind an adapter so the provider can be changed without rewriting authentication logic.

## 12.6 Web session cookie

Use an opaque, cryptographically random session ID. Store only its hash server-side.

Recommended cookie name:

```text
__Host-trekcents_session
```

Cookie attributes:

- `Secure`
- `HttpOnly`
- `Path=/`
- no `Domain` attribute
- `SameSite=Lax` unless Phase 0 proves Strict is compatible with the chosen OAuth/email callback flow.

Recommended defaults:

- inactivity timeout: 7 days
- absolute lifetime: 30 days
- rotate the session ID after successful authentication and security-sensitive account linking
- revoke server-side on logout.

These durations may be changed in Phase 0 with rationale, but Claude must not leave session lifetime undefined.

## 12.7 CSRF

Because browser auth uses cookies, every state-changing web request requires CSRF protection.

Preferred same-origin model:

- host-only session cookie,
- server-generated CSRF token,
- token sent in a custom request header,
- validate Origin/Host for mutations,
- reject requests with missing/mismatched CSRF state.

Never use GET for mutations.

Native bearer requests are not required to send browser CSRF tokens.

## 12.8 Sign-out

Sign out must:

1. revoke the server-side session,
2. expire the session cookie,
3. clear query caches,
4. clear user-specific browser caches/drafts,
5. clear in-memory group data,
6. broadcast logout to other TrekCents tabs,
7. navigate with history replacement to a signed-out page.

Back/forward navigation must not reveal another user's previously rendered private group after logout.

## 12.9 Multi-tab session behavior

Use `BroadcastChannel` or an equivalent non-secret mechanism to communicate:

- logout,
- account switch,
- material mutation/cache invalidation.

Do not broadcast tokens or private payloads.

## 12.10 Identity is not an accounting participant

A TrekCents account/access identity and a group participant are separate concepts.

Joining a group must **not** silently create a new accounting participant if the trip already contains that person.

If the current `access` row is not linked to a participant:

- the group remains fully usable according to role,
- personalized “You owe / You get back” stays hidden,
- the UI may offer **Which person are you?**.

A participant-linking design must be server enforced.

Preferred rule:

- user may claim an unclaimed participant with explicit confirmation,
- a participant already claimed by another identity cannot be silently stolen,
- owner can resolve mistaken linkage through a separately authorized action,
- linking/unlinking is audited,
- accounting history is not rewritten by account linkage.

If the current backend lacks this command, Phase 0 must identify it as a required backend extension before implementing “Your position”.

## 12.11 Native-to-web account linking

Longer term, a native anonymous/device uid should be linkable to a recoverable web identity without losing group access.

Web V1 private beta may launch before this is implemented, but:

- schema must not make it impossible,
- do not automatically merge two uids by matching email/name,
- merges/linking require proof of both identities or an owner-approved recovery process.

## 12.12 Account deletion semantics

Before public release, implement and document account deletion.

Recommended semantics:

- revoke all web sessions,
- remove/disable login identities,
- revoke future group access owned by that uid according to group ownership rules,
- retain shared expense records required for other group members,
- remove or minimize recoverable personal account data,
- do not pretend shared exports/screenshots on other devices can be erased.

Owner transfer must be handled before deleting an account that is the only owner of a live group.


---

# 13. Add Expense UX

Form order:

1. Amount
2. Description
3. Quick picks
4. Who paid
5. Category
6. Split
7. Date
8. Paid in another currency
9. Receipt
10. Add expense

## Amount
- large input
- locale aware
- exact minor-unit parsing
- never use uncontrolled floating-point money arithmetic.

## Description
Placeholder: **What was it for?**

## Quick picks
Show exactly 4 before expansion. Use shared TrekCents quick-pick rules.

## Payer
Chips for small groups; searchable selection for large groups.

## Category
Use the shared classifier and shared custom-category behavior.

## Split
Default **Everyone eligible**. Optional **Choose people**.

## Date
Default to today in the group's accounting timezone.

## Validation
Order:
1. amount
2. description
3. payer
4. split
5. date eligibility
6. currency/rate
7. receipt.

Backend validates again.

---

# 14. Multi-currency

All group totals use group currency.

Foreign expense fields:

- original currency
- original amount
- manually entered rate
- converted group amount preview.

Rate label:

> 1 USD = 83.20 INR

Preview:

> USD 25.00 = INR 2,080.00

No live rates in V1.

Never silently recalculate historical expenses using a new rate.

---

# 15. Participant rules

Web must use the exact same shared rules as mobile:

- prospective join
- retrospective join
- effective join date
- Share earlier costs too
- explicit split override
- payer cannot pay before eligibility date.

UI translates domain errors into plain language.

Example:

> Priya joined on 4 Oct. Pick that date or a later one.

---

# 16. Expense list

Support:

- search
- category filter
- payer filter
- date range
- receipt-only filter
- sort newest/oldest.

Filters should be collapsed behind a single **Filters** control.

Each row shows:

- description
- category
- payer
- date
- group amount
- original currency/rate when applicable
- receipt indicator
- pending/conflict status only when relevant.

For large histories use pagination, virtualization, or incremental rendering.

Target usability with at least 1,000 expenses.

---

# 17. Dashboard

Show:

## Total spent

Primary large number.

## Your position

If current account is linked to a participant:

- You owe X
- You get back X
- Settled

Do not guess linkage. If no linkage exists, show a neutral **Link yourself to a participant** affordance only when the server says a safe claim/link action is available.

## Settle up

Use shared deterministic transfers. Do not promise minimum transfer count unless mathematically guaranteed.

## Paid / share / balance

| Person | Paid | Share | Balance |
|---|---:|---:|---:|

## Category breakdown

Text/list first; charts optional.

## Spending by date

Secondary, not dominant.

---

# 18. Receipts

Browser flow:

- file picker
- camera capture where supported
- resize
- JPEG re-encode
- strip metadata where practical
- enforce shared byte limit
- calculate SHA-256 if Worker contract requires it.

Upload through the existing Worker-issued capability.

R2 remains private.

Receipt read URLs must be short-lived and authorized.

Distinguish:

- expense saved, photo uploading
- photo failed
- photo unavailable
- photo removed.

Never roll back the expense just because receipt upload fails.

---

# 19. Sharing and exports

Share menu:

- Copy invite link
- Copy settlement summary
- Share via browser when supported
- Download CSV

`navigator.share()` is progressive enhancement only.

CSV must preserve existing TrekCents safety rules:

- UTF-8 compatibility
- RFC 4180 escaping
- formula injection neutralization
- ISO dates
- original foreign amount
- original currency
- rate
- converted amount
- participant/payer/category fields.

---

# 20. Browser storage policy

## localStorage allowed only for
- language
- theme
- harmless UI preferences.

## IndexedDB may contain
- temporary form drafts
- optional short-lived cache
- future offline queue if separately designed.

Any cached group data must be:

- scoped by uid
- cleared on logout/account switch
- schema-versioned
- treated only as cache, never authorization.

Never persist auth/session/provider secrets in localStorage or normal IndexedDB.

## 20.1 Draft policy

Web V1 should not persist full financial drafts by default.

Normal expense-entry drafts live in memory.

If a reauthentication flow would otherwise destroy a draft, a short-lived account-scoped draft may be placed in `sessionStorage` with:

- group ID,
- expiry no longer than 30 minutes,
- no receipt bytes,
- automatic removal after save/cancel/logout/account switch.

Do not keep indefinite “ghost drafts”.

## 20.2 Browser cache isolation

All user-specific caches must include the authenticated uid in their namespace.

An account switch must create a fresh cache namespace and destroy the previous one.

Never infer authorization from cached membership.

## 20.3 Back-forward cache and private screens

On browser `pageshow`/restore from BFCache, revalidate session state before allowing a private group screen to become interactive.

After logout, use history replacement and cleared app state so Back does not reveal active private UI.

---

# 21. Offline behavior

Web V1 is online-first.

If connection drops after data loads:

- keep current view visible
- show **Offline**
- do not blank screen.

New mutation while offline:

> You're offline. This expense hasn't been saved yet.

Preserve the draft.

If cached group data is displayed after reload:

> Offline copy — changes may be out of date.

Full offline mutation queue is a later phase and must reuse existing idempotency/conflict rules.

## 21.1 Data completeness state

The client must distinguish:

- **COMPLETE** — initial group snapshot/change feed fully hydrated to `hasMore=false`,
- **REFRESHING** — known complete base plus update fetch in progress,
- **PARTIAL** — hydration interrupted or cache cannot prove completeness,
- **OFFLINE_STALE** — complete-at-last-sync but currently offline.

Financial totals may continue to display when stale, but the UI must not imply real-time freshness.

Full CSV export is allowed only when the client can prove a complete group dataset for the export scope. Otherwise refresh first or explicitly label/block a partial export.

---

# 22. Conflict UX

On revision conflict:

```text
Someone changed this expense while you were editing.

Latest version
[...]

Your version
[...]

[ Use latest ]
[ Review my changes ]
```

Never silently overwrite another user's change.

---

# 23. Roles

Roles:

- owner
- editor
- viewer

UI hides/disables inappropriate actions, but server authorization remains mandatory.

Viewer forged writes must fail server-side.

Revoked users must lose future access according to backend policy.

---

# 24. Settings

Keep it short:

## Account
- account identity
- sign out
- future account linking/device management

## Appearance
- System
- Light
- Dark

## Language
- English
- Hindi
- Telugu

## Privacy & data
- clear browser cache
- privacy policy
- export guidance

Do not copy native biometric lock into web.

---

# 25. Accessibility

Target WCAG 2.2 AA.

Mandatory:

- keyboard access to every action
- visible focus indicators
- no keyboard traps
- logical tab order
- semantic headings
- associated labels
- inline errors and error summary
- aria-live for save/error status where appropriate
- text equivalents for charts
- color never sole indicator
- usable at 200% zoom
- no page horizontal scroll at 320px
- reduced-motion support
- screen-reader labels for icon-only controls.

---

# 26. Security

## HTTPS
HTTPS only in production plus HSTS.

## CSP
Use a restrictive CSP. Avoid `unsafe-eval` and unnecessary third-party script origins.

## XSS
Never render descriptions/names as raw HTML.

## Authorization
Every backend endpoint verifies authenticated principal, group access, non-revoked state, required role, and group ownership of target resource.

## Invite security
- CSPRNG tokens
- hashed storage
- expiry
- max uses
- revocation
- generic invalid response
- redemption rate limiting
- no token logging.

## Receipt security
- private R2
- short-lived upload/read capability
- size validation
- MIME validation
- JPEG magic validation
- SHA-256 validation where required
- delete rejected bytes.

## Logging
Never log:
- invite token
- session cookie
- OAuth token
- receipt capability URL
- device secret
- expense descriptions
- participant names
- full financial payloads.

Use allowlisted diagnostic event names/codes.

## 26.1 Browser security headers

Production app responses should include, as applicable:

- `Strict-Transport-Security`
- `Content-Security-Policy`
- `Referrer-Policy: no-referrer`
- `X-Content-Type-Options: nosniff`
- `Permissions-Policy` denying unnecessary camera/microphone/location capabilities by default
- `Cross-Origin-Opener-Policy: same-origin` if verified compatible with authentication flows
- clickjacking protection through CSP `frame-ancestors 'none'`.

Do not enable COEP merely for fashion; it can break OAuth/popups and third-party provider behavior.

## 26.2 CSP baseline

Prefer a nonce-free/static-build CSP such as:

```text
default-src 'self';
base-uri 'none';
object-src 'none';
frame-ancestors 'none';
script-src 'self';
style-src 'self';
img-src 'self' blob: data:;
connect-src 'self';
font-src 'self';
form-action 'self';
```

Extend only for specific reviewed authentication/image endpoints.

Avoid third-party script tags in the authenticated app.

## 26.3 Cache-control

- authenticated API JSON: `Cache-Control: private, no-store`
- receipt reads: `private, no-store`
- auth callbacks: `no-store`
- invite-token pages: `no-store`
- static hashed JS/CSS: long-lived immutable caching
- HTML app shell: short/no-cache with revalidation so releases propagate.

CDN caching must never key private API data only by URL.

## 26.4 OAuth/login hardening

Authentication callback handlers must validate state/nonce/PKCE before creating a TrekCents session.

Never redirect to arbitrary `returnTo` URLs. Use a strict internal route allowlist.

Do not include invite tokens in third-party OAuth redirect URLs when avoidable; retain invite state server-side or in a short-lived first-party flow state.

## 26.5 Request size and parser limits

Set explicit body-size limits for JSON routes.

Reject unexpected content types.

Receipt byte limits remain enforced independently by receipt upload code.

## 26.6 Observability boundary

Server operational telemetry may contain:

- fixed route name
- HTTP status/error code
- latency
- request/correlation ID
- environment
- coarse worker outcome.

It must not contain request bodies, authorization headers, invite tokens, participant names, descriptions, receipt capability URLs, or full financial records.

Client error reporting follows the same allowlist principle.

## 26.7 Abuse controls

Rate limit:

- Google/email auth initiation as applicable,
- email code sends,
- email verification attempts,
- invite preview/redeem,
- group creation,
- invite creation,
- receipt upload capability creation.

After repeated abuse, a CAPTCHA/challenge may be introduced behind the authentication adapter, but CAPTCHA is not required for normal V1 users.

## 26.8 Supply-chain and deployment security

- lock dependencies
- use reproducible CI installs
- dependency update PRs separate from major product changes where practical
- no secrets in Vite `VITE_*` variables
- no production Worker secrets in repository or Pages build logs
- staging/prod secrets are separate
- production deployment requires protected branch/environment approval.

## 26.9 Threat model minimum

Phase 0 must explicitly cover at least:

| Threat | Required control |
|---|---|
| stolen invite URL | expiry, max uses, revocation, token secrecy |
| XSS | escaping, CSP, no raw HTML |
| CSRF | host-only cookie + CSRF validation + Origin check |
| session theft | Secure/HttpOnly cookie, rotation, revocation |
| account enumeration | generic email/invite responses |
| forged viewer write | server role checks |
| revoked member cached screen | server revalidation + cache invalidation |
| receipt URL forwarding | short TTL + access recheck |
| duplicate expense submission | stable operation ID/idempotency |
| concurrent edit | expected revision/conflict UX |
| cross-account browser cache | uid-scoped cache + clear on switch |
| sensitive logging | fixed allowlisted telemetry |


---

# 27. Privacy

Privacy policy must cover:

- group data
- expense descriptions and amounts
- participant display names
- receipts
- auth provider information
- operational logs
- browser-local caches
- deletion limitations in shared groups.

Never claim end-to-end encryption unless it is actually implemented.

---

# 28. Performance

Goals:

- fast CDN-served first load
- route changes feel instant after code load
- Home with 50 groups stays smooth
- Group with 1,000 expenses remains usable
- avoid oversized initial JS bundle.

Use:

- route code splitting
- lazy-loaded charts
- lazy receipt viewer
- image compression
- paginated/virtualized large lists.

Never fetch all receipt bytes with group load.

---

# 29. PWA

PWA is optional for first beta.

When added:

- manifest
- icons
- installability
- service worker
- offline shell
- versioned caches
- clear update behavior.

Do not build a risky offline mutation system merely to qualify as installable.

---

# 30. Browser support

Support current + previous versions of:

- Chrome
- Edge
- Safari
- Firefox
- Android Chrome
- iOS Safari.

Gracefully degrade share and camera features.

---

# 31. Error design

Errors must say what happened and what to do.

Examples:

**Network**
> We couldn't reach TrekCents. Check your connection and try again.

**Permission**
> You can view this group, but you can't change expenses.

**Revoked**
> Your access to this group was removed.

**Conflict**
> Someone changed this expense first. Review the latest version.

**Receipt**
> The expense was saved, but the receipt couldn't upload. Try the receipt again.

Never show raw backend errors in production UI.

---

# 32. Empty states

## No groups
> No groups yet.

> Start one for your next trip, or join with an invite link.

## No expenses
> No expenses yet.

> Add the first expense to start the trip total.

## Settled
> Everyone is settled.

---

# 33. Internationalization

Languages:

- English
- Hindi
- Telugu

Requirements:

- user-authored content remains verbatim
- locale-aware dates
- locale-aware money
- ISO code available when symbols are ambiguous
- no unsafe string concatenation
- `<html lang>` updates
- Hindi/Telugu human review before public launch.

---

# 34. Typed API client

Create one typed web API client.

Browser default:

```text
/api/v1/...
```

so cookies remain same-origin.

The native client may continue using the direct API hostname and bearer JWT.

The web API client handles:

- environment/base URL
- `credentials: 'same-origin'`
- CSRF header
- timeout/AbortController
- structured TrekCents error mapping
- correlation/request ID
- idempotent operation IDs
- safe retry behavior
- auth-expiry handling
- response schema validation at trust boundaries where useful.

Do not scatter raw `fetch()` calls through UI components.

Do not make React components aware of whether the server used a cookie or native bearer token.

---

# 35. Freshness, polling and cache strategy

The current Worker exposes:

- `/v1/me/groups`
- `/v1/groups/:groupId/changes?since=...`

Web V1 should reuse this contract rather than inventing a second real-time system.

## 35.1 Suggested polling

While tab is visible:

- focused Group page: approximately every 5 seconds
- Home: approximately every 30 seconds
- immediately after a successful mutation
- immediately after tab returns to foreground
- immediately when browser reports network reconnection.

While tab is hidden:

- stop normal polling.

Use jitter/backoff after failures.

Do not coordinate hundreds of timers per group.

## 35.2 Change cursor

Maintain a cursor per active group in memory/cache.

Rules:

- apply revisions monotonically,
- tolerate repeated entities,
- do not go backwards,
- `since=0` is the authoritative hydration path,
- continue pages until `hasMore=false` before claiming COMPLETE,
- if cursor/cache schema is invalid, discard and rehydrate rather than guessing.

## 35.3 Cache

Recommended:

- Home groups: short-lived cache
- Group domain records: cache only for the signed-in uid
- receipt capability URL: memory only, never persist beyond expiry
- user profile: session cache
- after mutation: apply acknowledged result, then poll/refetch.

For the expected V1 scale, it is acceptable to keep all hydrated expense domain records in memory so settlement/category calculations use the shared client domain engine, while **virtualizing rendering** of large lists.

Do not add server pagination for financial truth merely because the UI list is virtualized unless measurement proves the snapshot contract is insufficient.

If using TanStack Query, query keys are transport/cache implementation details, not domain identifiers.


---

# 36. Deep linking

Primary public URL:

```text
https://app.trekcents.com/join/<token>
```

Future app/universal links may provide **Open in TrekCents app**.

Web experience must remain fully usable even when mobile app is not installed.

The existing Worker currently serves an app-opening join page. Web implementation must consolidate this behavior so there is one canonical invite URL and no redirect loop between Worker and web app.

Required target behavior:

1. canonical HTTPS invite URL loads the web client,
2. optional **Open in TrekCents app** is user initiated,
3. browser remains a complete fallback,
4. successful redemption strips the token from history,
5. crawlers receive generic/noindex metadata and never private group data.

---

# 37. Release-blocking acceptance tests

## Authentication
- [ ] Google sign-in restores same web identity.
- [ ] Email fallback works.
- [ ] Session token is HttpOnly.
- [ ] Logout revokes current session and clears user cache.
- [ ] Account switching does not expose previous data.
- [ ] Expired session returns to sign-in safely.
- [ ] Native `/v1/auth/register` + bearer-JWT flow still passes regression tests after web auth is added.
- [ ] Web session and native bearer requests resolve to the same authorization model.
- [ ] OAuth state/nonce/PKCE validation rejects tampered callbacks.
- [ ] Logout in one tab signs out other TrekCents tabs without broadcasting a secret.
- [ ] Browser Back after logout does not restore an interactive private group.

## Invite
- [ ] `/join/<token>` never auto-joins.
- [ ] Valid invite exposes only permitted preview data.
- [ ] Invalid/expired/revoked/guessed invite uses same generic error.
- [ ] Invite survives auth redirect.
- [ ] Viewer invite produces read-only access.
- [ ] Invite token is stripped from browser history after successful redemption.
- [ ] Invite page sends no token to third-party analytics/referrers.
- [ ] Invite preview occurs only after the required authorization step.

## Groups
- [ ] Only authorized groups are listed.
- [ ] Archived hidden by default.
- [ ] Different currencies never aggregate.
- [ ] Group currency stored by ISO code.
- [ ] Revoked cached group cannot be treated as authorized.
- [ ] Unlinked account never receives a fabricated “You owe” balance.
- [ ] Participant claim/link cannot steal a participant already claimed by another identity.
- [ ] Group hydration reaches `hasMore=false` before the UI marks data COMPLETE.

## Expenses
- [ ] Add matches shared-domain results.
- [ ] Edit preserves exact money.
- [ ] Delete obeys conflict/tombstone rules.
- [ ] Double click cannot create duplicate expense.
- [ ] Payer-before-join rejected.
- [ ] Explicit split matches native/shared rules.
- [ ] Late-joiner fixture matches shared acceptance result.
- [ ] Remainder minor units conserve total exactly.
- [ ] Foreign currency conversion matches shared domain.
- [ ] JPY/KWD exponents work.

## Conflicts
- [ ] Two-browser edit conflict is deterministic.
- [ ] Delete vs edit does not resurrect improperly.
- [ ] Use latest works safely.
- [ ] Review my changes preserves user's form values.

## Receipts
- [ ] Large image resized.
- [ ] Invalid content rejected.
- [ ] R2 not public.
- [ ] Unauthorized receipt read denied.
- [ ] Receipt link expiry enforced.
- [ ] Expense can remain saved while photo retry pending.
- [ ] Removed receipt disappears across browsers.

## Exports
- [ ] CSV handles English/Hindi/Telugu.
- [ ] CSV formula injection neutralized.
- [ ] FX columns included.
- [ ] Browser download uses correct MIME/name.
- [ ] Copy summary works without Web Share API.
- [ ] Full CSV export is blocked/refreshed/labeled when group data completeness cannot be proven.

## Responsive/accessibility
- [ ] No horizontal page scroll at 320px.
- [ ] 200% zoom usable.
- [ ] Desktop layout collapses correctly.
- [ ] Form remains usable with mobile keyboard.
- [ ] Dialog stays within viewport.
- [ ] 1,000-expense history usable.
- [ ] Full create flow keyboard-only.
- [ ] Full join flow keyboard-only.
- [ ] Focus trap and return are correct.
- [ ] Save/errors announced.
- [ ] No serious/critical automated a11y violations.

## Security
- [ ] Session cookie Secure + HttpOnly + SameSite.
- [ ] CSRF mutation rejected.
- [ ] Unapproved cross-origin credentialed request rejected.
- [ ] Restrictive CSP active.
- [ ] Viewer forged write rejected.
- [ ] Revoked write rejected.
- [ ] Invite tokens absent from diagnostics.
- [ ] Receipt capability URLs absent from logs.
- [ ] Names/descriptions absent from diagnostics.
- [ ] Authenticated API responses are not stored in shared CDN caches.
- [ ] Open redirect attempts in auth return paths are rejected.
- [ ] Oversized/unexpected JSON bodies are rejected.
- [ ] Production CSP has no unexplained `unsafe-eval`.
- [ ] Session cookie is host-only and cannot be read by JavaScript.

---

# 38. Testing layers

## Shared domain
All existing money, split, category, currency, and settlement tests remain green.

## Web component
Test forms, validation, permission states, errors, i18n, formatting, accessibility.

## Worker integration
Test auth, group roles, invites, expenses, conflicts, receipts, revocation using local D1/R2 environment.

## Browser E2E
Use Playwright.

Run critical flows on Chromium, WebKit, and Firefox.

Two-browser-context scenario:

1. A creates group.
2. A creates invite.
3. B joins.
4. A adds expense.
5. B sees it.
6. B edits.
7. A sees update.
8. Both edit same expense.
9. Conflict UI appears.
10. A revokes B.
11. B's future write is denied.

---

# 39. CI/CD

Every web PR runs:

```text
install
typecheck
lint
shared domain tests
web unit/component tests
affected worker tests
web production build
Playwright smoke
```

Production requires:

- release-blocking tests pass
- staging smoke pass
- no unresolved P0/P1 security issue
- owner approval.

---

# 40. Implementation phases

## Phase 0 — Audit only
Claude inspects repo, branch, domain, Worker, tests, and proposes file/package/backend-auth changes. Stop for approval. **No product code changes.**

## Phase 1 — Shared boundaries
Formalize shared domain/API types while preserving mobile tests.

## Phase 2 — Web shell
Create web app, routes, design tokens, responsive shell, i18n, error boundary, staging config.

## Phase 3 — Web authentication
Add Google + email fallback as a **new web-auth layer alongside existing native auth**. Implement canonical principal resolution, web identity/session tables, cookie + CSRF, logout/multi-tab handling, protected routes, and native-auth regression tests. Do not remove `/v1/auth/register` or `/v1/auth/refresh`.

## Phase 4 — Home + invites
Group list, archive, canonical HTTPS invite route, secure invite confirmation, token stripping, create group, role-aware UI, and participant/account linking where backend support is approved.

## Phase 5 — Group read experience
Totals, participants, settlement, categories, expense pagination.

## Phase 6 — Expense mutations
Add/edit/delete, currencies, split rules, conflicts, idempotency.

## Phase 7 — Receipts + export/share
Browser image processing, private receipt flow, CSV, copy/share.

## Phase 8 — Hardening
Accessibility, security, browser matrix, large-list performance.

## Phase 9 — Optional PWA
Only after core browser product is stable.

---

# 41. Out of scope for Web V1

Unless separately approved:

- payments
- bank connections
- card import
- live FX
- ads
- AI financial advice
- chat/comments
- budgeting
- public group discovery
- social feed
- full offline mutation queue
- browser push
- passkeys as launch blocker
- report builder
- separate web-only accounting logic.

---

# 42. Definition of done

TrekCents Web V1 is done only when:

1. Web and mobile use the same authoritative financial rules.
2. Invite links work without requiring app installation.
3. Web identity is recoverable.
4. Browser auth secrets are not stored in JS-readable persistent storage.
5. Server enforces group authorization.
6. Two-browser create/edit/delete works correctly.
7. Conflict UX is explicit.
8. Receipt access is private.
9. CSV/share works.
10. Responsive layout works on phone and desktop.
11. Core flows meet WCAG 2.2 AA.
12. Staging and production are separate.
13. Acceptance suite passes.
14. Existing mobile/shared tests still pass.
15. No unresolved P0 security or data-integrity issue remains.
16. Existing native bearer/device authentication still passes regression testing.
17. Invite tokens are not leaked through referrers, telemetry, OAuth redirects, or browser history after redemption.
18. Web session logout/account switching clears and isolates private browser caches.
19. Data completeness is known before a full CSV export is presented as authoritative.
20. Participant identity linkage is explicit; TrekCents never guesses who the signed-in user represents.

---

# 42A. Phase 0 decision checklist

Claude's Phase 0 report must answer these explicitly:

| Decision | Required answer |
|---|---|
| Source branch | Which branch/commit is authoritative? |
| Shared-domain extraction | Which files move, and how are mobile imports preserved? |
| Browser API origin | Same-origin `/api` proxy or cross-origin? Why? |
| Native auth regression | How will existing device-secret/bearer auth remain compatible? |
| Google OIDC | Exact callback endpoints and state/nonce/PKCE storage |
| Email auth | Code vs magic link, provider adapter, rate limits |
| Web sessions | Cookie name, idle/absolute lifetime, rotation/revocation |
| CSRF | Exact strategy |
| uid mapping | How a web identity maps to TrekCents access uid |
| participant linking | What backend command/schema is needed? |
| invite route | How current Worker join page evolves without redirect loops |
| token privacy | How invite token is stripped and excluded from analytics/referrers |
| hydration | How initial `/changes?since=0` becomes COMPLETE |
| large groups | Memory/render plan for 1,000 expenses |
| receipts | Browser JPEG/sha256 implementation and current Worker compatibility |
| CSV completeness | How authoritative vs partial export is determined |
| staging | Separate app/API/D1/R2/OAuth credentials |
| security headers | Exact production header policy |
| tests | Native regression + web unit + Worker + Playwright matrix |

Phase 0 must identify any item requiring owner approval. It must not convert unresolved architecture into code silently.

---

# 43. Claude handoff prompt

> You are implementing TrekCents Web inside the existing TrekCents repository. Treat `TrekCents_Web_V1_Claude_Master_Spec.md` as the target product and engineering contract. Reuse the existing TrekCents domain logic and current Cloudflare Worker backend. Do not recreate financial logic in the web UI. Do not rewrite the mobile app or backend unless the specification explicitly requires a shared extraction or web-auth extension. Start with Phase 0 only: inspect the repository, determine the current source-of-truth branch, map reusable modules, identify exact backend/auth changes, identify any conflicts with the spec, propose the file/package plan and test plan, and stop for approval before changing product code. Security, exact-money behavior, authorization, invite safety, receipt privacy, and mobile regression safety are release blockers.

---

# 44. Final design decision

**Build TrekCents Web.**

Build it as a dedicated, responsive, secure browser client sharing TrekCents domain rules, API contracts, Cloudflare Worker, D1, R2, and i18n concepts.

**Do not simply turn on Expo Web and ship the mobile application unchanged.**

The main web advantage is instant invite-based access without sacrificing the stronger mobile offline architecture or duplicating financial logic.
