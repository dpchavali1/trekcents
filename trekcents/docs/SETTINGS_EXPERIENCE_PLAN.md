# Settings experience and execution specification

Prepared 10 October 2026. Companion to `VISUAL_REDESIGN_PLAN.md`. Implementation in progress.

## Experience goal

Give people clear control over how MoniSplit looks, alerts them, protects access, and stores their data. Every setting should have an understandable current value, predictable effect, and honest scope. Prefer useful defaults and progressive disclosure over a wall of switches.

## Current baseline

`src/features/settings/SettingsSheet.tsx` currently provides account explanations, web linking, code-based recovery, app lock, language selection, local-data removal, and device reset. It displays pending uploads. Mobile theme follows the system; web already has a theme choice. App lock currently uses a fixed 30-second background interval. Push infrastructure exists, including Android FCM wiring, but full notification preference delivery is a separate implementation task.

Recovery currently replaces local trip data, so a redesigned recovery journey must review pending and local-only data before replacement. Account wording should be driven by verified account/link state rather than a generic message for every cloud identity.

## Settings hub and interaction model

Open Settings from the existing gear. Show an account/recovery summary followed by seven labeled sections. Each row has a recognizable icon, title, current value or short explanation, and a disclosure arrow when it opens details. Use switches only for immediate binary preferences. Use radio choices for mutually exclusive modes.

Use a full-height Settings hub and focused detail screens with predictable Back behavior, implemented through Expo Router outside feature logic. Reserve sheets for short choices and confirmations. Preserve the user's prior group and scroll position when returning. On web, use a responsive Settings page with the same labels; a sidebar is optional on wide screens.

Add local Settings search when the full catalog ships. Index translated labels and useful synonyms such as “backup,” “currency,” and “dark”; return destinations and their current state. Search must not require a network request or expose account secrets.

## Settings catalog

Core = included in the expanded redesign. Advanced = requires a separately estimated behavior/service milestone; do not ship a switch before the behavior exists.

| Section | Controls and status | Default and scope | Delivery |
| --- | --- | --- | --- |
| Account & recovery | Verified account state; linked sign-in method where available; link web account; recovery readiness; guided Recover trips | Account facts from service; never infer linkage from a local UID alone | Core status and existing flows; new status endpoint if needed is a dependency |
| Account & recovery | Active devices/sessions, current-device marker, last activity, revoke another session, sign out other devices | Requires authenticated server session inventory and revocation; never imply push-token removal signs a device out | Advanced |
| Appearance & language | Theme: System / Light / Dark, with live preview; English / Hindi / Telugu; formatted date/number examples | Theme defaults to System; preserve existing language choice. Device/browser-local initially | Core |
| Appearance & accessibility | Text-size preview and link to system accessibility controls; motion: Follow system / Reduce | Follow OS text scaling; Reduce can strengthen OS preference, never override OS reduced motion with more animation | Core |
| Expense preferences | Default currency for new groups; explain payer/date defaults; manage recent suggestions | Existing effective currency fallback until user chooses. Preserve existing group currencies and saved expenses | Core currency preference and explanations; editable quick-pick behavior can follow |
| Notifications | Actual OS permission and supported-delivery status, Open device settings action | Ask permission contextually, never on every launch; app toggles cannot override OS denial | Core status; platform capability verification required |
| Notifications | Expense activity, repayments, membership changes, per-group mute, quiet hours, optional reminder schedule, private previews | Proposed fresh-account defaults: transactional activity on only after permission; reminders off; private previews on; quiet hours off until set. Preserve existing users' effective behavior during migration | Advanced, after sender-side enforcement exists |
| Privacy & security | App lock, current relock policy and availability; explain device authentication | Preserve existing enabled state and 30-second interval; authenticate lock changes using existing behavior | Core |
| Privacy & security | Relock choices: Immediately / 30 seconds / 1 minute / 5 minutes; obscure app-switcher snapshot; hide amounts in notification previews | Preserve 30 seconds; obscure previews by default where verified supported. Security settings remain device-local | Advanced platform work; notification previews also require sender changes |
| Data & sync | Last successful sync, pending changes, receipt upload failures, connection status, safe retry | Sync stays enabled; display unknown when no successful sync is recorded. Never label local save as cloud backup | Core; add trustworthy status instrumentation where missing |
| Data & sync | Export shortcut with group selection, receipt/cache storage usage, safe cache cleanup, archive management | Export uses existing supported format. Cleanup removes only reproducible downloaded files, never queued receipt uploads | Core export entry; safe cache accounting/cleanup follows as advanced work |
| Data & sync | Receipt upload: Any connection / Wi-Fi only; full portable backup and validated restore | Keep current upload policy until explicitly changed; receipt policy must not pause text-expense syncing | Advanced; backup schema, completeness, conflict policy, and restore validation required |
| Help & about | App version/build, FAQs, offline/sync explanations, privacy policy, supported contact destination, copy sanitized diagnostic details | Show only working destinations; diagnostic sharing requires user action and preview | Core |

Separate **Danger zone** within Data & sync: remove downloaded trip data, reset this device, and eventually delete cloud account. These are three different operations and must never share misleading “Delete everything” wording.

## Defaults and scope rules

- Appearance, app lock, upload policy, and OS permissions belong to the device. A web change must not silently change phone lock behavior.
- Keep language device-local initially; account-wide synchronization is a later explicit contract.
- A default currency only initializes a new group. Changing it never relabels or recalculates existing money.
- Payer and split choices are group-specific; do not make “always paid by me” a global default when identity may be unresolved.
- Membership roles, group currency, categories, participant identity, and invitations remain in Group settings. Link to those settings from relevant help, without duplicating controls with competing values.
- Optional reminders start off. Scheduling must define recipient consent, timezone, daylight-saving behavior, deduplication, and quiet-hour interaction before release. Reminders never automatically contact another participant unless that feature is explicitly initiated and supported.
- Quiet hours and private notification previews must be enforced before notification delivery. Suppressing a foreground banner alone does not enforce them.
- Do not display an unsupported feature as enabled. Explain OS-blocked controls and provide a recovery action; omit irrelevant platform-only controls.
- Ordinary preferences save immediately with a small confirmation and restore their previous value on failure. Multi-step recovery, linking, deletion, and restore use explicit submit/confirm actions.

## Account recovery and destructive actions

Show the account state plainly: device-only, cloud identity without verified recovery linkage, linked/recoverable, unavailable, or signed out. Treat recoverability as a verified fact; successful syncing alone is insufficient.

Before recovery/reset/removal, obtain fresh pending-operation and local-only data counts. If reading those counts fails, show Retry instead of claiming no unsaved work. Preview what stays, what is removed, and what can be recovered. Offer supported export and sync options before proceeding with local data replacement.

Recovery should validate the code/account first, show a replacement summary, and require explicit confirmation before wiping existing local data. Preserve sync-pausing and account-transition safeguards. Handle failure between identity adoption and local replacement as a recoverable state with clear next steps; test it directly.

Do not describe CSV export as a complete restorable backup. Do not advertise remote account deletion until its server implementation defines shared-expense history, receipts, membership, retention, and session revocation. A local reset does not delete cloud data. Keep lock settings conceptually distinct from at-rest encryption; do not claim encryption from an app-lock toggle.

## Architecture

- Split the existing SettingsSheet into a hub and feature sections; keep data/account mutations in controllers/services and reusable SettingsRow/SettingsSection/SettingsChoice presentation components.
- Add a typed, versioned preference store with migration defaults and validated enums. Use existing persistent storage for ordinary preferences and established secure storage for secrets. Do not duplicate auth credentials in a settings object.
- Hydrate theme/language before presenting interactive settings to avoid flashes and incorrect selected values. Existing installations retain their effective preferences.
- Expose capability/status models for notifications, lock, sync, recovery, and storage. Include loading, unsupported, blocked, enabled, and failed states where applicable; do not reduce every subsystem to one boolean.
- Keep a single source of truth per preference. Local settings persist across relaunch; account settings use authenticated persistence and explicitly show unsaved/failed updates. Security/device settings never synchronize across devices implicitly.
- Partition account-scoped preferences by identity and clear their caches on account changes. Define reset behavior for each preference; reset security/account state while preserving harmless appearance preferences only when the action's copy says so.
- Never log recovery/link codes, receipt images, participant details, or amounts in shareable diagnostics. Redact diagnostics and let users review them before sharing.

## Execution sequence

| Milestone | Work | Completion gate |
| --- | --- | --- |
| S0 — Prototype, alongside redesign phase 0 | Settings hub and detail navigation; account status; theme preview; pending-data recovery confirmation | Find theme, recovery, and export in no more than three taps from the hub; prototype shows errors and unavailable capabilities |
| S1 — Core preferences | Typed storage, theme/language/motion, new-group currency, reusable settings controls | Immediate preview, persistence, migrations, failed-write handling, and accessibility verified |
| S2 — Trust and data | Split existing settings flows; accurate account and sync status; export/help entry points; recovery/reset preflight | No destructive action assumes an unknown pending count is zero; existing linking/recovery/lock flows remain functional |
| S3 — Notifications | Service-backed categories, per-group mute, private previews, quiet hours, optional reminders | Changes affect actual deliveries across background/terminated states; OS denial and unsupported platforms handled honestly |
| S4 — Security and storage | Session management, relock interval, app-switcher privacy, safe cache cleanup, receipt network policy | Verified native lifecycle behavior; revocation enforced by server; pending data survives cleanup |
| S5 — Account lifecycle and backup | Cloud deletion and full backup/restore with explicit contracts | Partial failures recover safely; shared-history semantics and restore fidelity verified |

S0 fits existing prototype work. S1–S2 add an estimated **4–7 working days** beyond basic settings restyling, subject to account-status API availability. S3–S5 require separate estimates after service/platform design. They are required planning milestones for the complete settings vision, not features claimed as already implemented.

## Acceptance checklist

- English/Hindi/Telugu, light/dark/system, large text, reduced motion, screen readers, and keyboard navigation work throughout Settings.
- Rows have accessible names and values, switches announce state, full labels remain readable, and important actions meet the existing touch-target minimum.
- Preferences survive restart, theme tracks OS changes only in System mode, and language changes update visible labels without reopening Settings.
- Default-currency changes affect new groups only; existing balances, exports, and repayments remain identical.
- Recoverability, last sync, and notification availability are accurate or explicitly unknown; no false “backed up” status.
- Offline preference writes, disk-write failures, expired codes, failed status reads, denied authentication, and account transitions have actionable states.
- Recovery/reset warnings use fresh data and clearly distinguish local removal from cloud deletion. Pending receipts and local-only groups are included in preflight reasoning.
- Advanced notifications are tested at the actual delivery boundary; advanced revocation is tested against real authenticated requests.
- Existing relevant UI/security/recovery tests pass; add targeted tests for persistence, migrations, failed writes, preflight safety, and any newly introduced service behavior.

## Current implementation status

The first implementation pass adds a Settings hub with account/recovery, appearance/language, expense preferences, notifications, privacy/security, data/sync, and help sections. Mobile theme choice now persists as System, Light, or Dark. A saved default currency initializes new groups and leaves existing groups unchanged. Data/sync shows pending-upload state and a manual sync action. Notifications shows the actual phone permission or an unavailable state rather than an unimplemented preference switch. Recovery now asks before replacing local trips and refuses to proceed when pending changes cannot be read.

S0 rendered-device prototype and baseline, motion override, validated account recovery status, session management, sender-enforced notification preferences, storage cleanup, backup/restore, and cloud account deletion remain to be implemented. The settings hub is currently an in-sheet hierarchy; a dedicated route with deep links and focus restoration remains for the broader navigation milestone.
