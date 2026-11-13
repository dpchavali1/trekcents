# Settings + Help refresh (started 2026-11-13)

Source: read-only audit of Settings and Help at 35e1bef (owner asked "are settings and help up to date? any settings
that would help users?"). Owner said to proceed with all the changes.

## PRs

| PR | Branch | What | Status |
|----|--------|------|--------|
| A | help-settings-refresh | Help: fix stale labels/paths (create, people, remind, repay incl. Confirm received + unjoined receiver, export, view-only links, app lock, account paths, sample, display), new entries (home-screen, hide-amounts, pin-archive, my-spending, owner-tools, pay-details, update, tips, email-signin); tips.ts fixes; drop duplicate top-level Contact support (Help keeps it) | #203 open |
| B | settings-small-additions | Settings: Hide amounts switch (shares `useHideAmounts`), App lock delay (Immediately / 30 s / 5 min; longer needs auth; cleared with the lock), Check for updates in About (ignores Home "Not now", says when the store can't be reached); Help lock/hide-amounts/update entries mention them | open (stacked on A) |
| C | notification-preferences | Per-type notification choices (worker table + `sendPush` filter + Notifications section): 5 switches (expenses, joined, requests, payments, renamed), migration 0026_notification_prefs, v2Get/SetNotificationPrefs | #206 open (base main); needs migration 0026 staging/prod before worker deploy, app build + device check, hi/te read |
| D | export-all-data | Export all my data (every group's CSV) from Settings | #205 merged 453b632 (one combined CSV built from exportCsv; device check + hi/te read pending) |

## Notes

- Help text lives in `src/help/content.ts` (en/hi/te inline) and is shared with web `/help`; `both` entries must keep
  web wording too. hi/te button names are copied from `src/i18n/resources.json` so they match the screen.
- `tests/ui/help.test.tsx` pins the first two groups as `start`, `words`; the new `home` group sits after `words`.
- hi/te of the new entries still need a native-speaker read (same as earlier help work).
