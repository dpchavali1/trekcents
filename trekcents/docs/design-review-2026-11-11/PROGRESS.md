# Design review 2026-11-11: progress

Findings: [README.md](README.md). Full agent reports are in this folder.

## Owner decisions (2026-11-11)
- **Global brand.** The guidelines stay global; fix their contradictions, keep `$` examples acceptable.
- **Keep ".00".** Amounts keep two decimals (standard CLDR currency format). Phone and web must use one formatter.
- **"Group" everywhere.** No user-visible "trip" for the container. Create-group offers purpose chips (Trip, Home, Event, Friends, Work, Other) that suggest a name; the purpose is not stored.
- **UPI.** Handles stay on the payee's phone (no change to the privacy model). Reminders also include the UPI ID as plain text; methods are ordered by the group's currency (UPI first for INR).
- Fix all other findings.

## PR plan (each from main)
| # | Scope | Status |
|---|---|---|
| DR-1 | "Group" wording in en/hi/te on native, web and worker; create-group purpose chips | todo |
| DR-2 | Translations: quick-pick descriptions localised; distinct te/hi words for Write off / Cancel / Undo / Revoke / Balance (needs native review); device-language detection; language choice before sign-in | todo |
| DR-3 | One money formatter (keeps .00); taglines only from `src/brand.ts`; guideline fixes (global wording, voice example, rule for worker pages, microcopy list) | todo |
| DR-4 | Group screen: one "Needs attention" card under the balance; `LoadError` + Back; More sheet grouped, "Take over as owner" confirmed; UPI ordering + plain UPI ID in reminders; WhoAreYou explains owner approval | todo |
| DR-5 | Invite and shared pages: join gate names the group; web Join shows group before email; no "Welcome back" for first-timers; worker join + guest report pages use brand blue, logo, title; guest report hi/te and "owes" wording | todo |
| DR-6 | Visual system: native `lineStrong` for controls; web inputs 16px + type scale; radius/spacing on scale; Home card hierarchy; 48 touch targets; Home scan without nested sheets/timer; scan asks for group; Add expense with no group | todo |

## Deferred (needs owner input)
- App links / universal links for invites: needs the Play app-signing SHA-256 and the Apple Associated Domains capability on the provisioning profile.
- Regenerate `web/public/og-image.png` and the Play feature graphic: no source files exist.

## After merge
Worker + web prod deploy, app builds, device checks (Remind link in WhatsApp/SMS, large fonts with hi/te, cold push tap), hi/te native review.
