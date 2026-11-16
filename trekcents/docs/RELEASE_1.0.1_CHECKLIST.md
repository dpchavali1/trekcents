# Release 1.0.1 (Android versionCode 14): production checklist

Prepared 2026-11-14 from main `bcce949`.

## State

| Item | Status |
|---|---|
| AAB | `dist/MoniSplit-1.0.1-vc14-2026-11-14.aab` (sha256 `7294c6f3…`), built from main 363b08c + bump #225 |
| Version on main | app.json `1.0.1` / versionCode `14` (#225 merged, bcce949) |
| Local checks on bcce949 | app typecheck + jest (2442 passed, 1 skipped), worker typecheck + vitest (649), web typecheck + vitest (478): all pass |
| GitHub CI | not run: Actions billing blocks job start ("recent account payments have failed or your spending limit needs to be increased"). Deploy needs `ALLOW_UNVERIFIED_CI=1` |
| Prod worker + web | deployed 2026-11-14 18:30 UTC (version 82853713), includes everything up to af1a47a; **missing #224** (web: failed write while offline keeps the may-have-saved message) |
| Prod D1 migrations | none pending (`wrangler d1 migrations list trekcents --remote`) |

## Steps

1. **Worker + web prod deploy** (ships #224): from `trekcents/`, on main, Node 24 on PATH:
   `ALLOW_UNVERIFIED_CI=1 scripts/deploy.sh production`
   It backs up D1, applies migrations (none), deploys, and smoke-tests.
2. **Play screenshots**: recapture `store-assets/play-phone/` (see below). The current set is from 2026-10-23 and shows
   Home and Settings before the 11-06 UX refresh, the 11-12 Home redesign and the Settings redesign.
3. **Play Console** > Production (or the current test track) > Create release > upload the AAB > paste the release notes below.
4. **Store listing**: the copy in `PUBLISHING.md` still matches the 1.0 feature set; group descriptions can be added as a
   line if wanted. Do not mention held features (see PUBLISHING.md "Store listing copy").
5. **iOS**: not part of this release (App Store review path is in docs/APP_STORE_SUBMISSION_PROGRESS.md).

## Screenshots: light or dark

Use **light** for the set, with **one dark** shot (slot 7, as today) to show dark mode is supported.

- Most people browse Play in light mode, and the feature graphic and icon are light; a light set looks consistent with them.
- Light screenshots read clearly on both Play backgrounds; dark screenshots blend into Play's dark theme and lose their edges.
- Amounts, balances and colour cues (owed / owes) have the most contrast in light mode.
- One dark shot still tells dark-mode users the app follows their setting (`userInterfaceStyle: automatic`).

Keep the current order (README in `store-assets/`): Home, group overview, expenses, where it went, add expense, capture,
dark group, Hindi group. 1080 x 2160, 8 shots. Use a seeded demo group (no real names or numbers).

## Release notes (en-US, 461 characters; Play limit 500)

```
What's new
• Group descriptions: add a short note about what a group is for when you create it. Owners can add or edit it later under More → Group settings, and people see it before they join.
• Clearer messages: when something can't be done, the app now says why and what to do next.
• Leaving a group lists everything you need to finish first, all at once.
• Actions that used to fail silently now tell you.
• Hindi and Telugu wording fixes.
```

Hindi and Telugu notes: not written; they need native review like the app strings. Without them Play shows English.

## Done

- [x] Prod deploy (#224): worker + web deployed 2026-11-14 19:43 UTC (version d6951e62), after #224 merged at 18:41
- [x] Screenshots recaptured: PR #227
- [x] AAB uploaded + notes pasted
- [x] Release submitted for review

**Released 2026-11-15:** `MoniSplit-1.0.1-vc14-2026-11-14.aab` is live on the Play **production** track (first production release, past the closed test).
