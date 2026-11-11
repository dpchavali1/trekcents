# Admin workspaces: progress

Redesign of the admin around find → diagnose → resolve, in one dashboard (`admin/ui`, served at `/app/`).
Started 2026-11-11 from an outside UX review of the admin source.

## Done in PR 1 (branch `admin-workspaces`, frontend only, no worker changes)

- **One interface.** The root page (`admin/public/index.html` + `admin.js`) no longer has its raw-JSON support tools; it
  signs in and forwards to `/app/`. Everything it did now lives in the dashboard:
  lookup → Accounts / Groups; diagnose (integrity, sync, sessions, invites) → the workspaces; actions (revoke sessions,
  clear push, revoke invite, lock/unlock) → the workspaces; group deletion → Danger zone; retention purge dry run →
  Operations (ops role); cases → Support.
- **Account workspace** (`#/accounts/<uid>`): identities, groups (linked), actions by role, sessions with per-session
  revoke, push and sync check, linked cases, open a case prefilled with the uid.
- **Group workspace** (`#/groups/<id>`): summary counts, receipts, integrity check, invites with revoke, linked cases,
  open a case, link to the deletion preview (ops role; `#/danger/<id>` previews it).
- Diagnostics run only when asked (each read is audited), so opening a workspace does not write audit rows beyond the lookup.
- **Support queue**: status/category filters, text search on ref and summary, detail panel at `#/support/<id>` with
  links to the account and group.
- **Overview**: four lead tiles (active users 7d, active groups 7d, open cases, alerts needing attention), alerts and
  system status; the other metrics are under "All metrics"; trends moved to Growth (expenses trend added there).
- **Trustworthy status**: changes say "vs day before"; colors follow the good direction per metric (locked accounts
  rising is red, metrics with no good direction are neutral); alert/case/health load failures show with "Try again";
  "Updated …" + Refresh; metrics rollup age stated in the lead.
- **Shell**: grouped navigation (Monitor / Support / Administration), readable role names, collapsible menu under
  52rem, skip link, focus moves to the page on navigation. Operations hides cards the role would get a 403 for.
- Privacy unchanged: only ids go in the URL hash (never an email); exact-match lookups; typed confirm + reason on
  every action; masked data as served.

Verified locally: `pnpm -C admin/ui typecheck`, `test` (11 pass), `build`; screenshots against a stub API (desktop + 390px).
Not yet verified against staging.

## Next

1. Deploy to admin staging (`scripts/deploy-admin.sh`), click through with each role (read-only, operator, ops, security).
2. Worker: `cases?accountUid=` / `?groupId=` filters so linked cases are not limited to the newest 50; a count for the
   overview tile (it shows "newest 50" at the cap).
3. Worker: return the latest metrics day from `/insights/overview` so freshness shows the data day, not the job run.
4. Case → action trail: link audit rows to a case reference when an action is run from a case.
