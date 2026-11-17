# Release 1.0.2 (Android versionCode 15): production checklist

Prepared 2026-11-17 from main `c3b39d1`.

## State

| Item | Status |
|---|---|
| AAB | `dist/MoniSplit-1.0.2-vc15-2026-11-17.aab` (sha256 `f21084d6…`), built from main c3b39d1 + this bump |
| Version | app.json `1.0.2` / versionCode `15` (bump in this PR) |
| App changes since 1.0.1 (363b08c) | none visible to users: only `src/domain/adminTraffic.ts` (admin console code shared with the worker) |
| Privacy policy | rewritten 11-17 (#235, #236), live at https://monisplit.com/privacy (prod worker + web version ce04fc79); the app opens it from Settings > About MoniSplit > Privacy policy |
| GitHub CI | not run: Actions billing blocks job start |

## Steps

1. Merge this PR (version bump) right after the build, per AGENTS.md.
2. **Play Console** > Production > Create release > upload the AAB > paste the release notes below.
3. **Play Console** > App content > Data safety: check it against the new policy (ML Kit may send Google performance
   diagnostics; Play in-app update check). Same for App Store privacy labels before the next iOS release.
4. **iOS**: not part of this release.

## Release notes (en-US, under the Play limit of 500 characters)

```
What's new
• Updated privacy policy (17 November 2026). It now explains more exactly what stays only on your phone, what your group can see, that sign-in is by email code only, and how long data is kept and how to delete it. Read it in Settings → About MoniSplit → Privacy policy.
```

Hindi and Telugu notes: not written; they need native review like the app strings. Without them Play shows English.

## Done

- [ ] Bump PR merged
- [ ] AAB uploaded + notes pasted
- [ ] Data safety form checked
- [ ] Release submitted for review
