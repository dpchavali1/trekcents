# Membership plan: implementation progress (2026-10-11)

Plan: MEMBERSHIP_AND_CONFLICT_RESOLUTION_PLAN.md. The work is committed on `main` (migrations run to 0023 now). **Historical note, not re-verified on 2026-10-22:** the "not yet migrated/deployed" line below predates the later production deploys; check `wrangler d1 migrations list` for whether 0007 is applied in each environment before relying on it. Later identity work supersedes parts of this (see IDENTITY_ISOLATION_PROGRESS.md).

- Worker DONE and tested: migration 0007, src/membership.ts, src/approvals.ts, src/domain/membershipCommands.ts, test/membership.test.ts. Not yet migrated/deployed to staging or production.
- Web UI DONE (web/ tests and tsc pass; e2e not run). Hi/te strings need review. Home badge only for groups opened this session.
- Expo UI: subagent was still running at the time of writing; verify with `git status` and `npx tsc --noEmit`, `npx expo lint`, jest.
- Deviations: declined transfer closes request (owner re-proposes); placeholders represented by owner (reversed 2026-10-15 by identity item 5: nobody agrees for a placeholder; `UNLINKED_CONSENT_REQUIRED`); owner-benefit cases need all members; sole-owner account deletion promotes longest-standing editor (reversed 2026-10-15 by identity item 6: no promotion; the last owner hands over or confirms the group goes ownerless, `OWNERLESS_CONFIRMATION_REQUIRED`).
- Not built: 30-day admin review; receipt retention after account deletion.
- Known flaky pre-existing: worker recovery.test.ts rate-limit test; tsc error src/data/session.ts(68,60) pre-existing.
